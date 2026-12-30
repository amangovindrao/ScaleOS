import type { DatabaseClient, Prisma, TenantTransaction } from '@scaleos/database';
import { withTenant } from '@scaleos/database';
import { ForbiddenError, NotFoundError, ValidationError } from '@scaleos/shared';
import type { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { recordAudit } from '../crm/crm-shared';
import { formatDocumentNumber } from './finance-logic';

export { recordAudit };

export function financeOrgId(auth: AuthContext): string {
  if (!auth.organizationId) {
    throw new ForbiddenError('An active organization is required for finance actions');
  }
  return auth.organizationId;
}

export async function withFinanceTenant<T>(
  db: DatabaseClient,
  auth: AuthContext,
  fn: (tx: TenantTransaction, organizationId: string) => Promise<T>,
): Promise<T> {
  const organizationId = financeOrgId(auth);
  return withTenant(db, organizationId, (tx) => fn(tx, organizationId));
}

export interface FinanceSettingsRecord {
  id: string;
  baseCurrency: string;
  supportedCurrencies: Prisma.JsonValue | null;
  taxInclusiveDefault: boolean;
  defaultPaymentTerms: number;
  invoicePrefix: string;
  invoiceNumberFormat: string;
  nextInvoiceSequence: number;
  creditNotePrefix: string;
  nextCreditNoteSequence: number;
  receiptPrefix: string;
  nextReceiptSequence: number;
  expensePrefix: string;
  nextExpenseSequence: number;
  billPrefix: string;
  nextBillSequence: number;
  reimbursementPrefix: string;
  nextReimbursementSequence: number;
  financialYearStartMonth: number;
  gstEnabled: boolean;
  gstin: string | null;
  legalName: string | null;
  taxRegistrationNumber: string | null;
  invoiceNotes: string | null;
  invoiceTerms: string | null;
  invoiceBrandColor: string | null;
  invoiceLogoFileId: string | null;
  agingPeriods: Prisma.JsonValue | null;
}

export async function ensureFinanceSettings(
  tx: TenantTransaction,
  organizationId: string,
): Promise<FinanceSettingsRecord> {
  const existing = await tx.financeSetting.findUnique({ where: { id: organizationId } });
  if (existing) return existing;
  const created = await tx.financeSetting.upsert({
    where: { id: organizationId },
    update: {},
    create: {
      id: organizationId,
      baseCurrency:
        (await tx.organizationSetting.findUnique({ where: { id: organizationId }, select: { currency: true } }))
          ?.currency ?? 'INR',
    },
  });
  return created;
}

export type FinanceSequenceKind =
  | 'invoice'
  | 'credit_note'
  | 'receipt'
  | 'expense'
  | 'bill'
  | 'reimbursement';

const SEQUENCE_FIELDS: Record<
  FinanceSequenceKind,
  { prefix: keyof FinanceSettingsRecord; next: keyof FinanceSettingsRecord; format: keyof FinanceSettingsRecord | null }
> = {
  invoice: { prefix: 'invoicePrefix', next: 'nextInvoiceSequence', format: 'invoiceNumberFormat' },
  credit_note: { prefix: 'creditNotePrefix', next: 'nextCreditNoteSequence', format: null },
  receipt: { prefix: 'receiptPrefix', next: 'nextReceiptSequence', format: null },
  expense: { prefix: 'expensePrefix', next: 'nextExpenseSequence', format: null },
  bill: { prefix: 'billPrefix', next: 'nextBillSequence', format: null },
  reimbursement: { prefix: 'reimbursementPrefix', next: 'nextReimbursementSequence', format: null },
};

const DEFAULT_FORMATS: Record<FinanceSequenceKind, string> = {
  invoice: '{prefix}-{year}-{seq:4}',
  credit_note: '{prefix}-{year}-{seq:4}',
  receipt: '{prefix}-{year}-{seq:5}',
  expense: '{prefix}-{year}-{seq:5}',
  bill: '{prefix}-{year}-{seq:4}',
  reimbursement: '{prefix}-{year}-{seq:4}',
};

/**
 * Allocates the next sequence number inside the caller's transaction.
 * The atomic increment guarantees concurrent requests never reuse a number.
 */
export async function nextDocumentNumber(
  tx: TenantTransaction,
  organizationId: string,
  kind: FinanceSequenceKind,
  now = new Date(),
): Promise<string> {
  await ensureFinanceSettings(tx, organizationId);
  const fields = SEQUENCE_FIELDS[kind];
  // One atomic UPDATE: concurrent callers queue on the row lock instead of failing.
  const settings = await tx.financeSetting.update({
    where: { id: organizationId },
    data: { [fields.next]: { increment: 1 } },
  });
  const current = Number(settings[fields.next]) - 1;
  const prefixValue: unknown = settings[fields.prefix];
  const formatValue: unknown = fields.format ? settings[fields.format] : undefined;
  const prefix = typeof prefixValue === 'string' ? prefixValue : '';
  const format = typeof formatValue === 'string' ? formatValue : DEFAULT_FORMATS[kind];
  return formatDocumentNumber({
    prefix,
    format,
    sequence: current,
    date: now,
    financialYearStartMonth: settings.financialYearStartMonth,
  });
}

export async function findInvoiceOrThrow(tx: TenantTransaction, organizationId: string, invoiceId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoiceId)) {
    throw new NotFoundError('Invoice not found');
  }
  // Serialize changes to one invoice so two payments cannot both pass the balance check.
  await tx.$queryRaw`SELECT id FROM finance_invoices WHERE id = ${invoiceId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`;
  const invoice = await tx.financeInvoice.findFirst({ where: { id: invoiceId, organizationId } });
  if (!invoice) throw new NotFoundError('Invoice not found');
  return invoice;
}

export async function logInvoiceEvent(
  tx: TenantTransaction,
  input: {
    organizationId: string;
    invoiceId: string;
    eventType: string;
    actorUserId?: string | null;
    metadata?: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.financeInvoiceEvent.create({
    data: {
      organizationId: input.organizationId,
      invoiceId: input.invoiceId,
      eventType: input.eventType,
      actorUserId: input.actorUserId ?? null,
      metadata: input.metadata ?? {},
    },
  });
}

export function paginate(page: number, pageSize: number): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export function pageResult<T>(items: T[], total: number, page: number, pageSize: number) {
  return {
    items,
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function parseDateOnly(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) {
    throw new ValidationError(`${field} must be an ISO date (YYYY-MM-DD)`);
  }
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(parsed.getTime())) throw new ValidationError(`${field} is not a valid date`);
  return parsed;
}

export interface FinanceAuditInput {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  metadata?: unknown;
}

export async function auditFinance(
  audit: AuditService,
  tx: TenantTransaction,
  auth: AuthContext,
  meta: RequestMeta | undefined,
  input: FinanceAuditInput,
): Promise<void> {
  await recordAudit(audit, tx, auth, meta, input);
}
