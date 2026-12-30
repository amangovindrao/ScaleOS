import { randomUUID } from 'node:crypto';
import { asJson, workspaceName, type TenantTransaction } from '@scaleos/database';
import {
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  ValidationError,
} from '@scaleos/shared';
import {
  computeLineTotals,
  formatCents,
  invoiceBalance,
  invoiceStatusFromBalance,
  toCents,
  type DecimalInput,
} from './finance-logic';
import { ensureFinanceSettings, findInvoiceOrThrow, logInvoiceEvent } from './finance-shared';
import {
  EXPORT_STATE_CODE,
  dateKey,
  fiscalYear,
  gstNumber,
  isEffective,
  isValidGstin,
  money,
  pctUnits,
  percentOf,
  splitGst,
  splitInclusive,
  splitToStrings,
  supplyTypeFor,
  todayIn,
  type GstSplit,
  type SupplyType,
} from './tax-logic';

export async function lockKey(tx: TenantTransaction, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Atomic per-series counter; the row lock is held until the transaction ends. */
export async function nextSequence(
  tx: TenantTransaction,
  organizationId: string,
  kind: string,
  series: string,
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ last_value: number }>>`
    INSERT INTO document_sequences (id, organization_id, kind, series, last_value)
    VALUES (${randomUUID()}::uuid, ${organizationId}::uuid, ${kind}, ${series}, 1)
    ON CONFLICT (organization_id, kind, series)
    DO UPDATE SET last_value = document_sequences.last_value + 1
    RETURNING last_value`;
  return rows[0]?.last_value ?? 1;
}

export async function nextFiscalNumber(
  tx: TenantTransaction,
  organizationId: string,
  kind: string,
  prefix: string,
  date: Date,
): Promise<string> {
  const settings = await ensureFinanceSettings(tx, organizationId);
  const fy = fiscalYear(date, settings.financialYearStartMonth);
  return gstNumber(prefix, fy.short, await nextSequence(tx, organizationId, kind, fy.label));
}

export async function workspaceToday(tx: TenantTransaction, organizationId: string): Promise<Date> {
  const settings = await tx.organizationSetting.findUnique({
    where: { id: organizationId },
    select: { timezone: true },
  });
  return todayIn(settings?.timezone ?? 'Asia/Kolkata');
}

export async function findRule(
  tx: TenantTransaction,
  organizationId: string,
  kind: 'gst' | 'tds',
  ruleKey: string,
  on: Date,
) {
  const rules = await tx.taxRule.findMany({
    where: { organizationId, kind, ruleKey },
    orderBy: { effectiveFrom: 'desc' },
  });
  const rule = rules.find((r) => isEffective(r, on));
  if (!rule) {
    throw new PreconditionFailedError(
      `No ${kind.toUpperCase()} rule "${ruleKey}" is effective on ${dateKey(on)}.`,
    );
  }
  return rule;
}

export interface TaxContext {
  gst: boolean;
  supply: SupplyType;
  supplierGstin: string | null;
  supplierAddress: string | null;
  clientGstin: string | null;
  placeOfSupply: string | null;
  lutNumber: string | null;
  defaultRuleKey: string | null;
}

export async function taxContext(
  tx: TenantTransaction,
  organizationId: string,
  clientId: string | null,
  on: Date,
  regime?: 'gst' | 'non_gst',
): Promise<TaxContext> {
  const settings = await ensureFinanceSettings(tx, organizationId);
  const none: TaxContext = {
    gst: false,
    supply: 'none',
    supplierGstin: null,
    supplierAddress: null,
    clientGstin: null,
    placeOfSupply: null,
    lutNumber: null,
    defaultRuleKey: null,
  };
  if (regime === 'non_gst' || (regime === undefined && !settings.gstEnabled)) return none;
  if (!settings.gstEnabled) throw new PreconditionFailedError('Turn on GST in tax settings first.');
  const gstin = (settings.gstin ?? '').toUpperCase();
  if (!isValidGstin(gstin))
    throw new PreconditionFailedError('Add a valid GSTIN in tax settings first.');
  const profile = await tx.taxProfile.findFirst({ where: { organizationId } });
  const client = clientId
    ? await tx.clientTaxProfile.findFirst({ where: { organizationId, clientId } })
    : null;
  const supplierState = gstin.slice(0, 2);
  const isExport = client?.isExport ?? false;
  // Without a client address, the supplier's location is the place of supply.
  const placeOfSupply = isExport
    ? EXPORT_STATE_CODE
    : (client?.gstin?.slice(0, 2) ?? client?.stateCode ?? supplierState);
  const lutValid = Boolean(
    profile?.lutNumber &&
    profile.lutValidFrom &&
    profile.lutValidUntil &&
    isEffective({ effectiveFrom: profile.lutValidFrom, effectiveTo: profile.lutValidUntil }, on),
  );
  return {
    gst: true,
    supply: supplyTypeFor({ gst: true, supplierState, placeOfSupply, isExport, lutValid }),
    supplierGstin: gstin,
    supplierAddress: profile?.supplierAddress ?? null,
    clientGstin: client?.gstin ?? null,
    placeOfSupply,
    lutNumber: isExport && lutValid ? (profile?.lutNumber ?? null) : null,
    defaultRuleKey: profile?.defaultGstRuleKey ?? null,
  };
}

export interface TaxableLine {
  quantity: DecimalInput;
  unitPrice: DecimalInput;
  discountPercent?: DecimalInput;
  taxRatePercent?: DecimalInput;
  taxRuleKey?: string | null;
  sacCode?: string | null;
}

interface StoredTaxLine {
  ruleKey: string;
  ruleId: string;
  label: string;
  ruleRate: string;
  rate: string;
  sacCode: string | null;
  cgst: string;
  sgst: string;
  igst: string;
}

/** Resolves each line's GST rate from the rule effective on the document date. */
export async function priceGstLines(
  tx: TenantTransaction,
  organizationId: string,
  context: TaxContext,
  on: Date,
  lines: TaxableLine[],
) {
  const total: GstSplit = { cgst: 0n, sgst: 0n, igst: 0n };
  const priced: StoredTaxLine[] = [];
  for (const line of lines) {
    const ruleKey = line.taxRuleKey || context.defaultRuleKey;
    if (!ruleKey) throw new PreconditionFailedError('Choose a GST rate for every line.');
    const rule = await findRule(tx, organizationId, 'gst', ruleKey, on);
    const rate = context.supply === 'export_lut' ? '0' : rule.ratePercent.toString();
    const computed = computeLineTotals({ ...line, taxRatePercent: rate, taxInclusive: false });
    const split = splitGst(toCents(computed.taxAmount), context.supply);
    total.cgst += split.cgst;
    total.sgst += split.sgst;
    total.igst += split.igst;
    priced.push({
      ruleKey,
      ruleId: rule.id,
      label: rule.label,
      ruleRate: rule.ratePercent.toString(),
      rate,
      sacCode: line.sacCode || rule.sacCode,
      ...splitToStrings(split),
    });
  }
  return { lines: priced, totals: splitToStrings(total) };
}

export async function saveTaxDetail(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
  context: TaxContext,
  priced: Awaited<ReturnType<typeof priceGstLines>> | null,
) {
  const data = {
    regime: context.gst ? 'gst' : 'non_gst',
    supplyType: context.supply,
    supplierGstin: context.supplierGstin,
    clientGstin: context.clientGstin,
    placeOfSupply: context.placeOfSupply,
    lutNumber: context.lutNumber,
    ...(priced?.totals ?? { cgst: '0', sgst: '0', igst: '0' }),
    lines: asJson(priced?.lines ?? []),
  };
  await tx.invoiceTaxDetail.upsert({
    where: { organizationId_invoiceId: { organizationId, invoiceId } },
    create: { organizationId, invoiceId, ...data },
    update: data,
  });
}

export function storedTaxLines(value: unknown): StoredTaxLine[] {
  return Array.isArray(value) ? (value as StoredTaxLine[]) : [];
}

/** Re-checks the rules and freezes the tax snapshot. Returns the final number for GST invoices. */
export async function freezeTaxDetail(
  tx: TenantTransaction,
  organizationId: string,
  invoice: { id: string; clientId: string | null; issueDate: Date; currency: string },
): Promise<string | null> {
  const detail = await tx.invoiceTaxDetail.findFirst({
    where: { organizationId, invoiceId: invoice.id },
  });
  if (!detail) return null;
  const client = invoice.clientId
    ? await tx.client.findFirst({
        where: { id: invoice.clientId, organizationId },
        select: { name: true },
      })
    : null;
  const supplierName = await workspaceName(tx, organizationId);
  let number: string | null = null;
  let supplierAddress: string | null = null;
  if (detail.regime === 'gst') {
    const context = await taxContext(
      tx,
      organizationId,
      invoice.clientId,
      invoice.issueDate,
      'gst',
    );
    const items = await tx.financeInvoiceItem.findMany({
      where: { invoiceId: invoice.id },
      orderBy: { sortOrder: 'asc' },
    });
    const stored = storedTaxLines(detail.lines);
    const again = await priceGstLines(
      tx,
      organizationId,
      context,
      invoice.issueDate,
      items.map((item, i) => ({
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountPercent: item.discountPercent,
        taxRuleKey: stored[i]?.ruleKey,
        sacCode: stored[i]?.sacCode,
      })),
    );
    const changed =
      context.supply !== detail.supplyType ||
      context.supplierGstin !== detail.supplierGstin ||
      context.clientGstin !== detail.clientGstin ||
      context.placeOfSupply !== detail.placeOfSupply ||
      again.lines.some((line, i) => line.ruleId !== stored[i]?.ruleId);
    if (changed) {
      throw new ConflictError(
        'Tax settings changed after this draft was made. Save the draft again before issuing.',
      );
    }
    supplierAddress = context.supplierAddress;
    const settings = await ensureFinanceSettings(tx, organizationId);
    number = await nextFiscalNumber(
      tx,
      organizationId,
      'invoice',
      settings.invoicePrefix,
      invoice.issueDate,
    );
  }
  await tx.invoiceTaxDetail.update({
    where: { id: detail.id },
    data: {
      frozenAt: new Date(),
      snapshot: asJson({ supplierName, clientName: client?.name ?? null, supplierAddress }),
    },
  });
  return number;
}

/** Records manual TDS. The amount settles the invoice together with the cash received. */
export async function recordTds(
  tx: TenantTransaction,
  organizationId: string,
  input: {
    paymentId: string;
    invoiceId: string;
    ruleKey: string;
    amount: bigint;
    base: bigint;
    on: Date;
  },
) {
  const rule = await findRule(tx, organizationId, 'tds', input.ruleKey, input.on);
  const settings = await ensureFinanceSettings(tx, organizationId);
  return tx.paymentTds.create({
    data: {
      organizationId,
      paymentId: input.paymentId,
      invoiceId: input.invoiceId,
      taxRuleId: rule.id,
      sectionCode: rule.sectionCode ?? rule.ruleKey,
      ratePercent: rule.ratePercent,
      baseAmount: formatCents(input.base),
      amount: formatCents(input.amount),
      deductedOn: input.on,
      taxYear: fiscalYear(input.on, settings.financialYearStartMonth).label,
    },
  });
}

export function suggestedTds(base: bigint, rate: { toString(): string }): bigint {
  return percentOf(base, rate);
}

/** Recomputes paid, credited and balance from the ledger. */
export async function recalculateInvoice(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
  eventType: string,
  actorUserId: string | null,
) {
  const invoice = await findInvoiceOrThrow(tx, organizationId, invoiceId);
  const payments = await tx.financePayment.findMany({
    where: {
      invoiceId,
      status: { in: ['recorded', 'pending_verification', 'partially_refunded'] },
    },
    include: { refunds: { where: { status: 'processed' } } },
  });
  let paid = 0n;
  for (const payment of payments) {
    paid += toCents(payment.amount);
    for (const refund of payment.refunds) paid -= toCents(refund.amount);
  }
  const tds = await tx.paymentTds.findMany({
    where: { organizationId, paymentId: { in: payments.map((p) => p.id) } },
  });
  for (const row of tds) paid += toCents(row.amount);

  const notes = await tx.financeCreditNote.findMany({
    where: { invoiceId, status: { in: ['issued', 'applied'] } },
    orderBy: { issuedAt: 'asc' },
  });
  // A credit note covers whatever cash has not. Re-applied here so a later refund is absorbed.
  let room = toCents(invoice.total) - paid;
  let credited = 0n;
  for (const note of notes) {
    const total = toCents(note.total);
    const applied = room <= 0n ? 0n : total < room ? total : room;
    room -= applied;
    credited += applied;
    if (applied !== toCents(note.appliedAmount)) {
      await tx.financeCreditNote.update({
        where: { id: note.id },
        data: { appliedAmount: formatCents(applied) },
      });
    }
  }
  const input = {
    total: invoice.total,
    amountPaid: formatCents(paid),
    amountCredited: formatCents(credited),
  };
  const balance = invoiceBalance(input);
  const closed = !['issued', 'partially_paid', 'paid', 'overdue'].includes(invoice.status);
  if (closed) return invoice;
  const updated = await tx.financeInvoice.update({
    where: { id: invoiceId },
    data: {
      amountPaid: input.amountPaid,
      amountCredited: input.amountCredited,
      balanceDue: balance.balanceDue,
      status: invoiceStatusFromBalance({ ...input, dueDate: invoice.dueDate }),
      paidAt: balance.settled ? (invoice.paidAt ?? new Date()) : null,
    },
  });
  await logInvoiceEvent(tx, {
    organizationId,
    invoiceId,
    eventType,
    actorUserId,
    metadata: { status: updated.status, balanceDue: balance.balanceDue },
  });
  return updated;
}

/** Applies a paid advance to the proposal's final invoice when that invoice is issued. */
export async function applyDeposit(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
  actorUserId: string | null,
) {
  const flow = await tx.proposalFlow.findFirst({
    where: { organizationId, finalInvoiceId: invoiceId },
  });
  if (!flow) return;
  await lockKey(tx, `deposit:${flow.proposalId}`);
  const deposit = await tx.deposit.findFirst({
    where: { organizationId, proposalId: flow.proposalId },
  });
  if (!deposit || deposit.appliedInvoiceId) return;
  if (deposit.status === 'pending') {
    // The full amount is now invoiced, so the separate advance request ends.
    await tx.deposit.update({ where: { id: deposit.id }, data: { status: 'cancelled' } });
    return;
  }
  if (deposit.status !== 'paid' || !deposit.paymentId) return;
  const invoice = await findInvoiceOrThrow(tx, organizationId, invoiceId);
  if (invoice.currency !== deposit.currency || toCents(deposit.amount) > toCents(invoice.total)) {
    throw new ConflictError(
      'The invoice must cover the deposit already received, in the same currency.',
    );
  }
  await tx.financePayment.update({
    where: { id: deposit.paymentId },
    data: { invoiceId, projectId: invoice.projectId },
  });
  await tx.deposit.update({ where: { id: deposit.id }, data: { appliedInvoiceId: invoiceId } });
  await recalculateInvoice(tx, organizationId, invoiceId, 'deposit_applied', actorUserId);
}

/** Frees billed time and change orders when an invoice is cancelled or voided. */
export async function releaseInvoiceSources(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
) {
  await tx.billedTimeEntry.deleteMany({ where: { organizationId, invoiceId } });
  await tx.changeOrder.updateMany({
    where: { organizationId, invoiceId },
    data: { invoiceId: null },
  });
  await tx.proposalFlow.updateMany({
    where: { organizationId, finalInvoiceId: invoiceId },
    data: { finalInvoiceId: null },
  });
  await tx.clientLink.updateMany({
    where: { organizationId, scope: 'invoice', targetId: invoiceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Fails before money is collected when the receipt voucher could not be issued. */
export async function assertDepositTaxReady(
  tx: TenantTransaction,
  organizationId: string,
  clientId: string,
  on: Date,
) {
  const context = await taxContext(tx, organizationId, clientId, on);
  if (!context.gst) return { context, rule: null };
  if (!context.defaultRuleKey)
    throw new PreconditionFailedError('Choose a default GST rate in tax settings first.');
  return { context, rule: await findRule(tx, organizationId, 'gst', context.defaultRuleKey, on) };
}

/** Marks an advance received and issues its receipt voucher. */
export async function settleDeposit(
  tx: TenantTransaction,
  organizationId: string,
  depositId: string,
  payment: {
    method: 'bank_transfer' | 'upi' | 'cash' | 'card' | 'payment_gateway' | 'other';
    receivedOn: Date;
    referenceNumber?: string | null;
    recordedBy?: string | null;
    gateway?: {
      connectionId: string;
      provider: string;
      providerTransactionId: string | null;
      idempotencyKey: string;
    };
  },
) {
  const found = await tx.deposit.findFirst({ where: { id: depositId, organizationId } });
  if (!found) throw new NotFoundError('Deposit not found');
  await lockKey(tx, `deposit:${found.proposalId}`);
  const deposit = await tx.deposit.findUniqueOrThrow({ where: { id: depositId } });
  if (deposit.status !== 'pending')
    throw new ConflictError(`This deposit is already ${deposit.status}.`);
  const proposal = await tx.proposal.findUniqueOrThrow({
    where: { id: deposit.proposalId },
    include: { items: { orderBy: { sortOrder: 'asc' } }, client: { select: { name: true } } },
  });
  const flow = await tx.proposalFlow.findFirst({
    where: { organizationId, proposalId: proposal.id },
  });
  const gross = toCents(deposit.amount);
  const { context, rule } = await assertDepositTaxReady(
    tx,
    organizationId,
    deposit.clientId,
    payment.receivedOn,
  );

  let taxable = gross;
  let tax = 0n;
  let rate = '0';
  let sacCode: string | null = null;
  if (rule) {
    sacCode = rule.sacCode;
    rate = context.supply === 'export_lut' ? '0' : rule.ratePercent.toString();
    if (pctUnits(rate) > 0n) ({ taxable, tax } = splitInclusive(gross, rate));
  }
  const number = await nextFiscalNumber(
    tx,
    organizationId,
    'receipt_voucher',
    'RV',
    payment.receivedOn,
  );
  const created = await tx.financePayment.create({
    data: {
      organizationId,
      receiptNumber: number,
      clientId: deposit.clientId,
      projectId: flow?.projectId ?? null,
      amount: formatCents(gross),
      currency: deposit.currency,
      method: payment.method,
      methodLabel: payment.gateway?.provider ?? 'Advance',
      referenceNumber: payment.referenceNumber ?? payment.gateway?.providerTransactionId ?? null,
      paymentDate: payment.receivedOn,
      status: 'recorded',
      source: payment.gateway ? 'gateway' : 'manual',
      isManualEntry: !payment.gateway,
      recordedBy: payment.recordedBy ?? null,
      verifiedBy: payment.recordedBy ?? null,
      verifiedAt: new Date(),
      connectionId: payment.gateway?.connectionId ?? null,
      providerTransactionId: payment.gateway?.providerTransactionId ?? null,
      idempotencyKey: payment.gateway?.idempotencyKey ?? `deposit:${deposit.id}`,
    },
  });
  const voucher = await tx.receiptVoucher.create({
    data: {
      organizationId,
      number,
      depositId: deposit.id,
      paymentId: created.id,
      clientId: deposit.clientId,
      receivedOn: payment.receivedOn,
      amount: formatCents(gross),
      taxableAmount: formatCents(taxable),
      taxAmount: formatCents(tax),
      currency: deposit.currency,
      taxSnapshot: asJson({
        regime: context.gst ? 'gst' : 'non_gst',
        supplyType: context.supply,
        supplierName: await workspaceName(tx, organizationId),
        supplierAddress: context.supplierAddress,
        supplierGstin: context.supplierGstin,
        clientName: proposal.client.name,
        clientGstin: context.clientGstin,
        placeOfSupply: context.placeOfSupply,
        lutNumber: context.lutNumber,
        ratePercent: rate,
        sacCode,
        ...splitToStrings(splitGst(tax, context.supply)),
        description: `Advance for ${proposal.title} (${proposal.number})`,
        method: payment.method,
      }),
    },
  });
  await tx.deposit.update({
    where: { id: deposit.id },
    data: { status: 'paid', paymentId: created.id, paidAt: new Date() },
  });
  return { payment: created, voucher };
}

export function assertPositive(value: DecimalInput, label: string): bigint {
  const cents = toCents(value);
  if (cents <= 0n) throw new ValidationError(`${label} must be greater than zero`);
  return cents;
}

export { money };
