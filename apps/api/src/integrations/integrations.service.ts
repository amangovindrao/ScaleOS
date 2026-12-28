import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type DatabaseClient } from '@scaleon/database';
import { ForbiddenError, NotFoundError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IntegrationView {
  id: string;
  providerKey: string;
  name: string;
  status: string;
  secretRef: string | null;
  scopes: string[];
  connectedBy: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

function organizationOf(auth: AuthContext): string {
  if (!auth.organizationId) throw new ForbiddenError('An active organization is required for this action');
  return auth.organizationId;
}

function toView(row: {
  id: string;
  providerKey: string;
  name: string;
  status: string;
  secretRef: string | null;
  scopes: string[];
  connectedBy: string | null;
  lastSyncedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}): IntegrationView {
  return {
    id: row.id,
    providerKey: row.providerKey,
    name: row.name,
    status: row.status,
    secretRef: row.secretRef,
    scopes: row.scopes,
    connectedBy: row.connectedBy,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class IntegrationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext) {
    const organizationId = organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      const rows = await tx.integrationConnection.findMany({
        where: { organizationId, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      return { items: rows.map(toView), total: rows.length };
    });
  }

  async create(
    auth: AuthContext,
    input: { providerKey: string; name: string; secretRef?: string | null; scopes?: string[] },
    meta: RequestMeta,
  ) {
    const organizationId = organizationOf(auth);
    return withTenant(this.db, organizationId, async (tx) => {
      // Connections start disconnected until a real provider handshake is completed.
      const created = await tx.integrationConnection.create({
        data: {
          organizationId,
          providerKey: input.providerKey.trim().toLowerCase(),
          name: input.name.trim(),
          status: 'disconnected',
          secretRef: input.secretRef?.trim() || null,
          scopes: input.scopes ?? [],
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'integration.created',
        resourceType: 'integration_connection',
        resourceId: created.id,
        afterState: { providerKey: created.providerKey, name: created.name, status: created.status },
      });
      return { integration: toView(created) };
    });
  }

  async update(
    auth: AuthContext,
    id: string,
    input: { name?: string; secretRef?: string | null; scopes?: string[] },
    meta: RequestMeta,
  ) {
    const organizationId = organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Integration not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const existing = await tx.integrationConnection.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!existing) throw new NotFoundError('Integration not found');
      const updated = await tx.integrationConnection.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.secretRef !== undefined ? { secretRef: input.secretRef?.trim() || null } : {}),
          ...(input.scopes !== undefined ? { scopes: input.scopes } : {}),
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'integration.updated',
        resourceType: 'integration_connection',
        resourceId: id,
        beforeState: { name: existing.name, status: existing.status },
        afterState: { name: updated.name, status: updated.status },
      });
      return { integration: toView(updated) };
    });
  }

  async disconnect(auth: AuthContext, id: string, meta: RequestMeta) {
    const organizationId = organizationOf(auth);
    if (!UUID_PATTERN.test(id)) throw new NotFoundError('Integration not found');
    return withTenant(this.db, organizationId, async (tx) => {
      const existing = await tx.integrationConnection.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!existing) throw new NotFoundError('Integration not found');
      await tx.integrationConnection.update({
        where: { id },
        data: { status: 'disconnected', deletedAt: new Date(), secretRef: null },
      });
      await this.audit.record(tx, {
        organizationId,
        actorType: 'user',
        actorUserId: auth.user.id,
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: 'integration.disconnected',
        resourceType: 'integration_connection',
        resourceId: id,
        beforeState: { providerKey: existing.providerKey, name: existing.name, status: existing.status },
      });
      return { disconnected: true, id };
    });
  }
}
