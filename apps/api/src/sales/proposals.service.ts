import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  asJson,
  fixed2,
  workspaceName,
  type DatabaseClient,
  type PrintableDocument,
  type Prisma,
  type TenantTransaction,
} from '@scaleos/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  computeInvoiceTotals,
  computeLineTotals,
  formatCents,
  toCents,
} from '../finance/finance-logic';
import { dateKey, percentOf } from '../finance/tax-logic';
import { lockKey } from '../finance/tax-store';
import { ClientsService } from './clients.service';
import { LinksService, revokeLinks, type SendInput } from './links.service';
import {
  activeClient,
  amount,
  audit,
  currency,
  dateOnly,
  id,
  inTenant,
  optEmail,
  optText,
  pageOf,
  paging,
  percent,
  quantity,
  requirePermission,
  salesNumber,
  text,
  toDate,
  workspaceCurrency,
  type ListQuery,
} from './sales-shared';

const itemSchema = z.object({
  serviceId: id.nullable().optional(),
  name: text(240),
  description: optText(2000),
  quantity,
  unitPrice: amount,
  discountPercent: percent.optional(),
  taxRate: percent.optional(),
});

const proposalFields = {
  title: text(200),
  currency: currency.optional(),
  expiryDate: dateOnly.nullable().optional(),
  scope: optText(20000),
  deliverables: optText(20000),
  exclusions: optText(10000),
  timeline: optText(5000),
  terms: optText(20000),
  contractBody: optText(50000),
  depositPercent: percent.optional(),
  items: z.array(itemSchema).min(1).max(100),
};
export const proposalSchema = z
  .object({ ...proposalFields, clientId: id.optional(), leadId: id.optional() })
  .refine((v) => Boolean(v.clientId) !== Boolean(v.leadId), 'Choose a client or a lead');
export const proposalUpdateSchema = z.object(proposalFields).partial();

export const contractSchema = z.object({
  clientId: id,
  proposalId: id.nullable().optional(),
  title: text(240),
  body: text(50000),
  value: amount.optional(),
  currency: currency.optional(),
  startDate: dateOnly.nullable().optional(),
  endDate: dateOnly.nullable().optional(),
  signatoryName: optText(160),
  signatoryEmail: optEmail,
});
export const contractUpdateSchema = contractSchema
  .omit({ clientId: true, proposalId: true })
  .partial();

const PROPOSAL_STATUSES = [
  'draft',
  'sent',
  'viewed',
  'accepted',
  'rejected',
  'expired',
  'withdrawn',
] as const;
const CONTRACT_STATUSES = [
  'draft',
  'sent',
  'active',
  'expired',
  'terminated',
  'cancelled',
] as const;
const include = {
  items: { orderBy: { sortOrder: 'asc' as const } },
  client: { select: { id: true, name: true, email: true } },
};
type FullProposal = Prisma.ProposalGetPayload<{ include: typeof include }>;
type FullContract = Prisma.ContractGetPayload<{
  include: { client: { select: { id: true; name: true } } };
}>;

const sections = (pairs: Array<[string, string | null | undefined]>) =>
  pairs
    .filter((p): p is [string, string] => Boolean(p[1]))
    .map(([heading, body]) => ({ heading, body }));

export function depositFor(total: { toString(): string }, pct: { toString(): string }): bigint {
  return percentOf(toCents(total), pct);
}

export async function proposalDocument(
  tx: TenantTransaction,
  p: FullProposal,
  flow: { depositPercent: { toString(): string }; contractBody: string | null } | null,
  version = p.currentVersion,
): Promise<PrintableDocument> {
  const totals: Array<[string, string]> = [['Subtotal', fixed2(p.subtotal)]];
  if (toCents(p.discountTotal) > 0n) totals.push(['Discount', fixed2(p.discountTotal)]);
  if (toCents(p.taxTotal) > 0n) totals.push(['Tax', fixed2(p.taxTotal)]);
  totals.push(['Total', fixed2(p.total)]);
  const deposit = flow ? depositFor(p.total, flow.depositPercent) : 0n;
  if (deposit > 0n)
    totals.push([`Deposit (${flow?.depositPercent.toString()}%)`, formatCents(deposit)]);
  return {
    kind: 'proposal',
    heading: 'Proposal',
    number: p.number,
    version,
    title: p.title,
    date: dateKey(p.issueDate),
    from: await workspaceName(tx, p.organizationId),
    to: p.client.name,
    currency: p.currency,
    facts: [
      ['Version', String(version)],
      ...(p.expiryDate ? [['Valid until', dateKey(p.expiryDate)] as [string, string]] : []),
    ],
    sections: sections([
      ['Scope', p.scope],
      ['Deliverables', p.deliverables],
      ['Not included', p.exclusions],
      ['Timeline', p.timeline],
      ['Terms', p.terms],
      ['Agreement', flow?.contractBody],
    ]),
    lines: p.items.map((i) => ({
      description: i.description ? `${i.name}: ${i.description}` : i.name,
      quantity: i.quantity.toString(),
      unitPrice: fixed2(i.unitPrice),
      tax: `${i.taxRate.toString()}%`,
      total: fixed2(i.totalAmount),
    })),
    totals,
  };
}

export async function contractDocument(
  tx: TenantTransaction,
  c: FullContract,
  version = c.currentVersion,
): Promise<PrintableDocument> {
  const facts: Array<[string, string]> = [['Version', String(version)]];
  if (c.startDate) facts.push(['Starts', dateKey(c.startDate)]);
  if (c.endDate) facts.push(['Ends', dateKey(c.endDate)]);
  return {
    kind: 'contract',
    heading: 'Agreement',
    number: c.number,
    version,
    title: c.title,
    date: dateKey(c.createdAt),
    from: await workspaceName(tx, c.organizationId),
    to: c.client.name,
    currency: c.currency,
    facts,
    sections: sections([
      ['Agreement', c.body],
      ['Terms', c.terms],
    ]),
    lines: [],
    totals: toCents(c.value) > 0n ? [['Total', fixed2(c.value)]] : [],
  };
}

export function signaturesFor(
  tx: TenantTransaction,
  organizationId: string,
  scope: string,
  targetId: string,
) {
  return tx.signatureRecord.findMany({
    where: { organizationId, scope, targetId },
    orderBy: { signedAt: 'desc' },
    select: {
      id: true,
      documentVersion: true,
      signerName: true,
      signerEmail: true,
      signedAt: true,
      ipAddress: true,
      documentHash: true,
      method: true,
    },
  });
}

@Injectable()
export class ProposalsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly auditLog: AuditService,
    private readonly clients: ClientsService,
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
      resourceType: action.split('.')[0] ?? 'proposal',
      resourceId,
      metadata,
    });
  }

  private async load(
    tx: TenantTransaction,
    organizationId: string,
    proposalId: string,
    lock = false,
  ) {
    if (lock) await lockKey(tx, `proposal:${proposalId}`);
    const proposal = await tx.proposal.findFirst({
      where: { id: proposalId, organizationId, deletedAt: null },
      include,
    });
    if (!proposal) throw new NotFoundError('Proposal not found');
    const flow = await tx.proposalFlow.findFirst({ where: { organizationId, proposalId } });
    return { proposal, flow };
  }

  private async priceItems(
    tx: TenantTransaction,
    organizationId: string,
    items: z.infer<typeof itemSchema>[],
  ) {
    const serviceIds = [
      ...new Set(items.map((i) => i.serviceId).filter((s): s is string => Boolean(s))),
    ];
    if (serviceIds.length > 0) {
      const found = await tx.service.count({
        where: { organizationId, id: { in: serviceIds }, deletedAt: null },
      });
      if (found !== serviceIds.length) throw new NotFoundError('Service not found');
    }
    const lines = items.map((i) => ({
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      discountPercent: i.discountPercent ?? '0',
      taxRatePercent: i.taxRate ?? '0',
    }));
    const totals = computeInvoiceTotals(lines);
    if (toCents(totals.total) <= 0n)
      throw new ValidationError('The proposal total must be more than zero');
    if (toCents(totals.total) > 10n ** 15n)
      throw new ValidationError('The proposal total is too large');
    return {
      totals,
      rows: items.map((i, index) => {
        const t = computeLineTotals(lines[index] ?? { quantity: '1', unitPrice: '0' });
        return {
          organizationId,
          sortOrder: index,
          kind: i.serviceId ? ('service' as const) : ('custom' as const),
          serviceId: i.serviceId ?? null,
          name: i.name,
          description: i.description ?? null,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          discountPercent: i.discountPercent ?? '0',
          taxRate: i.taxRate ?? '0',
          netAmount: t.netAmount,
          taxAmount: t.taxAmount,
          totalAmount: t.totalAmount,
        };
      }),
    };
  }

  private async detail(tx: TenantTransaction, orgId: string, proposalId: string) {
    const { proposal, flow } = await this.load(tx, orgId, proposalId);
    const deposit = await tx.deposit.findFirst({ where: { organizationId: orgId, proposalId } });
    const voucher = deposit
      ? await tx.receiptVoucher.findFirst({
          where: { organizationId: orgId, depositId: deposit.id },
        })
      : null;
    const versions = await tx.proposalVersion.findMany({
      where: { organizationId: orgId, proposalId },
      orderBy: { version: 'desc' },
      select: { version: true, createdAt: true, changeSummary: true },
    });
    return {
      ...proposal,
      depositPercent: flow?.depositPercent.toString() ?? '0',
      contractBody: flow?.contractBody ?? null,
      leadId: flow?.leadId ?? null,
      contractId: flow?.contractId ?? null,
      projectId: flow?.projectId ?? null,
      finalInvoiceId: flow?.finalInvoiceId ?? null,
      deposit: deposit ? { ...deposit, voucher } : null,
      versions,
      signatures: await signaturesFor(tx, orgId, 'proposal', proposalId),
    };
  }

  list(auth: AuthContext, q: ListQuery) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const status = PROPOSAL_STATUSES.find((s) => s === q.status);
      const where: Prisma.ProposalWhereInput = {
        organizationId,
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(q.clientId ? { clientId: q.clientId } : {}),
        ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
      };
      const rows = await tx.proposal.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { client: { select: { id: true, name: true } } },
        ...paging(q),
      });
      return pageOf(rows, await tx.proposal.count({ where }), q);
    });
  }

  get(auth: AuthContext, proposalId: string) {
    return inTenant(this.db, auth, (tx, orgId) => this.detail(tx, orgId, proposalId));
  }

  create(auth: AuthContext, meta: RequestMeta, input: z.infer<typeof proposalSchema>) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const { items, clientId, leadId, depositPercent, contractBody, expiryDate, ...fields } =
        input;
      let client;
      if (leadId) {
        requirePermission(auth, 'crm.leads.read');
        requirePermission(auth, 'crm.companies.create');
        client = await this.clients.fromLeadTx(tx, organizationId, auth, meta, leadId);
      } else {
        client = await activeClient(tx, organizationId, clientId ?? '');
      }
      const priced = await this.priceItems(tx, organizationId, items);
      const proposal = await tx.proposal.create({
        data: {
          ...fields,
          organizationId,
          clientId: client.id,
          number: await salesNumber(tx, organizationId, 'proposal', 'PROP'),
          currency: fields.currency ?? (await workspaceCurrency(tx, organizationId)),
          expiryDate: expiryDate ? toDate(expiryDate) : null,
          ...priced.totals,
          createdBy: auth.user.id,
          items: { create: priced.rows },
        },
      });
      await tx.proposalFlow.create({
        data: {
          organizationId,
          proposalId: proposal.id,
          leadId: leadId ?? client.sourceLeadId,
          depositPercent: depositPercent ?? '0',
          contractBody: contractBody ?? null,
        },
      });
      await this.log(tx, auth, meta, 'proposal.created', proposal.id, { number: proposal.number });
      return this.detail(tx, organizationId, proposal.id);
    });
  }

  update(
    auth: AuthContext,
    meta: RequestMeta,
    proposalId: string,
    input: z.infer<typeof proposalUpdateSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const { proposal } = await this.load(tx, organizationId, proposalId, true);
      if (proposal.status !== 'draft')
        throw new ConflictError('Only drafts can be edited. Create a new version first.');
      const { items, depositPercent, contractBody, expiryDate, ...fields } = input;
      const priced = items ? await this.priceItems(tx, organizationId, items) : null;
      if (priced) {
        await tx.proposalItem.deleteMany({ where: { organizationId, proposalId } });
        await tx.proposalItem.createMany({ data: priced.rows.map((r) => ({ ...r, proposalId })) });
      }
      await tx.proposal.update({
        where: { id: proposalId },
        data: {
          ...fields,
          ...(expiryDate === undefined
            ? {}
            : { expiryDate: expiryDate ? toDate(expiryDate) : null }),
          ...(priced?.totals ?? {}),
        },
      });
      await tx.proposalFlow.upsert({
        where: { organizationId_proposalId: { organizationId, proposalId } },
        create: {
          organizationId,
          proposalId,
          depositPercent: depositPercent ?? '0',
          contractBody: contractBody ?? null,
        },
        update: { depositPercent, contractBody },
      });
      await this.log(tx, auth, meta, 'proposal.updated', proposalId);
      return this.detail(tx, organizationId, proposalId);
    });
  }

  send(auth: AuthContext, meta: RequestMeta, proposalId: string, input: SendInput) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const { proposal, flow } = await this.load(tx, organizationId, proposalId, true);
      if (!['draft', 'sent', 'viewed'].includes(proposal.status)) {
        throw new ConflictError(`A ${proposal.status} proposal cannot be sent.`);
      }
      if (proposal.expiryDate && dateKey(proposal.expiryDate) < dateKey(new Date())) {
        throw new ConflictError('The validity date has passed. Change it before sending.');
      }
      let version = proposal.currentVersion;
      const document = await proposalDocument(
        tx,
        proposal,
        flow,
        proposal.status === 'draft' ? version + 1 : version,
      );
      if (proposal.status === 'draft') {
        version += 1;
        await tx.proposalVersion.create({
          data: {
            organizationId,
            proposalId,
            version,
            snapshot: asJson(document),
            createdBy: auth.user.id,
          },
        });
        await tx.proposal.update({
          where: { id: proposalId },
          data: { status: 'sent', sentAt: new Date(), currentVersion: version },
        });
      }
      const link = await this.links.issue(
        tx,
        organizationId,
        auth,
        meta,
        { scope: 'proposal', targetId: proposalId, clientId: proposal.clientId, document },
        input,
      );
      await this.log(tx, auth, meta, 'proposal.sent', proposalId, { version });
      return { link, proposal: await this.detail(tx, organizationId, proposalId) };
    });
  }

  /** Reopens a sent proposal as a draft. Earlier versions stay stored; old links stop working. */
  revise(auth: AuthContext, meta: RequestMeta, proposalId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const { proposal } = await this.load(tx, orgId, proposalId, true);
      if (!['sent', 'viewed', 'rejected', 'expired', 'withdrawn'].includes(proposal.status)) {
        throw new ConflictError(`A ${proposal.status} proposal cannot be revised.`);
      }
      await revokeLinks(tx, orgId, 'proposal', proposalId);
      await tx.proposal.update({
        where: { id: proposalId },
        data: {
          status: 'draft',
          rejectedAt: null,
          rejectedReason: null,
          withdrawnAt: null,
          issueDate: new Date(),
        },
      });
      await this.log(tx, auth, meta, 'proposal.revised', proposalId);
      return this.detail(tx, orgId, proposalId);
    });
  }

  withdraw(auth: AuthContext, meta: RequestMeta, proposalId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const { proposal } = await this.load(tx, orgId, proposalId, true);
      if (!['draft', 'sent', 'viewed'].includes(proposal.status)) {
        throw new ConflictError(`A ${proposal.status} proposal cannot be withdrawn.`);
      }
      await revokeLinks(tx, orgId, 'proposal', proposalId);
      await tx.proposal.update({
        where: { id: proposalId },
        data: { status: 'withdrawn', withdrawnAt: new Date() },
      });
      await this.log(tx, auth, meta, 'proposal.withdrawn', proposalId);
      return this.detail(tx, orgId, proposalId);
    });
  }

  document(auth: AuthContext, proposalId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const { proposal, flow } = await this.load(tx, orgId, proposalId);
      return proposalDocument(tx, proposal, flow);
    });
  }

  // ------------------------------------------------------------------ contracts

  private async contract(
    tx: TenantTransaction,
    organizationId: string,
    contractId: string,
    lock = false,
  ) {
    if (lock) await lockKey(tx, `contract:${contractId}`);
    const c = await tx.contract.findFirst({
      where: { id: contractId, organizationId, deletedAt: null },
      include: { client: { select: { id: true, name: true } } },
    });
    if (!c) throw new NotFoundError('Contract not found');
    return c;
  }

  private async contractDetail(tx: TenantTransaction, orgId: string, contractId: string) {
    const c = await this.contract(tx, orgId, contractId);
    const versions = await tx.contractVersion.findMany({
      where: { organizationId: orgId, contractId },
      orderBy: { version: 'desc' },
      select: { version: true, createdAt: true, changeSummary: true },
    });
    return { ...c, versions, signatures: await signaturesFor(tx, orgId, 'contract', contractId) };
  }

  listContracts(auth: AuthContext, q: ListQuery) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const status = CONTRACT_STATUSES.find((s) => s === q.status);
      const where: Prisma.ContractWhereInput = {
        organizationId,
        deletedAt: null,
        ...(status ? { status } : {}),
        ...(q.clientId ? { clientId: q.clientId } : {}),
        ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
      };
      const rows = await tx.contract.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { client: { select: { id: true, name: true } } },
        ...paging(q),
      });
      return pageOf(rows, await tx.contract.count({ where }), q);
    });
  }

  getContract(auth: AuthContext, contractId: string) {
    return inTenant(this.db, auth, (tx, orgId) => this.contractDetail(tx, orgId, contractId));
  }

  private dates(
    start: string | null | undefined,
    end: string | null | undefined,
    before?: { startDate: Date | null; endDate: Date | null },
  ) {
    const startDate =
      start === undefined ? (before?.startDate ?? null) : start ? toDate(start) : null;
    const endDate = end === undefined ? (before?.endDate ?? null) : end ? toDate(end) : null;
    if (startDate && endDate && endDate < startDate)
      throw new ValidationError('The end date must be after the start date');
    return { startDate, endDate };
  }

  createContract(auth: AuthContext, meta: RequestMeta, input: z.infer<typeof contractSchema>) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      await activeClient(tx, organizationId, input.clientId);
      if (input.proposalId) {
        const { proposal } = await this.load(tx, organizationId, input.proposalId);
        if (proposal.clientId !== input.clientId)
          throw new ValidationError('That proposal belongs to another client');
      }
      const c = await tx.contract.create({
        data: {
          ...input,
          ...this.dates(input.startDate, input.endDate),
          organizationId,
          number: await salesNumber(tx, organizationId, 'contract', 'CTR'),
          currency: input.currency ?? (await workspaceCurrency(tx, organizationId)),
          signatureMode: 'click_otp',
          createdBy: auth.user.id,
        },
      });
      await this.log(tx, auth, meta, 'contract.created', c.id, { number: c.number });
      return this.contractDetail(tx, organizationId, c.id);
    });
  }

  updateContract(
    auth: AuthContext,
    meta: RequestMeta,
    contractId: string,
    input: z.infer<typeof contractUpdateSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const c = await this.contract(tx, orgId, contractId, true);
      if (c.status !== 'draft')
        throw new ConflictError('Only drafts can be edited. Create a new version first.');
      await tx.contract.update({
        where: { id: contractId },
        data: { ...input, ...this.dates(input.startDate, input.endDate, c) },
      });
      await this.log(tx, auth, meta, 'contract.updated', contractId);
      return this.contractDetail(tx, orgId, contractId);
    });
  }

  sendContract(auth: AuthContext, meta: RequestMeta, contractId: string, input: SendInput) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const c = await this.contract(tx, organizationId, contractId, true);
      if (c.status !== 'draft' && c.status !== 'sent')
        throw new ConflictError(`A ${c.status} contract cannot be sent.`);
      const version = c.status === 'draft' ? c.currentVersion + 1 : c.currentVersion;
      const document = await contractDocument(tx, c, version);
      if (c.status === 'draft') {
        await tx.contractVersion.create({
          data: {
            organizationId,
            contractId,
            version,
            snapshot: asJson(document),
            createdBy: auth.user.id,
          },
        });
        await tx.contract.update({
          where: { id: contractId },
          data: { status: 'sent', sentAt: new Date(), currentVersion: version },
        });
      }
      const link = await this.links.issue(
        tx,
        organizationId,
        auth,
        meta,
        {
          scope: 'contract',
          targetId: contractId,
          clientId: c.clientId,
          document,
          defaultEmail: c.signatoryEmail,
        },
        input,
      );
      await this.log(tx, auth, meta, 'contract.sent', contractId, { version });
      return { link, contract: await this.contractDetail(tx, organizationId, contractId) };
    });
  }

  /** A changed contract is a new version that needs a new signature. Signed versions are kept. */
  reviseContract(auth: AuthContext, meta: RequestMeta, contractId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const c = await this.contract(tx, orgId, contractId, true);
      if (!['sent', 'active', 'cancelled'].includes(c.status))
        throw new ConflictError(`A ${c.status} contract cannot be revised.`);
      await revokeLinks(tx, orgId, 'contract', contractId);
      await tx.contract.update({
        where: { id: contractId },
        data: { status: 'draft', signedAt: null, activatedAt: null },
      });
      await this.log(tx, auth, meta, 'contract.revised', contractId);
      return this.contractDetail(tx, orgId, contractId);
    });
  }

  endContract(auth: AuthContext, meta: RequestMeta, contractId: string, reason: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const c = await this.contract(tx, orgId, contractId, true);
      if (['terminated', 'cancelled', 'expired'].includes(c.status))
        throw new ConflictError(`This contract is already ${c.status}.`);
      await revokeLinks(tx, orgId, 'contract', contractId);
      await tx.contract.update({
        where: { id: contractId },
        data: {
          status: c.status === 'active' ? 'terminated' : 'cancelled',
          terminatedAt: new Date(),
          terminationReason: reason,
        },
      });
      await this.log(tx, auth, meta, 'contract.ended', contractId);
      return this.contractDetail(tx, orgId, contractId);
    });
  }

  contractDoc(auth: AuthContext, contractId: string) {
    return inTenant(this.db, auth, async (tx, orgId) =>
      contractDocument(tx, await this.contract(tx, orgId, contractId)),
    );
  }
}
