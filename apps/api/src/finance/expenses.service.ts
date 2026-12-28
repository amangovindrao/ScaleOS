import { Inject, Injectable } from '@nestjs/common';
import type { FinanceExpenseStatus, Prisma, TenantTransaction } from '@scaleon/database';
import type { DatabaseClient } from '@scaleon/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  expenseStatusAfterAction,
  invoiceStatusFromBalance,
  requiredApprovalLevels,
  toCents,
  formatCents,
  type ExpenseAction,
  type ExpenseStatus,
} from './finance-logic';
import {
  auditFinance,
  ensureFinanceSettings,
  nextDocumentNumber,
  pageResult,
  paginate,
  parseDateOnly,
  withFinanceTenant,
} from './finance-shared';

type PaymentMethod = 'bank_transfer' | 'upi' | 'cash' | 'card' | 'payment_gateway' | 'other';

export interface ExpenseCreateRequest {
  title: string;
  description?: string | null;
  categoryId: string;
  amount: number | string;
  currency?: string;
  expenseDate?: string;
  paymentMethod: PaymentMethod;
  methodLabel?: string | null;
  vendorId?: string | null;
  recipientName?: string | null;
  departmentId?: string | null;
  projectId?: string | null;
  receiptFileId?: string | null;
  isReimbursable?: boolean;
  internalNotes?: string | null;
  submit?: boolean;
}

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listCategories(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeExpenseCategory.findMany({
        where: { organizationId: orgId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    );
  }

  async createCategory(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: { name: string; description?: string | null; sortOrder?: number },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeExpenseCategory.findUnique({
        where: { organizationId_name: { organizationId: orgId, name: input.name } },
      });
      if (existing) throw new ConflictError('An expense category with this name already exists');
      const created = await tx.financeExpenseCategory.create({
        data: {
          organizationId: orgId,
          name: input.name,
          description: input.description ?? null,
          sortOrder: input.sortOrder ?? 0,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.expense_category.create',
        resourceType: 'finance_expense_category',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async updateCategory(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: { name?: string; description?: string | null; isActive?: boolean; sortOrder?: number },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeExpenseCategory.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Expense category not found');
      const updated = await tx.financeExpenseCategory.update({
        where: { id },
        data: {
          name: input.name,
          description: input.description,
          isActive: input.isActive,
          sortOrder: input.sortOrder,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.expense_category.update',
        resourceType: 'finance_expense_category',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listExpenses(
    auth: AuthContext,
    query: {
      status?: FinanceExpenseStatus;
      categoryId?: string;
      projectId?: string;
      submittedBy?: string;
      from?: string;
      to?: string;
      page: number;
      pageSize: number;
    },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const { skip, take } = paginate(query.page, query.pageSize);
      const where: Prisma.FinanceExpenseWhereInput = { organizationId: orgId };
      if (query.status) where.status = query.status;
      if (query.categoryId) where.categoryId = query.categoryId;
      if (query.projectId) where.projectId = query.projectId;
      if (query.submittedBy) where.submittedBy = query.submittedBy;
      if (query.from || query.to) {
        where.expenseDate = {
          gte: query.from ? parseDateOnly(query.from, 'from') : undefined,
          lte: query.to ? parseDateOnly(query.to, 'to') : undefined,
        };
      }
      const [items, total] = await Promise.all([
        tx.financeExpense.findMany({
          where,
          orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: { category: true, vendor: true },
        }),
        tx.financeExpense.count({ where }),
      ]);
      return pageResult(items, total, query.page, query.pageSize);
    });
  }

  async getExpense(auth: AuthContext, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const expense = await tx.financeExpense.findFirst({
        where: { id, organizationId: orgId },
        include: { category: true, vendor: true, reimbursement: true, documents: true },
      });
      if (!expense) throw new NotFoundError('Expense not found');
      const approvals = await tx.financeApproval.findMany({
        where: { organizationId: orgId, entityType: 'expense', entityId: id },
        orderBy: { level: 'asc' },
      });
      return { ...expense, approvals };
    });
  }

  async createExpense(auth: AuthContext, meta: RequestMeta | undefined, input: ExpenseCreateRequest) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const category = await tx.financeExpenseCategory.findFirst({
        where: { id: input.categoryId, organizationId: orgId, isActive: true },
      });
      if (!category) throw new ValidationError('Expense category not found or inactive');
      const amount = toCents(input.amount);
      if (amount <= 0n) throw new ValidationError('Expense amount must be greater than zero');
      const expenseDate = input.expenseDate ? parseDateOnly(input.expenseDate, 'expenseDate') : new Date();
      const expenseNumber = await nextDocumentNumber(tx, orgId, 'expense', expenseDate);
      const status: FinanceExpenseStatus = input.submit ? 'submitted' : 'draft';
      const created = await tx.financeExpense.create({
        data: {
          organizationId: orgId,
          expenseNumber,
          title: input.title,
          description: input.description ?? null,
          categoryId: category.id,
          amount: formatCents(amount),
          currency: (input.currency ?? settings.baseCurrency).toUpperCase(),
          expenseDate,
          paymentMethod: input.paymentMethod,
          methodLabel: input.methodLabel ?? null,
          vendorId: input.vendorId ?? null,
          recipientName: input.recipientName ?? null,
          departmentId: input.departmentId ?? null,
          projectId: input.projectId ?? null,
          submittedBy: auth.user.id,
          receiptFileId: input.receiptFileId ?? null,
          status,
          submittedAt: status === 'submitted' ? new Date() : null,
          isReimbursable: input.isReimbursable ?? false,
          internalNotes: input.internalNotes ?? null,
        },
        include: { category: true },
      });
      if (status === 'submitted') await this.openApprovals(tx, orgId, created.id, created.amount);
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.expense.create',
        resourceType: 'finance_expense',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async updateExpense(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: Partial<ExpenseCreateRequest>,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeExpense.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Expense not found');
      if (existing.status !== 'draft' && existing.status !== 'info_requested') {
        throw new ConflictError('Only draft or info-requested expenses can be edited');
      }
      if (existing.submittedBy !== auth.user.id && existing.status === 'info_requested') {
        throw new ConflictError('Only the submitter can update a returned expense');
      }
      const amount = input.amount !== undefined ? toCents(input.amount) : undefined;
      if (amount !== undefined && amount <= 0n) throw new ValidationError('Expense amount must be greater than zero');
      const updated = await tx.financeExpense.update({
        where: { id },
        data: {
          title: input.title,
          description: input.description,
          categoryId: input.categoryId,
          amount: amount !== undefined ? formatCents(amount) : undefined,
          currency: input.currency ? input.currency.toUpperCase() : undefined,
          expenseDate: input.expenseDate ? parseDateOnly(input.expenseDate, 'expenseDate') : undefined,
          paymentMethod: input.paymentMethod,
          methodLabel: input.methodLabel,
          vendorId: input.vendorId,
          recipientName: input.recipientName,
          departmentId: input.departmentId,
          projectId: input.projectId,
          receiptFileId: input.receiptFileId,
          isReimbursable: input.isReimbursable,
          internalNotes: input.internalNotes,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.expense.update',
        resourceType: 'finance_expense',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async actOnExpense(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    action: ExpenseAction | 'info_request',
    comment?: string,
  ) {
    const normalized: ExpenseAction = action === 'info_request' ? 'request_info' : action;
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeExpense.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Expense not found');
      let nextStatus: ExpenseStatus;
      try {
        nextStatus = expenseStatusAfterAction(existing.status, normalized);
      } catch (error) {
        throw new ConflictError(error instanceof Error ? error.message : 'Invalid expense transition');
      }
      const isApproverAction = normalized === 'approve' || normalized === 'reject' || normalized === 'request_info';
      if (isApproverAction && existing.submittedBy === auth.user.id) {
        const policies = await tx.financeApprovalPolicy.findMany({
          where: { organizationId: orgId, workflowType: 'expense', isActive: true },
        });
        const requireIndependent = policies.some((policy) => policy.requireIndependentApprover);
        if (requireIndependent || normalized === 'approve') {
          throw new ConflictError('You cannot approve or reject your own expense');
        }
      }
      if ((normalized === 'submit' || normalized === 'cancel') && existing.submittedBy !== auth.user.id) {
        throw new ConflictError('Only the submitter can submit or cancel this expense');
      }
      const now = new Date();
      const updated = await tx.financeExpense.update({
        where: { id },
        data: {
          status: nextStatus,
          submittedAt: normalized === 'submit' ? now : undefined,
          reviewedBy: isApproverAction ? auth.user.id : undefined,
          reviewedAt: isApproverAction ? now : undefined,
          decisionComment: approvalComment(normalized, comment) ?? undefined,
        },
      });
      if (normalized === 'submit') {
        await this.openApprovals(tx, orgId, id, updated.amount);
      }
      if (isApproverAction) {
        await tx.financeApproval.updateMany({
          where: { organizationId: orgId, entityType: 'expense', entityId: id, status: 'pending', level: 1 },
          data: {
            status: normalized === 'approve' ? 'approved' : normalized === 'reject' ? 'rejected' : 'pending',
            comment: comment ?? null,
            decidedBy: auth.user.id,
            decidedAt: now,
          },
        });
      }
      await auditFinance(this.audit, tx, auth, meta, {
        action: `finance.expense.${normalized}`,
        resourceType: 'finance_expense',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async deleteExpense(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeExpense.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Expense not found');
      if (existing.status !== 'draft') throw new ConflictError('Only draft expenses can be deleted');
      await tx.financeExpense.delete({ where: { id } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.expense.delete',
        resourceType: 'finance_expense',
        resourceId: id,
        beforeState: existing,
      });
      return { deleted: true };
    });
  }

  async listReimbursements(auth: AuthContext, status?: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const rows = await tx.financeReimbursement.findMany({
        where: { organizationId: orgId, ...(status ? { status: status as Prisma.EnumFinanceReimbursementStatusFilter['equals'] } : {}) },
        orderBy: { createdAt: 'desc' },
        include: { expenses: true },
      });
      return rows;
    });
  }

  async createReimbursement(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: { expenseIds: string[]; notes?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const expenses = await tx.financeExpense.findMany({
        where: { id: { in: input.expenseIds }, organizationId: orgId },
      });
      if (expenses.length !== input.expenseIds.length) throw new NotFoundError('One or more expenses were not found');
      for (const expense of expenses) {
        if (expense.status !== 'approved') throw new ConflictError(`Expense ${expense.expenseNumber} is not approved`);
        if (!expense.isReimbursable) throw new ConflictError(`Expense ${expense.expenseNumber} is not reimbursable`);
        if (expense.reimbursementId) throw new ConflictError(`Expense ${expense.expenseNumber} is already reimbursed`);
        if (expense.submittedBy !== auth.user.id) {
          throw new ConflictError('Only the expense owner can request reimbursement');
        }
        if (expense.currency !== expenses[0]?.currency) {
          throw new ValidationError('Reimbursements cannot mix currencies');
        }
      }
      const total = expenses.reduce((sum, expense) => sum + toCents(expense.amount), 0n);
      const number = await nextDocumentNumber(tx, orgId, 'reimbursement');
      const created = await tx.financeReimbursement.create({
        data: {
          organizationId: orgId,
          reimbursementNumber: number,
          userId: auth.user.id,
          amount: formatCents(total),
          currency: expenses[0]?.currency ?? 'INR',
          status: 'pending',
          requestedBy: auth.user.id,
          notes: input.notes ?? null,
        },
      });
      await tx.financeExpense.updateMany({
        where: { id: { in: input.expenseIds }, organizationId: orgId },
        data: { reimbursementId: created.id },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.reimbursement.create',
        resourceType: 'finance_reimbursement',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async decideReimbursement(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    action: 'approve' | 'reject' | 'pay',
    input?: { method?: PaymentMethod; methodLabel?: string | null; referenceNumber?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeReimbursement.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Reimbursement not found');
      const now = new Date();
      if (action === 'approve' || action === 'reject') {
        if (existing.status !== 'pending') throw new ConflictError(`Reimbursement is already ${existing.status}`);
        if (existing.userId === auth.user.id) throw new ConflictError('You cannot decide your own reimbursement');
        const updated = await tx.financeReimbursement.update({
          where: { id },
          data: {
            status: action === 'approve' ? 'approved' : 'rejected',
            approvedBy: auth.user.id,
            approvedAt: now,
          },
        });
        await auditFinance(this.audit, tx, auth, meta, {
          action: `finance.reimbursement.${action}`,
          resourceType: 'finance_reimbursement',
          resourceId: id,
          beforeState: existing,
          afterState: updated,
        });
        return updated;
      }
      if (existing.status !== 'approved') throw new ConflictError('Only approved reimbursements can be paid');
      const updated = await tx.financeReimbursement.update({
        where: { id },
        data: {
          status: 'paid',
          paidBy: auth.user.id,
          paidAt: now,
          method: input?.method ?? 'bank_transfer',
          methodLabel: input?.methodLabel ?? null,
          referenceNumber: input?.referenceNumber ?? null,
        },
      });
      await tx.financeExpense.updateMany({
        where: { reimbursementId: id, organizationId: orgId },
        data: { status: 'reimbursed' },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.reimbursement.pay',
        resourceType: 'finance_reimbursement',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listApprovalPolicies(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeApprovalPolicy.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'asc' } }),
    );
  }

  async saveApprovalPolicy(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      id?: string;
      workflowType: string;
      name: string;
      levels: number;
      minAmount?: number | string | null;
      maxAmount?: number | string | null;
      requireIndependentApprover?: boolean;
      isActive?: boolean;
    },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const data = {
        workflowType: input.workflowType,
        name: input.name,
        levels: input.levels,
        minAmount: input.minAmount === null || input.minAmount === undefined ? null : formatCents(toCents(input.minAmount)),
        maxAmount: input.maxAmount === null || input.maxAmount === undefined ? null : formatCents(toCents(input.maxAmount)),
        requireIndependentApprover: input.requireIndependentApprover ?? true,
        isActive: input.isActive ?? true,
      };
      const saved = input.id
        ? await tx.financeApprovalPolicy.update({ where: { id: input.id }, data })
        : await tx.financeApprovalPolicy.create({ data: { organizationId: orgId, ...data } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.approval_policy.save',
        resourceType: 'finance_approval_policy',
        resourceId: saved.id,
        afterState: saved,
      });
      return saved;
    });
  }

  async listVendors(auth: AuthContext, search?: string) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeVendor.findMany({
        where: {
          organizationId: orgId,
          ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
        },
        orderBy: { name: 'asc' },
      }),
    );
  }

  async createVendor(auth: AuthContext, meta: RequestMeta | undefined, input: Record<string, unknown>) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (!name) throw new ValidationError('Vendor name is required');
      const existing = await tx.financeVendor.findUnique({
        where: { organizationId_name: { organizationId: orgId, name } },
      });
      if (existing) throw new ConflictError('A vendor with this name already exists');
      const created = await tx.financeVendor.create({
        data: {
          organizationId: orgId,
          name,
          contactName: stringOrNull(input.contactName),
          email: stringOrNull(input.email),
          phone: stringOrNull(input.phone),
          website: stringOrNull(input.website),
          addressLine1: stringOrNull(input.addressLine1),
          addressLine2: stringOrNull(input.addressLine2),
          city: stringOrNull(input.city),
          state: stringOrNull(input.state),
          postalCode: stringOrNull(input.postalCode),
          country: stringOrNull(input.country),
          taxId: stringOrNull(input.taxId),
          category: stringOrNull(input.category),
          paymentTermsDays: typeof input.paymentTermsDays === 'number' ? input.paymentTermsDays : 15,
          notes: stringOrNull(input.notes),
          createdBy: auth.user.id,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor.create',
        resourceType: 'finance_vendor',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async updateVendor(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: Record<string, unknown>,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeVendor.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Vendor not found');
      const updated = await tx.financeVendor.update({
        where: { id },
        data: {
          name: typeof input.name === 'string' ? input.name.trim() : undefined,
          contactName: input.contactName === undefined ? undefined : stringOrNull(input.contactName),
          email: input.email === undefined ? undefined : stringOrNull(input.email),
          phone: input.phone === undefined ? undefined : stringOrNull(input.phone),
          website: input.website === undefined ? undefined : stringOrNull(input.website),
          addressLine1: input.addressLine1 === undefined ? undefined : stringOrNull(input.addressLine1),
          addressLine2: input.addressLine2 === undefined ? undefined : stringOrNull(input.addressLine2),
          city: input.city === undefined ? undefined : stringOrNull(input.city),
          state: input.state === undefined ? undefined : stringOrNull(input.state),
          postalCode: input.postalCode === undefined ? undefined : stringOrNull(input.postalCode),
          country: input.country === undefined ? undefined : stringOrNull(input.country),
          taxId: input.taxId === undefined ? undefined : stringOrNull(input.taxId),
          category: input.category === undefined ? undefined : stringOrNull(input.category),
          paymentTermsDays: typeof input.paymentTermsDays === 'number' ? input.paymentTermsDays : undefined,
          notes: input.notes === undefined ? undefined : stringOrNull(input.notes),
          isActive: typeof input.isActive === 'boolean' ? input.isActive : undefined,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor.update',
        resourceType: 'finance_vendor',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listVendorBills(auth: AuthContext, query: { vendorId?: string; status?: string; page: number; pageSize: number }) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const { skip, take } = paginate(query.page, query.pageSize);
      const where: Prisma.FinanceVendorBillWhereInput = { organizationId: orgId };
      if (query.vendorId) where.vendorId = query.vendorId;
      if (query.status) where.status = query.status as Prisma.EnumFinanceVendorBillStatusFilter['equals'];
      const [items, total] = await Promise.all([
        tx.financeVendorBill.findMany({
          where,
          orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: { vendor: true, payments: true },
        }),
        tx.financeVendorBill.count({ where }),
      ]);
      return pageResult(items, total, query.page, query.pageSize);
    });
  }

  async createVendorBill(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      vendorId: string;
      vendorReference?: string | null;
      projectId?: string | null;
      categoryId?: string | null;
      currency?: string;
      issueDate?: string;
      dueDate?: string;
      subtotal: number | string;
      taxTotal?: number | string;
      description?: string | null;
      notes?: string | null;
    },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const vendor = await tx.financeVendor.findFirst({ where: { id: input.vendorId, organizationId: orgId } });
      if (!vendor) throw new ValidationError('Vendor not found');
      const subtotal = toCents(input.subtotal);
      const taxTotal = toCents(input.taxTotal ?? 0);
      if (subtotal <= 0n) throw new ValidationError('Bill subtotal must be greater than zero');
      if (taxTotal < 0n) throw new ValidationError('Bill tax cannot be negative');
      const total = subtotal + taxTotal;
      const issueDate = input.issueDate ? parseDateOnly(input.issueDate, 'issueDate') : new Date();
      const dueDate = input.dueDate
        ? parseDateOnly(input.dueDate, 'dueDate')
        : new Date(issueDate.getTime() + vendor.paymentTermsDays * 86_400_000);
      const billNumber = await nextDocumentNumber(tx, orgId, 'bill', issueDate);
      const created = await tx.financeVendorBill.create({
        data: {
          organizationId: orgId,
          billNumber,
          vendorReference: input.vendorReference ?? null,
          vendorId: vendor.id,
          projectId: input.projectId ?? null,
          categoryId: input.categoryId ?? null,
          currency: (input.currency ?? settings.baseCurrency).toUpperCase(),
          issueDate,
          dueDate,
          subtotal: formatCents(subtotal),
          taxTotal: formatCents(taxTotal),
          total: formatCents(total),
          balanceDue: formatCents(total),
          description: input.description ?? null,
          notes: input.notes ?? null,
          createdBy: auth.user.id,
        },
        include: { vendor: true },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor_bill.create',
        resourceType: 'finance_vendor_bill',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async submitVendorBill(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return this.transitionBill(auth, meta, id, ['draft'], 'pending_approval');
  }

  async approveVendorBill(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const bill = await tx.financeVendorBill.findFirst({ where: { id, organizationId: orgId } });
      if (!bill) throw new NotFoundError('Vendor bill not found');
      if (bill.status !== 'pending_approval' && bill.status !== 'draft') {
        throw new ConflictError(`Vendor bill is ${bill.status}`);
      }
      if (bill.createdBy === auth.user.id) throw new ConflictError('You cannot approve a bill you created');
      const updated = await tx.financeVendorBill.update({
        where: { id },
        data: { status: 'approved', approvedBy: auth.user.id, approvedAt: new Date() },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor_bill.approve',
        resourceType: 'finance_vendor_bill',
        resourceId: id,
        beforeState: bill,
        afterState: updated,
      });
      return updated;
    });
  }

  async recordVendorBillPayment(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: { amount: number | string; paymentDate?: string; method: PaymentMethod; referenceNumber?: string | null; notes?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const bill = await tx.financeVendorBill.findFirst({ where: { id, organizationId: orgId } });
      if (!bill) throw new NotFoundError('Vendor bill not found');
      if (!['approved', 'partially_paid', 'overdue'].includes(bill.status)) {
        throw new ConflictError(`Cannot pay a vendor bill in status ${bill.status}`);
      }
      const amount = toCents(input.amount);
      if (amount <= 0n) throw new ValidationError('Payment amount must be greater than zero');
      if (amount > toCents(bill.balanceDue)) {
        throw new ValidationError(`Payment exceeds the outstanding balance of ${String(bill.balanceDue)}`);
      }
      const payment = await tx.financeVendorBillPayment.create({
        data: {
          organizationId: orgId,
          billId: id,
          amount: formatCents(amount),
          currency: bill.currency,
          paymentDate: input.paymentDate ? parseDateOnly(input.paymentDate, 'paymentDate') : new Date(),
          method: input.method,
          referenceNumber: input.referenceNumber ?? null,
          notes: input.notes ?? null,
          recordedBy: auth.user.id,
        },
      });
      const amountPaid = toCents(bill.amountPaid) + amount;
      const balance = toCents(bill.total) - amountPaid;
      const updated = await tx.financeVendorBill.update({
        where: { id },
        data: {
          amountPaid: formatCents(amountPaid),
          balanceDue: formatCents(balance < 0n ? 0n : balance),
          status: billStatusFromBalance(bill.total, formatCents(amountPaid), bill.dueDate),
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor_bill.payment',
        resourceType: 'finance_vendor_bill',
        resourceId: id,
        beforeState: bill,
        afterState: updated,
      });
      return { payment, bill: updated };
    });
  }

  async cancelVendorBill(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const bill = await tx.financeVendorBill.findFirst({ where: { id, organizationId: orgId } });
      if (!bill) throw new NotFoundError('Vendor bill not found');
      if (bill.status !== 'draft' && bill.status !== 'pending_approval') {
        throw new ConflictError(`Cannot cancel a vendor bill in status ${bill.status}`);
      }
      const updated = await tx.financeVendorBill.update({
        where: { id },
        data: { status: 'cancelled', balanceDue: '0' },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor_bill.cancel',
        resourceType: 'finance_vendor_bill',
        resourceId: id,
        beforeState: bill,
        afterState: updated,
      });
      return updated;
    });
  }

  private async transitionBill(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    from: string[],
    to: 'pending_approval',
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const bill = await tx.financeVendorBill.findFirst({ where: { id, organizationId: orgId } });
      if (!bill) throw new NotFoundError('Vendor bill not found');
      if (!from.includes(bill.status)) throw new ConflictError(`Vendor bill is ${bill.status}`);
      const updated = await tx.financeVendorBill.update({ where: { id }, data: { status: to } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.vendor_bill.submit',
        resourceType: 'finance_vendor_bill',
        resourceId: id,
        beforeState: bill,
        afterState: updated,
      });
      return updated;
    });
  }

  private async openApprovals(
    tx: TenantTransaction,
    organizationId: string,
    expenseId: string,
    amount: string | { toString(): string },
  ) {
    const policies = await tx.financeApprovalPolicy.findMany({
      where: { organizationId, workflowType: 'expense', isActive: true },
    });
    const levels = requiredApprovalLevels(policies, 'expense', amount);
    await tx.financeApproval.createMany({
      data: Array.from({ length: levels }, (_unused, index) => ({
        organizationId,
        workflowType: 'expense',
        entityType: 'expense',
        entityId: expenseId,
        level: index + 1,
        status: 'pending',
      })),
    });
  }
}

function approvalComment(action: ExpenseAction, comment?: string): string | null {
  if (!comment) return null;
  if (action === 'approve' || action === 'reject' || action === 'request_info') return comment;
  return null;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function billStatusFromBalance(
  total: string | { toString(): string },
  amountPaid: string,
  dueDate: Date,
  now = new Date(),
): 'paid' | 'partially_paid' | 'approved' | 'overdue' {
  const balance = toCents(total.toString()) - toCents(amountPaid);
  if (balance <= 0n) return 'paid';
  if (toCents(amountPaid) > 0n) return 'partially_paid';
  return dueDate.getTime() < now.getTime() ? 'overdue' : 'approved';
}

export { invoiceStatusFromBalance };
