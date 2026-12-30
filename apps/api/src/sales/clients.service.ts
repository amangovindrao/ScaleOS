import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { DatabaseClient, Prisma, TenantTransaction } from '@scaleos/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { LIMITS } from '@scaleos/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import {
  assertLeadAccess,
  normalizeDomain,
  normalizePhone,
  recordActivity,
} from '../crm/crm-shared';
import { DB_CLIENT } from '../database/database.service';
import { FeatureService } from '../features/feature.service';
import { parseCsv, parseXlsx, toCsv } from '../crm/tabular';
import { isValidGstin } from '../finance/tax-logic';
import { lockKey } from '../finance/tax-store';
import {
  amount,
  audit,
  currency,
  inTenant,
  optEmail,
  optText,
  pageOf,
  paging,
  percent,
  text,
  workspaceCurrency,
  type ListQuery,
} from './sales-shared';

const CLIENT_STATUSES = ['onboarding', 'active', 'inactive', 'paused', 'completed'] as const;

export const clientSchema = z.object({
  name: text(200),
  email: optEmail,
  phone: optText(40),
  website: optText(300),
  industry: optText(120),
  contactName: optText(160),
  address: optText(500),
  notes: optText(5000),
  assignedToUserId: z.string().uuid().nullable().optional(),
  nextFollowUpAt: z.string().trim().max(40).nullable().optional(),
  followUpNote: optText(2000),
  status: z.enum(CLIENT_STATUSES).optional(),
  gstin: z.preprocess(
    (v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v),
    z.string().refine(isValidGstin, 'Enter a valid 15-character GSTIN').nullable().optional(),
  ),
  stateCode: z.preprocess(
    (v) => (v === '' ? null : v),
    z
      .string()
      .regex(/^\d{2}$/, 'Use the 2-digit state code')
      .nullable()
      .optional(),
  ),
  isExport: z.boolean().optional(),
});
export const clientUpdateSchema = clientSchema.partial();
type ClientInput = z.infer<typeof clientUpdateSchema>;

export const serviceSchema = z.object({
  name: text(200),
  code: optText(40),
  description: optText(5000),
  sellingPrice: amount,
  internalCost: amount.optional(),
  currency: currency.optional(),
  pricingModel: z.enum(['one_time', 'project', 'hourly', 'recurring']).optional(),
  taxRate: percent.optional(),
  isActive: z.boolean().optional(),
});
export const serviceUpdateSchema = serviceSchema.partial();

const addressOf = (value: unknown) => {
  const line = (value as { line1?: unknown } | null)?.line1;
  return typeof line === 'string' ? line : null;
};

@Injectable()
export class ClientsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly auditLog: AuditService,
    private readonly features: FeatureService,
  ) {}

  private view(
    c: Prisma.ClientGetPayload<{ include: { contacts: true } }>,
    tax?: { gstin: string | null; stateCode: string | null; isExport: boolean } | null,
  ) {
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      website: c.website,
      industry: c.industry,
      status: c.status,
      notes: c.internalNotes,
      assignedToUserId: c.assignedToUserId,
      nextFollowUpAt: c.nextFollowUpAt,
      followUpNote: c.followUpNote,
      address: addressOf(c.billingAddress),
      contactName: c.contacts[0]?.name ?? null,
      sourceLeadId: c.sourceLeadId,
      createdAt: c.createdAt,
      archivedAt: c.archivedAt,
      gstin: tax?.gstin ?? null,
      stateCode: tax?.stateCode ?? null,
      isExport: tax?.isExport ?? false,
    };
  }

  private readonly contacts = {
    contacts: {
      where: { deletedAt: null },
      orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }],
    },
  };

  list(auth: AuthContext, q: ListQuery) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const status = CLIENT_STATUSES.find((s) => s === q.status);
      const where: Prisma.ClientWhereInput = {
        organizationId,
        deletedAt: null,
        archivedAt: q.status === 'archived' ? { not: null } : null,
        ...(status ? { status } : {}),
        ...(q.search
          ? {
              OR: [
                { name: { contains: q.search, mode: 'insensitive' } },
                { email: { contains: q.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const rows = await tx.client.findMany({
        where,
        orderBy: { name: 'asc' },
        include: this.contacts,
        ...paging(q),
      });
      const total = await tx.client.count({ where });
      const taxes = await tx.clientTaxProfile.findMany({
        where: { organizationId, clientId: { in: rows.map((r) => r.id) } },
      });
      return pageOf(
        rows.map((r) =>
          this.view(
            r,
            taxes.find((t) => t.clientId === r.id),
          ),
        ),
        total,
        q,
      );
    });
  }

  private async load(tx: TenantTransaction, organizationId: string, id: string) {
    const client = await tx.client.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: this.contacts,
    });
    if (!client) throw new NotFoundError('Client not found');
    const tax = await tx.clientTaxProfile.findFirst({ where: { organizationId, clientId: id } });
    return this.view(client, tax);
  }

  get(auth: AuthContext, id: string) {
    return inTenant(this.db, auth, (tx, orgId) => this.load(tx, orgId, id));
  }

  private async saveTax(
    tx: TenantTransaction,
    organizationId: string,
    clientId: string,
    input: ClientInput,
  ) {
    if (input.gstin === undefined && input.stateCode === undefined && input.isExport === undefined)
      return;
    if (input.gstin && input.stateCode && input.gstin.slice(0, 2) !== input.stateCode) {
      throw new ValidationError('The state code must match the first two digits of the GSTIN', [
        { path: 'stateCode', message: 'Does not match the GSTIN' },
      ]);
    }
    const data = {
      gstin: input.gstin,
      stateCode: input.gstin ? input.gstin.slice(0, 2) : input.stateCode,
      isExport: input.isExport,
    };
    await tx.clientTaxProfile.upsert({
      where: { organizationId_clientId: { organizationId, clientId } },
      create: { organizationId, clientId, ...data },
      update: data,
    });
  }

  /** Creates a client inside the caller's transaction, enforcing the plan limit. */
  async createTx(
    tx: TenantTransaction,
    organizationId: string,
    auth: AuthContext,
    meta: RequestMeta,
    input: z.infer<typeof clientSchema>,
    source?: { leadId: string; source: string; status: 'onboarding' | 'active' },
  ) {
    await lockKey(tx, `clients:${organizationId}`);
    const count = await tx.client.count({
      where: { organizationId, deletedAt: null, archivedAt: null },
    });
    await this.features.assertWithinLimit(organizationId, LIMITS.activeClients, count);
    const client = await tx.client.create({
      data: {
        organizationId,
        name: input.name,
        nameNormalized: input.name.toLowerCase(),
        email: input.email ?? null,
        phone: input.phone ?? null,
        website: input.website ?? null,
        domain: normalizeDomain(input.website),
        industry: input.industry ?? null,
        internalNotes: input.notes ?? null,
        billingAddress: input.address ? { line1: input.address } : {},
        status: source?.status ?? input.status ?? 'active',
        ownerUserId: auth.user.id,
        createdBy: auth.user.id,
        ...(source
          ? {
              source: source.source,
              sourceLeadId: source.leadId,
              convertedAt: new Date(),
              convertedBy: auth.user.id,
            }
          : {}),
      },
    });
    if (input.contactName) {
      await tx.clientContact.create({
        data: {
          organizationId,
          clientId: client.id,
          name: input.contactName,
          email: input.email ?? null,
          emailNormalized: input.email ?? null,
          phone: input.phone ?? null,
          phoneNormalized: normalizePhone(input.phone),
          isPrimary: true,
          createdBy: auth.user.id,
        },
      });
    }
    await this.saveTax(tx, organizationId, client.id, input);
    await audit(this.auditLog, tx, auth, meta, {
      action: 'client.created',
      resourceType: 'client',
      resourceId: client.id,
      metadata: { sourceLeadId: source?.leadId ?? null },
    });
    return client;
  }

  create(auth: AuthContext, meta: RequestMeta, input: z.infer<typeof clientSchema>) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const client = await this.createTx(tx, orgId, auth, meta, input);
      return this.load(tx, orgId, client.id);
    });
  }

  /** Finds or creates the client record for a lead. Safe to call twice. */
  async fromLeadTx(
    tx: TenantTransaction,
    orgId: string,
    auth: AuthContext,
    meta: RequestMeta,
    leadId: string,
  ) {
    await lockKey(tx, `lead:${leadId}`);
    const lead = await tx.lead.findFirst({
      where: { id: leadId, organizationId: orgId, deletedAt: null },
    });
    if (!lead) throw new NotFoundError('Lead not found');
    assertLeadAccess(auth, lead);
    if (lead.mergedIntoId || lead.archivedAt)
      throw new ConflictError('This lead is archived or merged.');
    const existing = await tx.client.findFirst({
      where: { organizationId: orgId, sourceLeadId: leadId },
    });
    if (existing) return existing;
    const client = await this.createTx(
      tx,
      orgId,
      auth,
      meta,
      {
        name: lead.companyName || lead.name,
        email: lead.email?.toLowerCase() ?? null,
        phone: lead.phone,
        website: lead.website,
        industry: lead.industry,
        contactName: lead.contactPerson ?? (lead.companyName ? lead.name.slice(0, 160) : null),
        address: lead.businessLocation,
        notes: null,
        followUpNote: null,
      },
      { leadId, source: lead.source, status: 'onboarding' },
    );
    await tx.lead.update({ where: { id: leadId }, data: { convertedClientId: client.id } });
    await recordActivity(tx, {
      organizationId: orgId,
      leadId,
      type: 'proposal',
      title: 'Client record opened for this lead',
      actorUserId: auth.user.id,
    });
    return client;
  }

  fromLead(auth: AuthContext, meta: RequestMeta, leadId: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const client = await this.fromLeadTx(tx, orgId, auth, meta, leadId);
      return this.load(tx, orgId, client.id);
    });
  }

  update(auth: AuthContext, meta: RequestMeta, id: string, input: ClientInput) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      const before = await this.load(tx, orgId, id);
      if (before.archivedAt) throw new ConflictError('Restore this client before editing.');
      await tx.client.update({
        where: { id },
        data: {
          name: input.name,
          nameNormalized: input.name?.toLowerCase(),
          email: input.email,
          phone: input.phone,
          website: input.website,
          domain: input.website === undefined ? undefined : normalizeDomain(input.website),
          industry: input.industry,
          internalNotes: input.notes,
          assignedToUserId: input.assignedToUserId,
          nextFollowUpAt:
            input.nextFollowUpAt === undefined
              ? undefined
              : input.nextFollowUpAt
                ? new Date(input.nextFollowUpAt)
                : null,
          followUpNote: input.followUpNote,
          status: input.status,
          billingAddress:
            input.address === undefined ? undefined : input.address ? { line1: input.address } : {},
        },
      });
      if (input.contactName) {
        const contact = await tx.clientContact.findFirst({
          where: { organizationId: orgId, clientId: id, deletedAt: null },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        });
        if (contact)
          await tx.clientContact.update({
            where: { id: contact.id },
            data: { name: input.contactName },
          });
        else {
          await tx.clientContact.create({
            data: {
              organizationId: orgId,
              clientId: id,
              name: input.contactName,
              isPrimary: true,
              createdBy: auth.user.id,
            },
          });
        }
      }
      await this.saveTax(tx, orgId, id, input);
      await audit(this.auditLog, tx, auth, meta, {
        action: 'client.updated',
        resourceType: 'client',
        resourceId: id,
        metadata: {
          fields: Object.keys(input).filter((k) => input[k as keyof ClientInput] !== undefined),
        },
      });
      return this.load(tx, orgId, id);
    });
  }

  setArchived(auth: AuthContext, meta: RequestMeta, id: string, archived: boolean) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      await lockKey(tx, `clients:${orgId}`);
      const before = await this.load(tx, orgId, id);
      if (Boolean(before.archivedAt) === archived) return before;
      if (!archived) {
        const count = await tx.client.count({
          where: { organizationId: orgId, deletedAt: null, archivedAt: null },
        });
        await this.features.assertWithinLimit(orgId, LIMITS.activeClients, count);
      }
      await tx.client.update({
        where: { id },
        data: archived
          ? { archivedAt: new Date(), status: 'archived' }
          : { archivedAt: null, status: 'active' },
      });
      await audit(this.auditLog, tx, auth, meta, {
        action: archived ? 'client.archived' : 'client.restored',
        resourceType: 'client',
        resourceId: id,
      });
      return this.load(tx, orgId, id);
    });
  }

  // ------------------------------------------------------------------ services

  private serviceView<T extends { internalCost: unknown }>(auth: AuthContext, service: T) {
    if (auth.permissions.includes('crm.services.costs.read')) return service;
    const { internalCost: _hidden, ...rest } = service;
    return rest;
  }

  listServices(auth: AuthContext, q: ListQuery) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const where: Prisma.ServiceWhereInput = {
        organizationId,
        deletedAt: null,
        ...(q.status === 'all' ? {} : { isActive: true }),
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      };
      const rows = await tx.service.findMany({ where, orderBy: { name: 'asc' }, ...paging(q) });
      return pageOf(
        rows.map((r) => this.serviceView(auth, r)),
        await tx.service.count({ where }),
        q,
      );
    });
  }

  private async service(tx: TenantTransaction, organizationId: string, id: string) {
    const row = await tx.service.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!row) throw new NotFoundError('Service not found');
    return row;
  }

  getService(auth: AuthContext, id: string) {
    return inTenant(this.db, auth, async (tx, orgId) =>
      this.serviceView(auth, await this.service(tx, orgId, id)),
    );
  }

  createService(auth: AuthContext, meta: RequestMeta, input: z.infer<typeof serviceSchema>) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const row = await tx.service.create({
        data: {
          ...input,
          internalCost: auth.permissions.includes('crm.services.costs.read')
            ? input.internalCost
            : undefined,
          organizationId,
          currency: input.currency ?? (await workspaceCurrency(tx, organizationId)),
          createdBy: auth.user.id,
        },
      });
      await audit(this.auditLog, tx, auth, meta, {
        action: 'service.created',
        resourceType: 'service',
        resourceId: row.id,
      });
      return this.serviceView(auth, row);
    });
  }

  updateService(
    auth: AuthContext,
    meta: RequestMeta,
    id: string,
    input: z.infer<typeof serviceUpdateSchema>,
  ) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      await this.service(tx, orgId, id);
      const row = await tx.service.update({
        where: { id },
        data: {
          ...input,
          internalCost: auth.permissions.includes('crm.services.costs.read')
            ? input.internalCost
            : undefined,
        },
      });
      await audit(this.auditLog, tx, auth, meta, {
        action: 'service.updated',
        resourceType: 'service',
        resourceId: id,
      });
      return this.serviceView(auth, row);
    });
  }

  deleteService(auth: AuthContext, meta: RequestMeta, id: string) {
    return inTenant(this.db, auth, async (tx, orgId) => {
      await this.service(tx, orgId, id);
      await tx.service.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false, code: null },
      });
      await audit(this.auditLog, tx, auth, meta, {
        action: 'service.deleted',
        resourceType: 'service',
        resourceId: id,
      });
      return { deleted: true };
    });
  }

  exportRows(auth: AuthContext) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const rows = await tx.client.findMany({
        where: { organizationId, deletedAt: null },
        orderBy: { name: 'asc' },
        take: 5000,
      });
      const headers = ['name', 'email', 'phone', 'website', 'industry', 'status'];
      return {
        headers,
        csv: toCsv(
          headers,
          rows.map((row) => ({
            name: row.name,
            email: row.email,
            phone: row.phone,
            website: row.website,
            industry: row.industry,
            status: row.status,
          })),
        ),
      };
    });
  }

  async importRows(
    auth: AuthContext,
    meta: RequestMeta,
    input: { fileName: string; content?: string; contentBase64?: string },
  ) {
    const sheet = input.contentBase64
      ? parseXlsx(Buffer.from(input.contentBase64, 'base64'))
      : parseCsv(input.content ?? '');
    let created = 0;
    let skipped = 0;
    for (const row of sheet.rows) {
      const name = (row.name || row.Name || row.company || '').trim();
      if (!name) {
        skipped += 1;
        continue;
      }
      try {
        await this.create(
          auth,
          meta,
          clientSchema.parse({
            name,
            email: (row.email || row.Email || '').trim() || undefined,
            phone: (row.phone || row.Phone || '').trim() || undefined,
            website: (row.website || row.Website || '').trim() || undefined,
            industry: (row.industry || row.Industry || '').trim() || undefined,
          }),
        );
        created += 1;
      } catch {
        skipped += 1;
      }
    }
    return { created, skipped, fileName: input.fileName };
  }
}
