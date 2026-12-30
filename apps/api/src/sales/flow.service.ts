import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  DEFAULT_REMINDER_OFFSETS,
  JOB_QUEUE,
  buildInvoiceDocument,
  fixed2,
  queueReminder,
  workspaceName,
  type DatabaseClient,
  type PrintableDocument,
  type Prisma,
  type TenantTransaction,
} from '@scaleos/database';
import {
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  ValidationError,
} from '@scaleos/shared';
import { LIMITS } from '@scaleos/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { emitOutboxEvent } from '../crm/crm-shared';
import { DB_CLIENT } from '../database/database.service';
import { FeatureService } from '../features/feature.service';
import { BillingService, type InvoiceLineRequest } from '../finance/billing.service';
import { formatCents, toCents } from '../finance/finance-logic';
import { ensureFinanceSettings, findInvoiceOrThrow } from '../finance/finance-shared';
import { dateKey, isValidGstin, rangesOverlap, roundDiv } from '../finance/tax-logic';
import { lockKey, settleDeposit, workspaceToday } from '../finance/tax-store';
import {
  ensureProjectStatuses,
  ensureTaskStatuses,
  nextProjectCode,
} from '../projects/projects-shared';
import { LinksService, revokeLinks, type SendInput } from './links.service';
import { signaturesFor } from './proposals.service';
import {
  amount,
  audit,
  dateOnly,
  id,
  inTenant,
  optText,
  pageOf,
  paging,
  percent,
  requirePermission,
  salesNumber,
  text,
  toDate,
  type ListQuery,
} from './sales-shared';

export const depositPaymentSchema = z.object({
  method: z.enum(['bank_transfer', 'upi', 'cash', 'card', 'other']),
  referenceNumber: optText(160),
  receivedOn: dateOnly.optional(),
});

export const kickoffSchema = z.object({
  name: text(200).optional(),
  memberUserIds: z.array(id).max(50).default([]),
  tasks: z
    .array(z.object({ title: text(240), assigneeUserId: id.nullable().optional() }))
    .max(100)
    .optional(),
});

export const changeOrderSchema = z.object({
  projectId: id,
  title: text(240),
  description: text(10000),
  amount,
  timelineDays: z.number().int().min(0).max(3650).default(0),
});
export const changeOrderUpdateSchema = z.object({
  title: text(240).optional(),
  description: text(10000).optional(),
  amount: amount.optional(),
  timelineDays: z.number().int().min(0).max(3650).optional(),
});

export const projectInvoiceSchema = z.object({
  includeProposal: z.boolean().default(true),
  includeChangeOrders: z.boolean().default(true),
  hourlyRate: amount.optional(),
  includeUnapprovedTime: z.boolean().default(false),
  taxRegime: z.enum(['gst', 'non_gst']).optional(),
  taxRuleKey: z.string().trim().max(40).optional(),
  dueDate: dateOnly.optional(),
});

const gstinField = z.preprocess(
  (v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v),
  z.string().refine(isValidGstin, 'Enter a valid 15-character GSTIN').nullable().optional(),
);
const ruleKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.-]{1,40}$/, 'Use letters, digits, dots or dashes');

export const taxSettingsSchema = z.object({
  gstEnabled: z.boolean().optional(),
  gstin: gstinField,
  legalName: optText(200),
  invoicePrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,4}$/, 'Use up to 4 letters or digits')
    .optional(),
  supplierAddress: optText(500),
  lutNumber: optText(40),
  lutValidFrom: dateOnly.nullable().optional(),
  lutValidUntil: dateOnly.nullable().optional(),
  defaultGstRuleKey: ruleKey.nullable().optional(),
});
export const reminderSettingsSchema = z.object({
  remindersEnabled: z.boolean().optional(),
  reminderOffsets: z.array(z.number().int().min(-30).max(90)).min(1).max(8).optional(),
  paymentInstructions: optText(1000),
});
export const taxRuleSchema = z.object({
  kind: z.enum(['gst', 'tds']),
  ruleKey,
  label: text(120),
  sectionCode: optText(40),
  sacCode: z.preprocess(
    (v) => (v === '' ? null : v),
    z
      .string()
      .regex(/^\d{4,8}$/, 'SAC is 4 to 8 digits')
      .nullable()
      .optional(),
  ),
  ratePercent: percent,
  effectiveFrom: dateOnly,
  effectiveTo: dateOnly.nullable().optional(),
});
export const closeRuleSchema = z.object({ effectiveTo: dateOnly });

type ChangeOrderRow = Prisma.ChangeOrderGetPayload<object>;
const OPEN = ['issued', 'partially_paid', 'overdue'];

async function changeOrderDocument(
  tx: TenantTransaction,
  c: ChangeOrderRow,
): Promise<PrintableDocument> {
  const project = await tx.project.findUniqueOrThrow({
    where: { id: c.projectId },
    select: { name: true },
  });
  const client = await tx.client.findUniqueOrThrow({
    where: { id: c.clientId },
    select: { name: true },
  });
  return {
    kind: 'change_order',
    heading: 'Change request',
    number: c.number,
    version: 1,
    title: c.title,
    date: dateKey(c.createdAt),
    from: await workspaceName(tx, c.organizationId),
    to: client.name,
    currency: c.currency,
    facts: [
      ['Project', project.name],
      ['Extra time', `${c.timelineDays} days`],
    ],
    sections: [{ heading: 'What changes', body: c.description }],
    lines: [],
    totals: [['Total (before tax)', fixed2(c.amount)]],
  };
}

export function voucherDocument(v: Prisma.ReceiptVoucherGetPayload<object>): PrintableDocument {
  const s = v.taxSnapshot as Record<string, string | null>;
  const gst = s.regime === 'gst';
  const facts: Array<[string, string]> = [];
  const fact = (label: string, value: string | null | undefined) => {
    if (value) facts.push([label, value]);
  };
  fact('Supplier GSTIN', s.supplierGstin);
  fact('Client GSTIN', s.clientGstin);
  fact('Place of supply', s.placeOfSupply);
  fact('SAC', s.sacCode);
  fact('Payment method', s.method?.replace('_', ' '));
  const totals: Array<[string, string]> = [];
  if (gst) {
    totals.push(['Taxable value', fixed2(v.taxableAmount)]);
    if (s.supplyType === 'intra_state')
      totals.push(['CGST', s.cgst ?? '0.00'], ['SGST', s.sgst ?? '0.00']);
    else totals.push(['IGST', s.igst ?? '0.00']);
    fact('GST rate', `${s.ratePercent}%`);
  }
  totals.push(['Total', fixed2(v.amount)]);
  return {
    kind: 'receipt_voucher',
    heading: 'Receipt voucher',
    number: v.number,
    version: 1,
    title: s.description ?? 'Advance received',
    date: dateKey(v.receivedOn),
    from: s.supplierName ?? '',
    to: s.clientName ?? '',
    currency: v.currency,
    facts,
    sections: s.supplierAddress ? [{ heading: 'Supplier address', body: s.supplierAddress }] : [],
    lines: [],
    totals,
  };
}

@Injectable()
export class FlowService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly auditLog: AuditService,
    private readonly features: FeatureService,
    private readonly billing: BillingService,
    private readonly links: LinksService,
  ) {}

  private log(
    tx: TenantTransaction,
    auth: AuthContext,
    meta: RequestMeta,
    action: string,
    resourceId: string,
    metadata?: object,
  ) {
    return audit(this.auditLog, tx, auth, meta, {
      action,
      resourceType: action.split('.')[0] ?? 'flow',
      resourceId,
      metadata,
    });
  }

  // ------------------------------------------------------------------ deposit and kickoff

  recordDeposit(
    auth: AuthContext,
    meta: RequestMeta,
    depositId: string,
    input: z.infer<typeof depositPaymentSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const today = await workspaceToday(tx, orgId);
      const receivedOn = input.receivedOn ? toDate(input.receivedOn) : today;
      if (receivedOn > today) throw new ValidationError('The payment date cannot be in the future');
      const result = await settleDeposit(tx, orgId, depositId, {
        method: input.method,
        receivedOn,
        referenceNumber: input.referenceNumber,
        recordedBy: auth.user.id,
      });
      await this.log(tx, auth, meta, 'deposit.recorded', depositId, {
        voucher: result.voucher.number,
      });
      return result;
    });
  }

  voucher(auth: AuthContext, voucherId: string) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const v = await tx.receiptVoucher.findFirst({ where: { id: voucherId, organizationId } });
      if (!v) throw new NotFoundError('Receipt voucher not found');
      return voucherDocument(v);
    });
  }

  startProject(
    auth: AuthContext,
    meta: RequestMeta,
    proposalId: string,
    input: z.infer<typeof kickoffSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      await lockKey(tx, `proposal:${proposalId}`);
      const proposal = await tx.proposal.findFirst({
        where: { id: proposalId, organizationId, deletedAt: null },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!proposal) throw new NotFoundError('Proposal not found');
      if (proposal.status !== 'accepted')
        throw new ConflictError('The client has not signed this proposal yet.');
      const flow = await tx.proposalFlow.upsert({
        where: { organizationId_proposalId: { organizationId, proposalId } },
        create: { organizationId, proposalId },
        update: {},
      });
      if (flow.projectId) throw new ConflictError('A project already exists for this proposal.');
      const deposit = await tx.deposit.findFirst({ where: { organizationId, proposalId } });
      if (deposit?.status === 'pending')
        throw new PreconditionFailedError('The deposit has not been paid yet.');

      const tasks =
        input.tasks ?? proposal.items.map((i) => ({ title: i.name, assigneeUserId: auth.user.id }));
      const members = new Set([auth.user.id, ...input.memberUserIds]);
      for (const t of tasks) if (t.assigneeUserId) members.add(t.assigneeUserId);
      const valid = await tx.organizationMembership.count({
        where: { organizationId, userId: { in: [...members] }, status: 'active', deletedAt: null },
      });
      if (valid !== members.size)
        throw new ValidationError('Every team member must be active in this workspace');

      await lockKey(tx, `projects:${organizationId}`);
      const active = await tx.project.count({ where: { organizationId, archivedAt: null } });
      await this.features.assertWithinLimit(organizationId, LIMITS.activeProjects, active);
      await ensureProjectStatuses(tx, organizationId);
      await ensureTaskStatuses(tx, organizationId);
      const name = input.name ?? proposal.title.slice(0, 200);
      const net = proposal.items.reduce((sum, i) => sum + toCents(i.netAmount), 0n);
      const project = await tx.project.create({
        data: {
          organizationId,
          code: await nextProjectCode(tx, organizationId, name),
          name,
          clientId: proposal.clientId,
          status: 'active',
          managerUserId: auth.user.id,
          startDate: await workspaceToday(tx, organizationId),
          budgetAmount: formatCents(net),
          budgetCurrency: proposal.currency,
          scope: proposal.scope,
          deliverablesSummary: proposal.deliverables,
          createdBy: auth.user.id,
        },
      });
      await tx.projectMember.createMany({
        data: [...members].map((userId) => ({
          organizationId,
          projectId: project.id,
          userId,
          role: userId === auth.user.id ? 'manager' : 'member',
          addedBy: auth.user.id,
        })),
      });
      const created = [];
      for (const t of tasks) {
        const task = await tx.task.create({
          data: {
            organizationId,
            projectId: project.id,
            clientId: proposal.clientId,
            title: t.title,
            status: 'todo',
            createdBy: auth.user.id,
            ownerUserId: auth.user.id,
            assigneeUserId: t.assigneeUserId ?? null,
          },
        });
        if (t.assigneeUserId) {
          await tx.taskAssignee.create({
            data: {
              organizationId,
              taskId: task.id,
              userId: t.assigneeUserId,
              isOwner: true,
              assignedBy: auth.user.id,
            },
          });
        }
        created.push(task);
      }
      await tx.proposalFlow.update({ where: { id: flow.id }, data: { projectId: project.id } });
      if (deposit?.paymentId && !deposit.appliedInvoiceId) {
        await tx.financePayment.update({
          where: { id: deposit.paymentId },
          data: { projectId: project.id },
        });
      }
      await emitOutboxEvent(tx, {
        organizationId,
        eventType: 'project.created',
        aggregateType: 'project',
        aggregateId: project.id,
        payload: { projectId: project.id, code: project.code, proposalId },
      });
      await this.log(tx, auth, meta, 'project.created', project.id, {
        proposalId,
        tasks: created.length,
      });
      return { project, tasks: created };
    });
  }

  // ------------------------------------------------------------------ change orders

  private async changeOrder(
    tx: TenantTransaction,
    organizationId: string,
    coId: string,
    lock = false,
  ) {
    if (lock) await lockKey(tx, `change_order:${coId}`);
    const row = await tx.changeOrder.findFirst({ where: { id: coId, organizationId } });
    if (!row) throw new NotFoundError('Change request not found');
    return row;
  }

  listChangeOrders(auth: AuthContext, q: ListQuery) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const where = {
        organizationId,
        ...(q.projectId ? { projectId: q.projectId } : {}),
        ...(q.clientId ? { clientId: q.clientId } : {}),
        ...(q.status ? { status: q.status } : {}),
      };
      const rows = await tx.changeOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paging(q),
      });
      return pageOf(rows, await tx.changeOrder.count({ where }), q);
    });
  }

  getChangeOrder(auth: AuthContext, coId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => ({
      ...(await this.changeOrder(tx, orgId, coId)),
      signatures: await signaturesFor(tx, orgId, 'change_order', coId),
    }));
  }

  createChangeOrder(
    auth: AuthContext,
    meta: RequestMeta,
    input: z.infer<typeof changeOrderSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const project = await tx.project.findFirst({
        where: { id: input.projectId, organizationId, archivedAt: null },
      });
      if (!project) throw new NotFoundError('Project not found');
      if (!project.clientId)
        throw new PreconditionFailedError('Link this project to a client first.');
      const flow = await tx.proposalFlow.findFirst({
        where: { organizationId, projectId: project.id },
      });
      const row = await tx.changeOrder.create({
        data: {
          ...input,
          organizationId,
          clientId: project.clientId,
          contractId: flow?.contractId ?? null,
          currency: project.budgetCurrency,
          number: await salesNumber(tx, organizationId, 'change_order', 'CR'),
          createdBy: auth.user.id,
        },
      });
      await this.log(tx, auth, meta, 'change_order.created', row.id, { projectId: project.id });
      return row;
    });
  }

  updateChangeOrder(
    auth: AuthContext,
    meta: RequestMeta,
    coId: string,
    input: z.infer<typeof changeOrderUpdateSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const row = await this.changeOrder(tx, orgId, coId, true);
      if (row.status !== 'draft') throw new ConflictError('Only drafts can be edited.');
      await this.log(tx, auth, meta, 'change_order.updated', coId);
      return tx.changeOrder.update({ where: { id: coId }, data: input });
    });
  }

  sendChangeOrder(auth: AuthContext, meta: RequestMeta, coId: string, input: SendInput) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const row = await this.changeOrder(tx, orgId, coId, true);
      if (row.status !== 'draft' && row.status !== 'sent')
        throw new ConflictError(`This change request is ${row.status}.`);
      const document = await changeOrderDocument(tx, row);
      const link = await this.links.issue(
        tx,
        orgId,
        auth,
        meta,
        { scope: 'change_order', targetId: coId, clientId: row.clientId, document },
        input,
      );
      const changeOrder = await tx.changeOrder.update({
        where: { id: coId },
        data: { status: 'sent', sentAt: row.sentAt ?? new Date() },
      });
      await this.log(tx, auth, meta, 'change_order.sent', coId);
      return { link, changeOrder };
    });
  }

  cancelChangeOrder(auth: AuthContext, meta: RequestMeta, coId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const row = await this.changeOrder(tx, orgId, coId, true);
      if (row.status !== 'draft' && row.status !== 'sent')
        throw new ConflictError(`This change request is ${row.status}.`);
      await revokeLinks(tx, orgId, 'change_order', coId);
      await this.log(tx, auth, meta, 'change_order.cancelled', coId);
      return tx.changeOrder.update({ where: { id: coId }, data: { status: 'cancelled' } });
    });
  }

  // ------------------------------------------------------------------ invoicing

  private async billable(tx: TenantTransaction, organizationId: string, projectId: string) {
    const project = await tx.project.findFirst({ where: { id: projectId, organizationId } });
    if (!project) throw new NotFoundError('Project not found');
    const flow = await tx.proposalFlow.findFirst({ where: { organizationId, projectId } });
    const proposal = flow
      ? await tx.proposal.findUnique({
          where: { id: flow.proposalId },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        })
      : null;
    const deposit = flow
      ? await tx.deposit.findFirst({ where: { organizationId, proposalId: flow.proposalId } })
      : null;
    const changeOrders = await tx.changeOrder.findMany({
      where: { organizationId, projectId, status: 'approved', invoiceId: null, amount: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
    });
    const entries = await tx.timeEntry.findMany({
      where: {
        organizationId,
        projectId,
        billable: true,
        durationMinutes: { gt: 0 },
        status: { not: 'rejected' },
      },
      select: { id: true, durationMinutes: true, status: true },
    });
    const billed = new Set(
      (
        await tx.billedTimeEntry.findMany({
          where: { organizationId, timeEntryId: { in: entries.map((e) => e.id) } },
        })
      ).map((b) => b.timeEntryId),
    );
    return {
      project,
      flow,
      proposal,
      deposit,
      changeOrders,
      entries: entries.filter((e) => !billed.has(e.id)),
    };
  }

  billingSummary(auth: AuthContext, projectId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const b = await this.billable(tx, orgId, projectId);
      const minutes = (approved: boolean) =>
        b.entries
          .filter((e) => (e.status === 'approved') === approved)
          .reduce((s, e) => s + e.durationMinutes, 0);
      return {
        currency: b.project.budgetCurrency,
        proposal: b.proposal
          ? {
              id: b.proposal.id,
              number: b.proposal.number,
              total: fixed2(b.proposal.total),
              invoiced: Boolean(b.flow?.finalInvoiceId),
            }
          : null,
        deposit: b.deposit,
        changeOrders: b.changeOrders,
        approvedMinutes: minutes(true),
        unapprovedMinutes: minutes(false),
      };
    });
  }

  createProjectInvoice(
    auth: AuthContext,
    meta: RequestMeta,
    projectId: string,
    input: z.infer<typeof projectInvoiceSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      await lockKey(tx, `billing:${projectId}`);
      const b = await this.billable(tx, organizationId, projectId);
      if (!b.project.clientId)
        throw new PreconditionFailedError('Link this project to a client first.');
      const lines: InvoiceLineRequest[] = [];
      const tax = { taxRuleKey: input.taxRuleKey ?? null };
      const withProposal = Boolean(
        input.includeProposal && b.flow && b.proposal && !b.flow.finalInvoiceId,
      );
      if (withProposal && b.proposal) {
        for (const i of b.proposal.items) {
          lines.push({
            ...tax,
            serviceId: i.serviceId,
            description: i.name,
            quantity: i.quantity.toString(),
            unitPrice: fixed2(i.unitPrice),
            discountPercent: i.discountPercent.toString(),
            taxRatePercent: input.taxRegime === 'non_gst' ? '0' : i.taxRate.toString(),
            taxInclusive: false,
          });
        }
      }
      const orders = input.includeChangeOrders ? b.changeOrders : [];
      for (const o of orders) {
        lines.push({
          ...tax,
          description: `${o.number}: ${o.title}`,
          quantity: '1',
          unitPrice: fixed2(o.amount),
          taxInclusive: false,
        });
      }
      const entries = input.hourlyRate
        ? b.entries.filter((e) => input.includeUnapprovedTime || e.status === 'approved')
        : [];
      const minutes = entries.reduce((s, e) => s + e.durationMinutes, 0);
      if (input.hourlyRate && minutes > 0) {
        const rate = toCents(input.hourlyRate);
        if (rate <= 0n) throw new ValidationError('The hourly rate must be more than zero');
        // Priced from exact minutes, so rounding hours never changes the amount.
        lines.push({
          ...tax,
          description: `Time: ${Math.floor(minutes / 60)}h ${minutes % 60}m at ${formatCents(rate)}/hour`,
          quantity: '1',
          unitPrice: formatCents(roundDiv(rate * BigInt(minutes), 60n)),
          taxInclusive: false,
        });
      }
      if (lines.length === 0)
        throw new PreconditionFailedError('There is nothing left to invoice on this project.');
      const invoice = await this.billing.createInvoiceTx(
        tx,
        organizationId,
        auth,
        meta,
        {
          clientId: b.project.clientId,
          projectId,
          proposalId: b.flow?.proposalId ?? null,
          contractId: b.flow?.contractId ?? null,
          currency: b.project.budgetCurrency,
          dueDate: input.dueDate,
          taxRegime: input.taxRegime,
          lines,
        },
        { sourceType: 'project', sourceId: projectId },
      );
      if (withProposal && b.flow) {
        await tx.proposalFlow.update({
          where: { id: b.flow.id },
          data: { finalInvoiceId: invoice.id },
        });
      }
      await tx.changeOrder.updateMany({
        where: { id: { in: orders.map((o) => o.id) } },
        data: { invoiceId: invoice.id },
      });
      await tx.billedTimeEntry.createMany({
        data: entries.map((e) => ({ organizationId, timeEntryId: e.id, invoiceId: invoice.id })),
      });
      return invoice;
    });
  }

  invoiceDocument(auth: AuthContext, invoiceId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      await findInvoiceOrThrow(tx, orgId, invoiceId);
      return buildInvoiceDocument(tx, orgId, invoiceId);
    });
  }

  sendInvoice(auth: AuthContext, meta: RequestMeta, invoiceId: string, input: SendInput) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const invoice = await findInvoiceOrThrow(tx, orgId, invoiceId);
      if (!invoice.clientId || ![...OPEN, 'paid'].includes(invoice.status)) {
        throw new ConflictError('Issue the invoice before sending it.');
      }
      const document = await buildInvoiceDocument(tx, orgId, invoiceId);
      const link = await this.links.issue(
        tx,
        orgId,
        auth,
        meta,
        { scope: 'invoice', targetId: invoiceId, clientId: invoice.clientId, document },
        input,
      );
      return { link };
    });
  }

  remind(auth: AuthContext, meta: RequestMeta, invoiceId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const invoice = await findInvoiceOrThrow(tx, orgId, invoiceId);
      if (!OPEN.includes(invoice.status))
        throw new ConflictError('Only unpaid invoices can have reminders.');
      const key = `manual:${dateKey(await workspaceToday(tx, orgId))}`;
      if (!(await queueReminder(tx, orgId, invoiceId, key, 'manual'))) {
        throw new ConflictError('A reminder was already sent for this invoice today.');
      }
      await this.log(tx, auth, meta, 'invoice.reminder_queued', invoiceId);
      return { queued: true };
    });
  }

  listReminders(auth: AuthContext, invoiceId?: string) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const rows = await tx.invoiceReminder.findMany({
        where: { organizationId, ...(invoiceId ? { invoiceId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const invoices = await tx.financeInvoice.findMany({
        where: { organizationId, id: { in: rows.map((r) => r.invoiceId) } },
        select: { id: true, invoiceNumber: true },
      });
      return {
        items: rows.map((r) => ({
          ...r,
          invoiceNumber: invoices.find((i) => i.id === r.invoiceId)?.invoiceNumber ?? '',
        })),
      };
    });
  }

  // ------------------------------------------------------------------ settings

  private async settings(tx: TenantTransaction, organizationId: string) {
    const f = await ensureFinanceSettings(tx, organizationId);
    const p = await tx.taxProfile.findFirst({ where: { organizationId } });
    return {
      gstEnabled: f.gstEnabled,
      gstin: f.gstin,
      legalName: f.legalName,
      invoicePrefix: f.invoicePrefix,
      baseCurrency: f.baseCurrency,
      supplierAddress: p?.supplierAddress ?? null,
      lutNumber: p?.lutNumber ?? null,
      lutValidFrom: p?.lutValidFrom ? dateKey(p.lutValidFrom) : null,
      lutValidUntil: p?.lutValidUntil ? dateKey(p.lutValidUntil) : null,
      defaultGstRuleKey: p?.defaultGstRuleKey ?? null,
      remindersEnabled: p?.remindersEnabled ?? false,
      reminderOffsets: p?.reminderOffsets ?? DEFAULT_REMINDER_OFFSETS,
      paymentInstructions: p?.paymentInstructions ?? null,
    };
  }

  getSettings(auth: AuthContext) {
    return inTenant(this.db, auth, (tx, orgId) => this.settings(tx, orgId));
  }

  private saveProfile(
    tx: TenantTransaction,
    organizationId: string,
    data: Omit<Prisma.TaxProfileUncheckedCreateInput, 'organizationId' | 'reminderOffsets'> & {
      reminderOffsets?: number[];
    },
  ) {
    return tx.taxProfile.upsert({
      where: { organizationId },
      create: { organizationId, reminderOffsets: DEFAULT_REMINDER_OFFSETS, ...data },
      update: data,
    });
  }

  updateTaxSettings(
    auth: AuthContext,
    meta: RequestMeta,
    input: z.infer<typeof taxSettingsSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const before = await this.settings(tx, orgId);
      const { gstEnabled, gstin, legalName, invoicePrefix, lutValidFrom, lutValidUntil, ...rest } =
        input;
      const nextGstin = gstin === undefined ? before.gstin : gstin;
      if ((gstEnabled ?? before.gstEnabled) && !isValidGstin(nextGstin ?? '')) {
        throw new ValidationError('Add a valid GSTIN to turn on GST', [
          { path: 'gstin', message: 'Required for GST' },
        ]);
      }
      const from = lutValidFrom === undefined ? before.lutValidFrom : lutValidFrom;
      const until = lutValidUntil === undefined ? before.lutValidUntil : lutValidUntil;
      if (from && until && until < from)
        throw new ValidationError('The LUT end date must be after its start date');
      if (
        rest.defaultGstRuleKey &&
        !(await tx.taxRule.findFirst({
          where: { organizationId: orgId, kind: 'gst', ruleKey: rest.defaultGstRuleKey },
        }))
      ) {
        throw new ValidationError('That GST rule does not exist');
      }
      await tx.financeSetting.update({
        where: { id: orgId },
        data: { gstEnabled, gstin, legalName, invoicePrefix },
      });
      await this.saveProfile(tx, orgId, {
        ...rest,
        stateCode: nextGstin?.slice(0, 2) ?? null,
        lutValidFrom: from ? toDate(from) : null,
        lutValidUntil: until ? toDate(until) : null,
      });
      const after = await this.settings(tx, orgId);
      await audit(this.auditLog, tx, auth, meta, {
        action: 'tax.settings_updated',
        resourceType: 'tax_profile',
        resourceId: orgId,
        beforeState: before,
        afterState: after,
      });
      return after;
    });
  }

  updateReminderSettings(
    auth: AuthContext,
    meta: RequestMeta,
    input: z.infer<typeof reminderSettingsSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const reminderOffsets = input.reminderOffsets
        ? [...new Set(input.reminderOffsets)].sort((a, b) => a - b)
        : undefined;
      await this.saveProfile(tx, orgId, {
        ...input,
        ...(reminderOffsets ? { reminderOffsets } : {}),
      });
      await this.log(tx, auth, meta, 'reminders.settings_updated', orgId, {
        remindersEnabled: input.remindersEnabled,
        reminderOffsets,
      });
      return this.settings(tx, orgId);
    });
  }

  listRules(auth: AuthContext) {
    return inTenant(this.db, auth, async (tx, organizationId) => ({
      items: await tx.taxRule.findMany({
        where: { organizationId },
        orderBy: [{ kind: 'asc' }, { ruleKey: 'asc' }, { effectiveFrom: 'desc' }],
      }),
    }));
  }

  /** Rules are never edited. A new rate for the same key closes the open-ended one before it. */
  createRule(auth: AuthContext, meta: RequestMeta, input: z.infer<typeof taxRuleSchema>) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      if (input.kind === 'tds' && !input.sectionCode) {
        throw new ValidationError('Enter the TDS section or payment code', [
          { path: 'sectionCode', message: 'Required' },
        ]);
      }
      await lockKey(tx, `tax-rules:${organizationId}`);
      const range = {
        effectiveFrom: toDate(input.effectiveFrom),
        effectiveTo: input.effectiveTo ? toDate(input.effectiveTo) : null,
      };
      if (range.effectiveTo && range.effectiveTo < range.effectiveFrom)
        throw new ValidationError('The end date must be after the start date');
      const others = await tx.taxRule.findMany({
        where: { organizationId, kind: input.kind, ruleKey: input.ruleKey },
      });
      for (const other of others) {
        if (!rangesOverlap(range, other)) continue;
        if (other.effectiveTo === null && other.effectiveFrom < range.effectiveFrom) {
          await tx.taxRule.update({
            where: { id: other.id },
            data: { effectiveTo: new Date(range.effectiveFrom.getTime() - 86_400_000) },
          });
        } else {
          throw new ConflictError('These dates overlap another version of this rule.');
        }
      }
      const rule = await tx.taxRule.create({
        data: { ...input, ...range, organizationId, createdBy: auth.user.id },
      });
      await audit(this.auditLog, tx, auth, meta, {
        action: 'tax.rule_created',
        resourceType: 'tax_rule',
        resourceId: rule.id,
        afterState: rule,
      });
      return rule;
    });
  }

  closeRule(auth: AuthContext, meta: RequestMeta, ruleId: string, effectiveTo: string) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      await lockKey(tx, `tax-rules:${organizationId}`);
      const rule = await tx.taxRule.findFirst({ where: { id: ruleId, organizationId } });
      if (!rule) throw new NotFoundError('Tax rule not found');
      const end = toDate(effectiveTo);
      if (end < rule.effectiveFrom || (rule.effectiveTo && end > rule.effectiveTo)) {
        throw new ValidationError('Choose an end date inside the current period');
      }
      await this.log(tx, auth, meta, 'tax.rule_closed', ruleId, { effectiveTo });
      return tx.taxRule.update({ where: { id: ruleId }, data: { effectiveTo: end } });
    });
  }

  listJobs(auth: AuthContext) {
    requirePermission(auth, 'finance.settings.read');
    return inTenant(this.db, auth, async (tx, organizationId) => ({
      items: await tx.backgroundJob.findMany({
        where: { organizationId, queueName: JOB_QUEUE },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          jobName: true,
          status: true,
          attempts: true,
          lastError: true,
          createdAt: true,
          finishedAt: true,
        },
      }),
    }));
  }

  retryJob(auth: AuthContext, meta: RequestMeta, jobId: string) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const job = await tx.backgroundJob.findFirst({
        where: { id: jobId, organizationId, queueName: JOB_QUEUE },
      });
      if (!job) throw new NotFoundError('Job not found');
      const moved = await tx.backgroundJob.updateMany({
        where: { id: jobId, status: 'dead_letter' },
        data: { status: 'queued', attempts: 0, scheduledAt: new Date(), finishedAt: null },
      });
      if (moved.count === 0) throw new ConflictError('Only failed jobs can be retried.');
      const reminderId = (job.payload as { reminderId?: string } | null)?.reminderId;
      if (reminderId)
        await tx.invoiceReminder.updateMany({
          where: { id: reminderId, organizationId, status: 'failed' },
          data: { status: 'queued' },
        });
      await this.log(tx, auth, meta, 'job.retried', jobId);
      return { queued: true };
    });
  }
}
