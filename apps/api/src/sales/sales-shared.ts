import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import type { TenantTransaction } from '@scaleos/database';
import { ForbiddenError, NotFoundError } from '@scaleos/shared';
import type { AuthContext } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { recordAudit, withCrmTenant } from '../crm/crm-shared';
import { nextSequence } from '../finance/tax-store';
import { fiscalYear } from '../finance/tax-logic';

export { recordAudit as audit, withCrmTenant as inTenant };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id is simply not found. */
export const IdPipe: PipeTransform<string, string> = {
  transform(value: string) {
    if (!UUID.test(value)) throw new NotFoundError();
    return value;
  },
};

export const body = <T>(schema: z.ZodType<T>) => new ZodValidationPipe(schema);

export const id = z.string().regex(UUID, 'Invalid id');
export const text = (max: number) => z.string().trim().min(1).max(max);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address');
export const optEmail = z.preprocess((v) => (v === '' ? null : v), email.nullable().optional());
export const amount = z
  .string()
  .trim()
  .regex(/^\d{1,11}(\.\d{1,2})?$/, 'Enter an amount like 1500.00');
export const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,6}(\.\d{1,3})?$/, 'Enter a valid quantity')
  .refine((v) => /[1-9]/.test(v), 'Quantity must be more than zero');
export const percent = z
  .string()
  .trim()
  .regex(/^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/, 'Enter a percentage from 0 to 100');
export const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code');
export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, 'Enter a real date');
export const toDate = (v: string) => new Date(`${v}T00:00:00.000Z`);

export const listQuery = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.string().trim().max(30).optional(),
  clientId: id.optional(),
  projectId: id.optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListQuery = z.infer<typeof listQuery>;
export const paging = (q: ListQuery) => ({ skip: (q.page - 1) * q.pageSize, take: q.pageSize });
export const pageOf = <T>(items: T[], total: number, q: ListQuery) => ({
  items,
  total,
  page: q.page,
  pageSize: q.pageSize,
});

export function requirePermission(auth: AuthContext, permission: string) {
  if (!auth.permissions.includes(permission)) throw new ForbiddenError();
}

export async function salesNumber(
  tx: TenantTransaction,
  orgId: string,
  kind: string,
  prefix: string,
) {
  const fy = fiscalYear(new Date());
  const n = await nextSequence(tx, orgId, kind, fy.label);
  return `${prefix}-${fy.short}-${String(n).padStart(4, '0')}`;
}

export async function activeClient(
  tx: TenantTransaction,
  organizationId: string,
  clientId: string,
) {
  const client = await tx.client.findFirst({
    where: { id: clientId, organizationId, deletedAt: null, archivedAt: null },
  });
  if (!client) throw new NotFoundError('Client not found');
  return client;
}

export async function workspaceCurrency(tx: TenantTransaction, organizationId: string) {
  const s = await tx.organizationSetting.findUnique({
    where: { id: organizationId },
    select: { currency: true },
  });
  return s?.currency ?? 'INR';
}
