import { Inject, Injectable } from '@nestjs/common';
import type { FinanceInvoiceStatus, Prisma, TenantTransaction } from '@scaleos/database';
import type { DatabaseClient } from '@scaleos/database';
import { randomBytes } from 'node:crypto';
import { enqueueJob } from '@scaleos/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import { FEATURES } from '@scaleos/types';
import { FeatureService } from '../features/feature.service';
import {
  applyDeposit,
  freezeTaxDetail,
  lockKey,
  nextFiscalNumber,
  priceGstLines,
  recalculateInvoice,
  recordTds,
  releaseInvoiceSources,
  saveTaxDetail,
  storedTaxLines,
  taxContext,
  workspaceToday,
} from './tax-store';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  canTransitionInvoice,
  computeDueDate,
  computeInvoiceTotals,
  computeLineTotals,
  formatCents,
  invoiceBalance,
  refundableAmount,
  toCents,
} from './finance-logic';
import {
  auditFinance,
  ensureFinanceSettings,
  findInvoiceOrThrow,
  logInvoiceEvent,
  nextDocumentNumber,
  pageResult,
  paginate,
  parseDateOnly,
  withFinanceTenant,
} from './finance-shared';

export interface InvoiceLineRequest {
  serviceId?: string | null;
  description: string;
  quantity: number | string;
  unitPrice: number | string;
  discountPercent?: number | string;
  taxRatePercent?: number | string;
  taxName?: string | null;
  taxInclusive?: boolean;
  sortOrder?: number;
  taxRuleKey?: string | null;
  sacCode?: string | null;
}

export interface InvoiceCreateRequest {
  clientId: string;
  projectId?: string | null;
  dealId?: string | null;
  proposalId?: string | null;
  contractId?: string | null;
  milestoneId?: string | null;
  currency?: string;
  exchangeRate?: number | string;
  issueDate?: string;
  dueDate?: string;
  paymentTermsDays?: number;
  notes?: string | null;
  terms?: string | null;
  internalNotes?: string | null;
  taxRegime?: 'gst' | 'non_gst';
  lines: InvoiceLineRequest[];
}

export interface InvoiceSource {
  sourceType: string;
  sourceId: string;
}

export interface InvoiceListQuery {
  status?: FinanceInvoiceStatus;
  clientId?: string;
  projectId?: string;
  search?: string;
  from?: string;
  to?: string;
  overdueOnly?: boolean;
  page: number;
  pageSize: number;
}

export interface PaymentRequest {
  invoiceId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  amount: number | string;
  currency?: string;
  method: 'bank_transfer' | 'upi' | 'cash' | 'card' | 'payment_gateway' | 'other';
  methodLabel?: string | null;
  referenceNumber?: string | null;
  paymentDate?: string;
  notes?: string | null;
  tds?: { ruleKey: string; amount: number | string } | null;
  idempotencyKey?: string;
}

function mapLines(
  lines: InvoiceLineRequest[],
  defaults: { taxInclusive: boolean },
  resolveTaxRate?: (line: InvoiceLineRequest) => number | string | undefined,
): { computed: ReturnType<typeof computeLineTotals>; line: InvoiceLineRequest; taxInclusive: boolean; taxRate: number | string }[] {
  if (lines.length === 0) throw new ValidationError('An invoice needs at least one line item');
  return lines.map((line) => {
    const taxInclusive = line.taxInclusive ?? defaults.taxInclusive;
    const taxRate = line.taxRatePercent ?? resolveTaxRate?.(line) ?? 0;
    let computed: ReturnType<typeof computeLineTotals>;
    try {
      computed = computeLineTotals({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent ?? 0,
        taxRatePercent: taxRate,
        taxInclusive,
      });
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : 'Invalid line item');
    }
    return { computed, line, taxInclusive, taxRate };
  });
}

/** Totals must use the same resolved tax settings as the lines. */
function totalsOf(mapped: ReturnType<typeof mapLines>) {
  return computeInvoiceTotals(
    mapped.map((entry) => ({ ...entry.line, taxInclusive: entry.taxInclusive, taxRatePercent: entry.taxRate })),
  );
}

function cents(value: number | string): bigint {
  try {
    return toCents(value);
  } catch {
    throw new ValidationError('Enter a valid amount');
  }
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  /** Prices lines. GST applies when asked for, or by default when the workspace has a default GST rule. */
  private async priceLines(
    tx: TenantTransaction,
    orgId: string,
    input: { clientId: string | null; on: Date; regime?: 'gst' | 'non_gst'; lines: InvoiceLineRequest[] },
  ) {
    const settings = await ensureFinanceSettings(tx, orgId);
    let regime = input.regime;
    if (regime === undefined && settings.gstEnabled) {
      const profile = await tx.taxProfile.findFirst({ where: { organizationId: orgId } });
      regime = profile?.defaultGstRuleKey ? 'gst' : 'non_gst';
    }
    const context = await taxContext(tx, orgId, input.clientId, input.on, regime ?? 'non_gst');
    if (!context.gst) {
      const mapped = mapLines(input.lines, { taxInclusive: settings.taxInclusiveDefault });
      return { context, priced: null, mapped, totals: totalsOf(mapped) };
    }
    await this.features.assertEnabled(orgId, [FEATURES.financeGstTds]);
    const priced = await priceGstLines(tx, orgId, context, input.on, input.lines);
    const mapped = mapLines(
      input.lines.map((line, i) => ({
        ...line,
        taxRatePercent: priced.lines[i]?.rate ?? '0',
        taxName: priced.lines[i]?.label.slice(0, 60) ?? 'GST',
        taxInclusive: false,
        sortOrder: i,
      })),
      { taxInclusive: false },
    );
    return { context, priced, mapped, totals: totalsOf(mapped) };
  }

  async getSettings(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => ensureFinanceSettings(tx, orgId));
  }

  async updateSettings(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: Partial<Record<string, unknown>>,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await ensureFinanceSettings(tx, orgId);
      const updated = await tx.financeSetting.update({
        where: { id: orgId },
        data: {
          baseCurrency: typeof input.baseCurrency === 'string' ? input.baseCurrency : undefined,
          taxInclusiveDefault:
            typeof input.taxInclusiveDefault === 'boolean' ? input.taxInclusiveDefault : undefined,
          defaultPaymentTerms:
            typeof input.defaultPaymentTerms === 'number' ? input.defaultPaymentTerms : undefined,
          invoicePrefix: typeof input.invoicePrefix === 'string' ? input.invoicePrefix : undefined,
          invoiceNumberFormat:
            typeof input.invoiceNumberFormat === 'string' ? input.invoiceNumberFormat : undefined,
          financialYearStartMonth:
            typeof input.financialYearStartMonth === 'number' ? input.financialYearStartMonth : undefined,
          gstEnabled: typeof input.gstEnabled === 'boolean' ? input.gstEnabled : undefined,
          gstin: typeof input.gstin === 'string' ? input.gstin : undefined,
          legalName: typeof input.legalName === 'string' ? input.legalName : undefined,
          taxRegistrationNumber:
            typeof input.taxRegistrationNumber === 'string' ? input.taxRegistrationNumber : undefined,
          invoiceNotes: typeof input.invoiceNotes === 'string' ? input.invoiceNotes : undefined,
          invoiceTerms: typeof input.invoiceTerms === 'string' ? input.invoiceTerms : undefined,
          invoiceBrandColor:
            typeof input.invoiceBrandColor === 'string' ? input.invoiceBrandColor : undefined,
          agingPeriods: (input.agingPeriods as Prisma.InputJsonValue) ?? undefined,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.settings.update',
        resourceType: 'finance_settings',
        resourceId: orgId,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async listTaxRates(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeTaxRate.findMany({ where: { organizationId: orgId }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] }),
    );
  }

  async createTaxRate(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: { name: string; ratePercent: number | string; isInclusive?: boolean; isDefault?: boolean; description?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeTaxRate.findUnique({
        where: { organizationId_name: { organizationId: orgId, name: input.name } },
      });
      if (existing) throw new ConflictError('A tax rate with this name already exists');
      if (input.isDefault) {
        await tx.financeTaxRate.updateMany({ where: { organizationId: orgId }, data: { isDefault: false } });
      }
      const created = await tx.financeTaxRate.create({
        data: {
          organizationId: orgId,
          name: input.name,
          ratePercent: String(input.ratePercent),
          isInclusive: input.isInclusive ?? false,
          isDefault: input.isDefault ?? false,
          description: input.description ?? null,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.tax_rate.create',
        resourceType: 'finance_tax_rate',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async updateTaxRate(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: { name?: string; ratePercent?: number | string; isInclusive?: boolean; isDefault?: boolean; isActive?: boolean; description?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeTaxRate.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Tax rate not found');
      if (input.isDefault) {
        await tx.financeTaxRate.updateMany({ where: { organizationId: orgId }, data: { isDefault: false } });
      }
      const updated = await tx.financeTaxRate.update({
        where: { id },
        data: {
          name: input.name,
          ratePercent: input.ratePercent !== undefined && input.ratePercent !== null ? String(input.ratePercent) : undefined,
          isInclusive: input.isInclusive,
          isDefault: input.isDefault,
          isActive: input.isActive,
          description: input.description,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.tax_rate.update',
        resourceType: 'finance_tax_rate',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  async listInvoices(auth: AuthContext, query: InvoiceListQuery) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const { skip, take } = paginate(query.page, query.pageSize);
      const where: Prisma.FinanceInvoiceWhereInput = { organizationId: orgId };
      if (query.status) where.status = query.status;
      if (query.clientId) where.clientId = query.clientId;
      if (query.projectId) where.projectId = query.projectId;
      if (query.overdueOnly) {
        where.status = { in: ['issued', 'partially_paid', 'overdue'] };
        where.dueDate = { lt: new Date() };
      }
      if (query.search) {
        // Invoices store only the client id, so match client names first.
        const clients = await tx.client.findMany({
          where: { organizationId: orgId, name: { contains: query.search, mode: 'insensitive' } },
          select: { id: true },
          take: 200,
        });
        where.OR = [
          { invoiceNumber: { contains: query.search, mode: 'insensitive' } },
          ...(clients.length > 0 ? [{ clientId: { in: clients.map((c) => c.id) } }] : []),
        ];
      }
      if (query.from || query.to) {
        where.issueDate = {
          gte: query.from ? parseDateOnly(query.from, 'from') : undefined,
          lte: query.to ? parseDateOnly(query.to, 'to') : undefined,
        };
      }
      const [items, total] = await Promise.all([
        tx.financeInvoice.findMany({
          where,
          orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        }),
        tx.financeInvoice.count({ where }),
      ]);
      return pageResult(items, total, query.page, query.pageSize);
    });
  }

  async getInvoice(auth: AuthContext, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const invoice = await tx.financeInvoice.findFirst({
        where: { id, organizationId: orgId },
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
          payments: { orderBy: { paymentDate: 'desc' } },
          creditNotes: { include: { items: true }, orderBy: { createdAt: 'desc' } },
          events: { orderBy: { createdAt: 'desc' } },
          revisions: { orderBy: { revision: 'desc' } },
        },
      });
      if (!invoice) throw new NotFoundError('Invoice not found');
      const taxDetail = await tx.invoiceTaxDetail.findFirst({ where: { organizationId: orgId, invoiceId: id } });
      const tds = await tx.paymentTds.findMany({ where: { organizationId: orgId, invoiceId: id } });
      return { ...invoice, taxDetail, tds };
    });
  }

  async createInvoice(auth: AuthContext, meta: RequestMeta | undefined, input: InvoiceCreateRequest) {
    return withFinanceTenant(this.db, auth, (tx, orgId) => this.createInvoiceTx(tx, orgId, auth, meta, input));
  }

  async createInvoiceTx(
    tx: TenantTransaction,
    orgId: string,
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: InvoiceCreateRequest,
    source?: InvoiceSource,
  ) {
    {
      const settings = await ensureFinanceSettings(tx, orgId);
      const issueDate = input.issueDate ? parseDateOnly(input.issueDate, 'issueDate') : await workspaceToday(tx, orgId);
      const terms = input.paymentTermsDays ?? settings.defaultPaymentTerms;
      const dueDate = input.dueDate ? parseDateOnly(input.dueDate, 'dueDate') : computeDueDate(issueDate, terms);
      const { context, priced, mapped, totals } = await this.priceLines(tx, orgId, {
        clientId: input.clientId,
        on: issueDate,
        regime: input.taxRegime,
        lines: input.lines,
      });
      // GST numbers are given at issue time, so abandoned drafts leave no gaps in the series.
      const invoiceNumber = context.gst
        ? `DRAFT-${randomBytes(4).toString('hex').toUpperCase()}`
        : await nextDocumentNumber(tx, orgId, 'invoice', issueDate);
      const currency = (input.currency ?? settings.baseCurrency).toUpperCase();

      const invoice = await tx.financeInvoice.create({
        data: {
          organizationId: orgId,
          invoiceNumber,
          sourceType: source?.sourceType ?? null,
          sourceId: source?.sourceId ?? null,
          clientId: input.clientId,
          projectId: input.projectId ?? null,
          dealId: input.dealId ?? null,
          proposalId: input.proposalId ?? null,
          contractId: input.contractId ?? null,
          milestoneId: input.milestoneId ?? null,
          currency,
          exchangeRate: String(input.exchangeRate ?? 1),
          issueDate,
          dueDate,
          paymentTermsDays: terms,
          ...totals,
          balanceDue: totals.total,
          notes: input.notes ?? settings.invoiceNotes,
          terms: input.terms ?? settings.invoiceTerms,
          internalNotes: input.internalNotes ?? null,
          createdBy: auth.user.id,
          items: {
            create: mapped.map((entry, index) => ({
              organizationId: orgId,
              serviceId: entry.line.serviceId ?? null,
              description: entry.line.description,
              quantity: String(entry.line.quantity),
              unitPrice: String(entry.line.unitPrice),
              discountPercent: String(entry.line.discountPercent ?? 0),
              taxRatePercent: String(entry.taxRate),
              taxName: entry.line.taxName ?? null,
              taxInclusive: entry.taxInclusive,
              ...entry.computed,
              sortOrder: entry.line.sortOrder ?? index,
            })),
          },
          events: {
            create: {
              organizationId: orgId,
              eventType: 'created',
              actorUserId: auth.user.id,
            },
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      await saveTaxDetail(tx, orgId, invoice.id, context, priced);
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.create',
        resourceType: 'finance_invoice',
        resourceId: invoice.id,
        afterState: invoice,
      });
      return invoice;
    }
  }

  async updateInvoice(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: Partial<InvoiceCreateRequest> & { reason?: string },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (before.status !== 'draft' && before.status !== 'pending_approval') {
        throw new ConflictError('Only draft or pending invoices can be edited');
      }
      const beforeItems = await tx.financeInvoiceItem.findMany({
        where: { invoiceId: id },
        orderBy: { sortOrder: 'asc' },
      });
      const previousRevision = await tx.financeInvoiceRevision.findFirst({
        where: { invoiceId: id },
        orderBy: { revision: 'desc' },
      });
      const snapshot = JSON.parse(
        JSON.stringify({ invoice: before, items: beforeItems }),
      ) as Prisma.InputJsonValue;

      let totalsUpdate: { subtotal: string; discountTotal: string; taxTotal: string; total: string } | null = null;
      const detail = await tx.invoiceTaxDetail.findFirst({ where: { organizationId: orgId, invoiceId: id } });
      const wasGst = detail?.regime === 'gst';
      if (input.taxRegime && input.taxRegime !== (wasGst ? 'gst' : 'non_gst')) {
        throw new ConflictError('The tax type of a draft cannot change. Create a new invoice instead.');
      }
      const stored = storedTaxLines(detail?.lines);
      const lines: InvoiceLineRequest[] | undefined =
        input.lines ??
        (wasGst
          ? beforeItems.map((item, i) => ({
              serviceId: item.serviceId,
              description: item.description,
              quantity: item.quantity.toString(),
              unitPrice: item.unitPrice.toString(),
              discountPercent: item.discountPercent.toString(),
              taxRuleKey: stored[i]?.ruleKey,
              sacCode: stored[i]?.sacCode,
            }))
          : undefined);
      if (lines) {
        const { context, priced, mapped, totals } = await this.priceLines(tx, orgId, {
          clientId: input.clientId ?? before.clientId,
          on: input.issueDate ? parseDateOnly(input.issueDate, 'issueDate') : before.issueDate,
          regime: wasGst ? 'gst' : 'non_gst',
          lines,
        });
        totalsUpdate = totals;
        if (detail) await saveTaxDetail(tx, orgId, id, context, priced);
        await tx.financeInvoiceItem.deleteMany({ where: { invoiceId: id } });
        await tx.financeInvoiceItem.createMany({
          data: mapped.map((entry, index) => ({
            organizationId: orgId,
            invoiceId: id,
            serviceId: entry.line.serviceId ?? null,
            description: entry.line.description,
            quantity: String(entry.line.quantity),
            unitPrice: String(entry.line.unitPrice),
            discountPercent: String(entry.line.discountPercent ?? 0),
            taxRatePercent: String(entry.taxRate),
            taxName: entry.line.taxName ?? null,
            taxInclusive: entry.taxInclusive,
            ...entry.computed,
            sortOrder: entry.line.sortOrder ?? index,
          })),
        });
      }
      const issueDate = input.issueDate ? parseDateOnly(input.issueDate, 'issueDate') : undefined;
      const dueDate = input.dueDate ? parseDateOnly(input.dueDate, 'dueDate') : undefined;
      const updated = await tx.financeInvoice.update({
        where: { id },
        data: {
          clientId: input.clientId ?? undefined,
          projectId: input.projectId === undefined ? undefined : input.projectId,
          notes: input.notes === undefined ? undefined : input.notes,
          terms: input.terms === undefined ? undefined : input.terms,
          internalNotes: input.internalNotes === undefined ? undefined : input.internalNotes,
          currency: input.currency ? input.currency.toUpperCase() : undefined,
          issueDate,
          dueDate,
          revision: before.revision + 1,
          ...(totalsUpdate ? { ...totalsUpdate, balanceDue: totalsUpdate.total } : {}),
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      await tx.financeInvoiceRevision.create({
        data: {
          organizationId: orgId,
          invoiceId: id,
          revision: previousRevision ? previousRevision.revision + 1 : before.revision,
          snapshot,
          changedBy: auth.user.id,
          reason: input.reason ?? null,
        },
      });
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: id,
        eventType: 'updated',
        actorUserId: auth.user.id,
        metadata: { revision: updated.revision },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.update',
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async submitInvoiceForApproval(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return this.transitionInvoice(auth, meta, id, 'pending_approval', 'submitted_for_approval');
  }

  async issueInvoice(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (!canTransitionInvoice(before.status, 'issued')) {
        throw new ConflictError(`Cannot issue an invoice in status ${before.status}`);
      }
      if (toCents(before.total) < 0n) throw new ValidationError('Invoice total cannot be negative');
      if (before.status === 'pending_approval' && !auth.permissions.includes('finance.invoices.approve')) {
        throw new ForbiddenError('This invoice is waiting for approval.');
      }
      const now = new Date();
      const finalNumber = await freezeTaxDetail(tx, orgId, before);
      await tx.financeInvoice.update({
        where: { id },
        data: {
          invoiceNumber: finalNumber ?? undefined,
          status: 'issued',
          issuedAt: before.issuedAt ?? now,
          approvedBy: before.status === 'pending_approval' ? auth.user.id : before.approvedBy,
          approvedAt: before.status === 'pending_approval' ? now : before.approvedAt,
        },
      });
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: id,
        eventType: 'issued',
        actorUserId: auth.user.id,
      });
      await applyDeposit(tx, orgId, id, auth.user.id);
      const updated = await tx.financeInvoice.findUniqueOrThrow({ where: { id } });
      await enqueueJob(tx, orgId, `pdf:invoice:${id}`, { name: 'pdf.render', payload: { scope: 'invoice', targetId: id } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.issue',
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async cancelInvoice(auth: AuthContext, meta: RequestMeta | undefined, id: string, reason: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (!canTransitionInvoice(before.status, 'cancelled')) {
        throw new ConflictError(`Cannot cancel an invoice in status ${before.status}`);
      }
      const updated = await tx.financeInvoice.update({
        where: { id },
        data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason },
      });
      await releaseInvoiceSources(tx, orgId, id);
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: id,
        eventType: 'cancelled',
        actorUserId: auth.user.id,
        metadata: { reason },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.cancel',
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async voidInvoice(auth: AuthContext, meta: RequestMeta | undefined, id: string, reason: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (!canTransitionInvoice(before.status, 'void')) {
        throw new ConflictError(`Cannot void an invoice in status ${before.status}`);
      }
      if (toCents(before.amountPaid) > 0n) {
        throw new ConflictError('Invoices with recorded payments must be refunded before voiding');
      }
      const updated = await tx.financeInvoice.update({
        where: { id },
        data: { status: 'void', voidedAt: new Date(), voidReason: reason, balanceDue: '0' },
      });
      await releaseInvoiceSources(tx, orgId, id);
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: id,
        eventType: 'voided',
        actorUserId: auth.user.id,
        metadata: { reason },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.void',
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async deleteInvoice(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (before.status !== 'draft') {
        throw new ConflictError('Only draft invoices can be deleted; cancel or void issued invoices instead');
      }
      const paymentCount = await tx.financePayment.count({ where: { invoiceId: id } });
      if (paymentCount > 0) throw new ConflictError('Invoices with payments cannot be deleted');
      await tx.financeInvoice.delete({ where: { id } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.invoice.delete',
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
      });
      return { deleted: true };
    });
  }

  private async transitionInvoice(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    to: FinanceInvoiceStatus,
    eventType: string,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const before = await findInvoiceOrThrow(tx, orgId, id);
      if (!canTransitionInvoice(before.status, to)) {
        throw new ConflictError(`Cannot move an invoice from ${before.status} to ${to}`);
      }
      const updated = await tx.financeInvoice.update({ where: { id }, data: { status: to } });
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: id,
        eventType,
        actorUserId: auth.user.id,
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: `finance.invoice.${eventType}`,
        resourceType: 'finance_invoice',
        resourceId: id,
        beforeState: before,
        afterState: updated,
      });
      return updated;
    });
  }

  async recordPayment(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: PaymentRequest,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const idempotencyKey = input.idempotencyKey ? `manual:${input.idempotencyKey}` : null;
      if (idempotencyKey) {
        await lockKey(tx, `${orgId}:${idempotencyKey}`);
        const repeat = await tx.financePayment.findFirst({ where: { organizationId: orgId, idempotencyKey } });
        if (repeat) return repeat;
      }
      const amount = cents(input.amount);
      const tdsAmount = input.tds ? cents(input.tds.amount) : 0n;
      if (amount <= 0n) throw new ValidationError('Payment amount must be greater than zero');
      if (input.tds) {
        if (!input.invoiceId) throw new ValidationError('TDS can only be recorded against an invoice');
        if (tdsAmount <= 0n) throw new ValidationError('TDS amount must be greater than zero');
        await this.features.assertEnabled(orgId, [FEATURES.financeGstTds]);
      }
      const paymentDate = input.paymentDate
        ? parseDateOnly(input.paymentDate, 'paymentDate')
        : await workspaceToday(tx, orgId);
      let invoice: Awaited<ReturnType<typeof findInvoiceOrThrow>> | null = null;
      if (input.invoiceId) {
        invoice = await findInvoiceOrThrow(tx, orgId, input.invoiceId);
        if (!['issued', 'partially_paid', 'overdue'].includes(invoice.status)) {
          throw new ConflictError(`Cannot record a payment against an invoice in status ${invoice.status}`);
        }
        const balance = invoiceBalance({
          total: invoice.total,
          amountPaid: invoice.amountPaid,
          amountCredited: invoice.amountCredited,
        });
        if (input.currency && input.currency.toUpperCase() !== invoice.currency) {
          throw new ValidationError(`Payment currency must match the invoice currency (${invoice.currency})`);
        }
        if (input.clientId && invoice.clientId && input.clientId !== invoice.clientId) {
          throw new ValidationError('This invoice belongs to another client');
        }
        if (amount + tdsAmount > toCents(balance.balanceDue)) {
          throw new ValidationError(`Payment exceeds the outstanding balance of ${balance.balanceDue}`);
        }
      }
      const receiptNumber = await nextDocumentNumber(tx, orgId, 'receipt', paymentDate);
      const currency = (input.currency ?? invoice?.currency ?? settings.baseCurrency).toUpperCase();
      const payment = await tx.financePayment.create({
        data: {
          organizationId: orgId,
          receiptNumber,
          invoiceId: invoice?.id ?? null,
          clientId: input.clientId ?? invoice?.clientId ?? null,
          projectId: input.projectId ?? invoice?.projectId ?? null,
          amount: formatCents(amount),
          currency,
          method: input.method,
          methodLabel: input.methodLabel ?? null,
          referenceNumber: input.referenceNumber ?? null,
          paymentDate,
          notes: input.notes ?? null,
          status: 'recorded',
          source: 'manual',
          isManualEntry: true,
          recordedBy: auth.user.id,
          verifiedBy: auth.user.id,
          verifiedAt: new Date(),
          idempotencyKey,
        },
      });
      if (invoice && input.tds) {
        const items = await tx.financeInvoiceItem.findMany({ where: { invoiceId: invoice.id }, select: { netAmount: true } });
        const base = items.reduce((sum, item) => sum + toCents(item.netAmount), 0n);
        if (tdsAmount > base) throw new ValidationError('TDS cannot exceed the taxable value of the invoice');
        await recordTds(tx, orgId, {
          paymentId: payment.id,
          invoiceId: invoice.id,
          ruleKey: input.tds.ruleKey,
          amount: tdsAmount,
          base,
          on: paymentDate,
        });
      }
      if (invoice) await this.recalculateInvoice(tx, orgId, invoice.id, 'payment_recorded', auth.user.id);
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.payment.record',
        resourceType: 'finance_payment',
        resourceId: payment.id,
        afterState: payment,
      });
      return payment;
    });
  }

  async listPayments(
    auth: AuthContext,
    query: { invoiceId?: string; clientId?: string; status?: string; from?: string; to?: string; page: number; pageSize: number },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const { skip, take } = paginate(query.page, query.pageSize);
      const where: Prisma.FinancePaymentWhereInput = { organizationId: orgId };
      if (query.invoiceId) where.invoiceId = query.invoiceId;
      if (query.clientId) where.clientId = query.clientId;
      if (query.status) where.status = query.status as Prisma.EnumFinancePaymentStatusFilter['equals'];
      if (query.from || query.to) {
        where.paymentDate = {
          gte: query.from ? parseDateOnly(query.from, 'from') : undefined,
          lte: query.to ? parseDateOnly(query.to, 'to') : undefined,
        };
      }
      const [items, total] = await Promise.all([
        tx.financePayment.findMany({
          where,
          orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: { refunds: true },
        }),
        tx.financePayment.count({ where }),
      ]);
      return pageResult(items, total, query.page, query.pageSize);
    });
  }

  async requestRefund(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    paymentId: string,
    input: { amount: number | string; reason: string; notes?: string | null },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      await lockKey(tx, `refund:${paymentId}`);
      const payment = await tx.financePayment.findFirst({ where: { id: paymentId, organizationId: orgId } });
      if (!payment) throw new NotFoundError('Payment not found');
      if (await tx.deposit.findFirst({ where: { organizationId: orgId, paymentId, appliedInvoiceId: null } })) {
        throw new ConflictError('An unapplied deposit cannot be refunded here.');
      }
      if (payment.status === 'failed' || payment.status === 'reversed') {
        throw new ConflictError('Failed or reversed payments cannot be refunded');
      }
      const existingRefunds = await tx.financeRefund.findMany({
        where: { paymentId, status: { in: ['pending', 'approved', 'processed'] } },
      });
      const reserved = existingRefunds.reduce((sum, refund) => sum + toCents(refund.amount), 0n);
      const available = toCents(refundableAmount(payment.amount, formatCents(reserved)));
      const requested = cents(input.amount);
      if (requested <= 0n) throw new ValidationError('Refund amount must be greater than zero');
      if (requested > available) {
        throw new ValidationError(`Refund exceeds refundable amount of ${formatCents(available)}`);
      }
      const refund = await tx.financeRefund.create({
        data: {
          organizationId: orgId,
          paymentId,
          invoiceId: payment.invoiceId,
          amount: formatCents(requested),
          currency: payment.currency,
          reason: input.reason,
          status: 'pending',
          requestedBy: auth.user.id,
          notes: input.notes ?? null,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.refund.request',
        resourceType: 'finance_refund',
        resourceId: refund.id,
        afterState: refund,
      });
      return refund;
    });
  }

  async decideRefund(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    refundId: string,
    decision: 'approved' | 'rejected' | 'processed',
    comment?: string,
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      await lockKey(tx, `refund-decision:${orgId}`);
      const refund = await tx.financeRefund.findFirst({ where: { id: refundId, organizationId: orgId } });
      if (refund?.invoiceId) await findInvoiceOrThrow(tx, orgId, refund.invoiceId);
      if (!refund) throw new NotFoundError('Refund not found');
      const now = new Date();
      if (refund.status === 'pending' && (decision === 'approved' || decision === 'rejected')) {
        const updated = await tx.financeRefund.update({
          where: { id: refundId },
          data: {
            status: decision,
            approvedBy: auth.user.id,
            approvedAt: now,
            notes: comment ?? refund.notes,
          },
        });
        await auditFinance(this.audit, tx, auth, meta, {
          action: `finance.refund.${decision}`,
          resourceType: 'finance_refund',
          resourceId: refundId,
          beforeState: refund,
          afterState: updated,
        });
        return updated;
      }
      if (refund.status === 'approved' && decision === 'processed') {
        const updated = await tx.financeRefund.update({
          where: { id: refundId },
          data: { status: 'processed', processedAt: now, notes: comment ?? refund.notes },
        });
        const payment = await tx.financePayment.findUniqueOrThrow({ where: { id: refund.paymentId } });
        const processedRefunds = await tx.financeRefund.findMany({
          where: { paymentId: payment.id, status: 'processed' },
        });
        const refundedTotal = processedRefunds.reduce((sum, row) => sum + toCents(row.amount), 0n);
        const fullyRefunded = refundedTotal >= toCents(payment.amount);
        await tx.financePayment.update({
          where: { id: payment.id },
          data: { status: fullyRefunded ? 'refunded' : 'partially_refunded' },
        });
        if (refund.invoiceId) {
          await this.recalculateInvoice(tx, orgId, refund.invoiceId, 'refund_processed', auth.user.id);
        }
        await auditFinance(this.audit, tx, auth, meta, {
          action: 'finance.refund.process',
          resourceType: 'finance_refund',
          resourceId: refundId,
          beforeState: refund,
          afterState: updated,
        });
        return updated;
      }
      throw new ConflictError(`Cannot move a refund from ${refund.status} to ${decision}`);
    });
  }

  async createCreditNote(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: { invoiceId: string; reason: string; notes?: string | null; lines: InvoiceLineRequest[] },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const invoice = await findInvoiceOrThrow(tx, orgId, input.invoiceId);
      if (['draft', 'pending_approval', 'cancelled', 'void'].includes(invoice.status)) {
        throw new ConflictError(`Credit notes cannot be issued against ${invoice.status} invoices`);
      }
      const detail = await tx.invoiceTaxDetail.findFirst({ where: { organizationId: orgId, invoiceId: invoice.id } });
      let lines = input.lines;
      if (detail?.regime === 'gst') {
        // A credit note reverses tax at the rate charged on the original invoice.
        const original = storedTaxLines(detail.lines);
        lines = input.lines.map((line) => {
          const match = line.taxRuleKey ? original.find((o) => o.ruleKey === line.taxRuleKey) : original[0];
          if (!match) throw new ValidationError('That GST rate was not charged on this invoice');
          return { ...line, taxRatePercent: match.rate, taxInclusive: false };
        });
      }
      const mapped = mapLines(lines, { taxInclusive: false });
      const totals = totalsOf(mapped);
      const alreadyCredited = await tx.financeCreditNote.findMany({
        where: { invoiceId: invoice.id, status: { in: ['issued', 'applied', 'pending_approval'] } },
      });
      const committed = alreadyCredited.reduce((sum, note) => sum + toCents(note.total), 0n);
      if (committed + toCents(totals.total) > toCents(invoice.total)) {
        throw new ValidationError('Credit notes cannot exceed the invoice total');
      }
      const issuedOn = await workspaceToday(tx, orgId);
      const number =
        detail?.regime === 'gst'
          ? await nextFiscalNumber(tx, orgId, 'credit_note', 'CN', issuedOn)
          : await nextDocumentNumber(tx, orgId, 'credit_note', issuedOn);
      const note = await tx.financeCreditNote.create({
        data: {
          organizationId: orgId,
          creditNoteNumber: number,
          invoiceId: invoice.id,
          clientId: invoice.clientId,
          currency: invoice.currency,
          issueDate: issuedOn,
          subtotal: totals.subtotal,
          taxTotal: totals.taxTotal,
          total: totals.total,
          reason: input.reason,
          notes: input.notes ?? null,
          createdBy: auth.user.id,
          items: {
            create: mapped.map((entry) => ({
              organizationId: orgId,
              description: entry.line.description,
              quantity: String(entry.line.quantity),
              unitPrice: String(entry.line.unitPrice),
              taxRatePercent: String(entry.taxRate),
              netAmount: entry.computed.netAmount,
              taxAmount: entry.computed.taxAmount,
              totalAmount: entry.computed.totalAmount,
            })),
          },
        },
        include: { items: true },
      });
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: invoice.id,
        eventType: 'credit_note_created',
        actorUserId: auth.user.id,
        metadata: { creditNoteId: note.id, total: totals.total },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.credit_note.create',
        resourceType: 'finance_credit_note',
        resourceId: note.id,
        afterState: note,
      });
      return note;
    });
  }

  async issueCreditNote(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const note = await tx.financeCreditNote.findFirst({ where: { id, organizationId: orgId } });
      if (!note) throw new NotFoundError('Credit note not found');
      if (note.status !== 'draft' && note.status !== 'pending_approval') {
        throw new ConflictError(`Credit note is already ${note.status}`);
      }
      const invoice = await findInvoiceOrThrow(tx, orgId, note.invoiceId);
      if (['void', 'cancelled'].includes(invoice.status)) {
        throw new ConflictError(`Credit notes cannot be issued against ${invoice.status} invoices`);
      }
      const issued = await tx.financeCreditNote.findMany({
        where: { invoiceId: invoice.id, status: { in: ['issued', 'applied'] } },
      });
      const committed = issued.reduce((sum, row) => sum + toCents(row.total), 0n);
      if (committed + toCents(note.total) > toCents(invoice.total)) {
        throw new ValidationError('Credit notes cannot exceed the invoice total');
      }
      const outstanding = toCents(invoice.total) - toCents(invoice.amountPaid) - toCents(invoice.amountCredited);
      const applied = toCents(note.total) > outstanding ? outstanding : toCents(note.total);      const updated = await tx.financeCreditNote.update({
        where: { id },
        data: {
          status: 'issued',
          issuedAt: new Date(),
          approvedBy: auth.user.id,
          appliedAmount: formatCents(applied > 0n ? applied : 0n),
        },
      });
      await this.recalculateInvoice(tx, orgId, invoice.id, 'credit_note_issued', auth.user.id);
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.credit_note.issue',
        resourceType: 'finance_credit_note',
        resourceId: id,
        beforeState: note,
        afterState: updated,
      });
      return updated;
    });
  }

  async voidCreditNote(auth: AuthContext, meta: RequestMeta | undefined, id: string, reason: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const note = await tx.financeCreditNote.findFirst({ where: { id, organizationId: orgId } });
      if (!note) throw new NotFoundError('Credit note not found');
      if (note.status === 'void') throw new ConflictError('Credit note is already void');
      const updated = await tx.financeCreditNote.update({
        where: { id },
        data: { status: 'void', notes: reason, appliedAmount: '0' },
      });
      await this.recalculateInvoice(tx, orgId, note.invoiceId, 'credit_note_voided', auth.user.id);
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.credit_note.void',
        resourceType: 'finance_credit_note',
        resourceId: id,
        beforeState: note,
        afterState: updated,
      });
      return updated;
    });
  }

  async listCreditNotes(auth: AuthContext, invoiceId?: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) =>
      tx.financeCreditNote.findMany({
        where: { organizationId: orgId, ...(invoiceId ? { invoiceId } : {}) },
        orderBy: { createdAt: 'desc' },
        include: { items: true },
      }),
    );
  }

  private recalculateInvoice(...args: Parameters<typeof recalculateInvoice>) {
    return recalculateInvoice(...args);
  }
}
