import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  clientLinkUrl,
  createClientLink,
  clientRecipient,
  enqueueJob,
  type DatabaseClient,
  type LinkScope,
  type PrintableDocument,
  type TenantTransaction,
} from '@scaleos/database';
import { NotFoundError, PreconditionFailedError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import { getAuthConfig } from '../auth/auth-config';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { EmailService } from '../auth/email.service';
import { DB_CLIENT } from '../database/database.service';
import { lockKey } from '../finance/tax-store';
import { audit, email, id, inTenant, requirePermission } from './sales-shared';

export const sendSchema = z.object({
  email: email.optional(),
  expiresInDays: z.number().int().min(1).max(90).default(14),
  sendEmail: z.boolean().default(true),
});
export type SendInput = z.infer<typeof sendSchema>;

export const linkListSchema = z.object({
  scope: z.enum(['proposal', 'contract', 'change_order', 'invoice']).optional(),
  targetId: id.optional(),
});

export const SCOPE_PERMISSIONS: Record<LinkScope, { read: string; manage: string }> = {
  proposal: { read: 'crm.quotations.read', manage: 'crm.quotations.share' },
  contract: { read: 'crm.contracts.read', manage: 'crm.contracts.update' },
  change_order: { read: 'delivery.projects.update', manage: 'delivery.projects.update' },
  invoice: { read: 'finance.invoices.read', manage: 'finance.invoices.send' },
};

export async function revokeLinks(
  tx: TenantTransaction,
  organizationId: string,
  scope: LinkScope,
  targetId: string,
) {
  await tx.clientLink.updateMany({
    where: { organizationId, scope, targetId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

@Injectable()
export class LinksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly auditLog: AuditService,
    private readonly mail: EmailService,
  ) {}

  /** Replaces earlier links for the same document. The URL is shown once and never stored. */
  async issue(
    tx: TenantTransaction,
    organizationId: string,
    auth: AuthContext,
    meta: RequestMeta,
    target: {
      scope: LinkScope;
      targetId: string;
      clientId: string;
      document: PrintableDocument;
      defaultEmail?: string | null;
    },
    input: SendInput,
  ) {
    const recipient =
      input.email ??
      target.defaultEmail ??
      (await clientRecipient(tx, organizationId, target.clientId)).email;
    if (!recipient) throw new PreconditionFailedError("Add the client's email address first.");
    await revokeLinks(tx, organizationId, target.scope, target.targetId);
    const { link, token } = await createClientLink(tx, {
      organizationId,
      scope: target.scope,
      targetId: target.targetId,
      clientId: target.clientId,
      recipientEmail: recipient,
      document: target.document,
      expiresAt: new Date(Date.now() + input.expiresInDays * 86_400_000),
      createdBy: auth.user.id,
    });
    const emailQueued = input.sendEmail && this.mail.isConfigured();
    if (emailQueued) {
      await enqueueJob(tx, organizationId, `link:${link.id}`, {
        name: 'email.client_link',
        payload: { linkId: link.id },
      });
    }
    await audit(this.auditLog, tx, auth, meta, {
      action: 'client_link.created',
      resourceType: 'client_link',
      resourceId: link.id,
      metadata: { scope: target.scope, targetId: target.targetId, documentHash: link.documentHash },
    });
    return {
      id: link.id,
      url: clientLinkUrl(getAuthConfig().webUrl, token),
      recipientEmail: link.recipientEmail,
      expiresAt: link.expiresAt,
      documentHash: link.documentHash,
      emailQueued,
    };
  }

  list(auth: AuthContext, q: z.infer<typeof linkListSchema>) {
    const scopes = (Object.keys(SCOPE_PERMISSIONS) as LinkScope[]).filter(
      (s) => (!q.scope || q.scope === s) && auth.permissions.includes(SCOPE_PERMISSIONS[s].read),
    );
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const rows = await tx.clientLink.findMany({
        where: {
          organizationId,
          scope: { in: scopes },
          ...(q.targetId ? { targetId: q.targetId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const now = new Date();
      return {
        items: rows.map((r) => ({
          id: r.id,
          scope: r.scope,
          targetId: r.targetId,
          title: (r.snapshot as { title?: string }).title ?? '',
          recipientEmail: r.recipientEmail,
          expiresAt: r.expiresAt,
          createdAt: r.createdAt,
          viewCount: r.viewCount,
          lastViewedAt: r.lastViewedAt,
          state: r.revokedAt
            ? 'revoked'
            : r.expiresAt <= now
              ? 'expired'
              : r.usedAt
                ? 'completed'
                : 'active',
        })),
      };
    });
  }

  revoke(auth: AuthContext, meta: RequestMeta, id: string) {
    return inTenant(this.db, auth, async (tx, organizationId) => {
      const link = await tx.clientLink.findFirst({ where: { id, organizationId } });
      if (!link) throw new NotFoundError('Link not found');
      const scope = link.scope as LinkScope;
      requirePermission(auth, SCOPE_PERMISSIONS[scope].manage);
      // Email delivery mints a twin link, so turning one off closes every link to the document.
      await lockKey(tx, `${scope}:${link.targetId}`);
      await revokeLinks(tx, organizationId, scope, link.targetId);
      await audit(this.auditLog, tx, auth, meta, {
        action: 'client_link.revoked',
        resourceType: 'client_link',
        resourceId: id,
      });
      return { revoked: true };
    });
  }
}
