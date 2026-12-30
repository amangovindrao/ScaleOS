import { createHmac, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  asJson,
  composeEmail,
  documentHash,
  enqueueJob,
  fixed2,
  parseClientLinkToken,
  sha256Hex,
  withTenant,
  type DatabaseClient,
  type LinkScope,
  type PrintableDocument,
  type Prisma,
  type TenantTransaction,
} from '@scaleos/database';
import {
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  ValidationError,
} from '@scaleos/shared';
import { FEATURES } from '@scaleos/types';
import { AuditService } from '../audit/audit.service';
import { getAuthConfig } from '../auth/auth-config';
import type { RequestMeta } from '../auth/auth.types';
import { safeEqualText } from '../auth/crypto';
import { EmailService } from '../auth/email.service';
import { recordActivity } from '../crm/crm-shared';
import { DB_CLIENT } from '../database/database.service';
import { FeatureService } from '../features/feature.service';
import { addDays, formatCents, toCents } from '../finance/finance-logic';
import { GatewaysService } from '../finance/gateways.service';
import { dateKey } from '../finance/tax-logic';
import { lockKey } from '../finance/tax-store';
import { contractDocument, depositFor } from './proposals.service';
import { optText, salesNumber, text } from './sales-shared';

export const signSchema = z.object({
  signerName: text(160).refine((v) => v.length >= 2, 'Enter your full name'),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  documentHash: z.string().regex(/^[0-9a-f]{64}$/),
  consent: z.literal(true, 'Confirm that you agree'),
});
export const declineSchema = z.object({ reason: optText(1000) });

const OTP_TTL_MS = 10 * 60_000;
const OTP_COOLDOWN_MS = 60_000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_ATTEMPTS = 5;
const OPEN = ['issued', 'partially_paid', 'overdue'];

const SCOPE_FEATURE: Record<LinkScope, string> = {
  proposal: FEATURES.salesProposalsContracts,
  contract: FEATURES.salesProposalsContracts,
  change_order: FEATURES.deliveryChangeOrders,
  invoice: FEATURES.financeInvoicing,
};

type Link = Prisma.ClientLinkGetPayload<object>;

const gone = () => new NotFoundError('This link is invalid, expired or has been turned off.');
const otpHash = (token: string, linkId: string, otp: string) =>
  createHmac('sha256', token).update(`${linkId}:${otp}`).digest('hex');
const maskEmail = (value: string) => value.replace(/^(.).*(@.*)$/, '$1***$2');

@Injectable()
export class PublicLinkService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly mail: EmailService,
    private readonly features: FeatureService,
    private readonly gateways: GatewaysService,
  ) {}

  private async resolve(token: string | undefined) {
    const orgId = parseClientLinkToken(token);
    if (!orgId || !token) throw gone();
    const link = await withTenant(this.db, orgId, async (tx) => {
      const row = await tx.clientLink.findFirst({
        where: { organizationId: orgId, tokenHash: sha256Hex(token) },
      });
      if (!row) return null;
      const org = await tx.organization.findUnique({
        where: { id: orgId },
        select: { status: true, deletedAt: true },
      });
      return org?.status === 'active' && !org.deletedAt ? row : null;
    });
    if (!link || link.revokedAt || link.expiresAt <= new Date()) throw gone();
    const features = await this.features.resolveAll(orgId);
    const on = (key: string) => features.get(key)?.enabled === true;
    if (!on(FEATURES.portalClientHub) || !on(SCOPE_FEATURE[link.scope as LinkScope])) throw gone();
    return { orgId, token, link, canPay: on(FEATURES.financeInvoicing) };
  }

  /** Serializes actions on one document and re-reads the link. */
  private async locked(tx: TenantTransaction, link: Link): Promise<Link> {
    await lockKey(tx, `${link.scope}:${link.targetId}`);
    const fresh = await tx.clientLink.findUniqueOrThrow({ where: { id: link.id } });
    if (fresh.revokedAt || fresh.expiresAt <= new Date()) throw gone();
    return fresh;
  }

  private async state(
    tx: TenantTransaction,
    link: Link,
  ): Promise<'open' | 'signed' | 'declined' | 'closed'> {
    const where = { id: link.targetId, organizationId: link.organizationId };
    if (link.scope === 'proposal') {
      const p = await tx.proposal.findFirst({ where });
      if (!p) return 'closed';
      if (p.status === 'accepted') return 'signed';
      if (p.status === 'rejected') return 'declined';
      if (p.expiryDate && dateKey(p.expiryDate) < dateKey(new Date())) return 'closed';
      return p.status === 'sent' || p.status === 'viewed' ? 'open' : 'closed';
    }
    if (link.scope === 'contract') {
      const c = await tx.contract.findFirst({ where });
      if (c?.status === 'active') return 'signed';
      if (c?.status === 'cancelled' && link.usedAt) return 'declined';
      return c?.status === 'sent' ? 'open' : 'closed';
    }
    if (link.scope === 'change_order') {
      const c = await tx.changeOrder.findFirst({ where });
      if (c?.status === 'approved') return 'signed';
      if (c?.status === 'rejected') return 'declined';
      return c?.status === 'sent' ? 'open' : 'closed';
    }
    return 'closed';
  }

  private async payable(tx: TenantTransaction, link: Link) {
    const organizationId = link.organizationId;
    if (link.scope === 'proposal') {
      const d = await tx.deposit.findFirst({
        where: { organizationId, proposalId: link.targetId },
      });
      if (!d || d.status === 'cancelled') return null;
      return {
        label: 'Deposit',
        amount: fixed2(d.amount),
        currency: d.currency,
        paid: d.status === 'paid',
        target: { depositId: d.id },
      };
    }
    if (link.scope === 'invoice') {
      const i = await tx.financeInvoice.findFirst({ where: { organizationId, id: link.targetId } });
      if (!i || ![...OPEN, 'paid'].includes(i.status)) return null;
      return {
        label: 'Balance due',
        amount: fixed2(i.balanceDue),
        currency: i.currency,
        paid: i.status === 'paid',
        target: { invoiceId: i.id },
      };
    }
    return null;
  }

  private gateway(tx: TenantTransaction, organizationId: string) {
    return tx.financeGatewayConnection.findFirst({
      where: {
        organizationId,
        isEnabled: true,
        status: 'connected',
        provider: { in: ['razorpay', 'stripe'] },
        ...(process.env.PAYMENTS_ALLOW_LIVE === 'true' ? {} : { mode: 'test' }),
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async view(rawToken: string | undefined, meta: RequestMeta) {
    const { orgId, link, canPay } = await this.resolve(rawToken);
    return withTenant(this.db, orgId, async (tx) => {
      const now = new Date();
      await tx.clientLink.update({
        where: { id: link.id },
        data: { viewCount: { increment: 1 }, lastViewedAt: now },
      });
      if (link.scope === 'proposal') {
        await tx.proposal.updateMany({
          where: { id: link.targetId, status: 'sent' },
          data: { status: 'viewed' },
        });
        await tx.proposal.updateMany({
          where: { id: link.targetId, firstViewedAt: null },
          data: { firstViewedAt: now },
        });
        await tx.proposal.update({
          where: { id: link.targetId },
          data: { lastViewedAt: now, viewCount: { increment: 1 } },
        });
        await tx.proposalView.create({
          data: {
            organizationId: orgId,
            proposalId: link.targetId,
            viewerIp: meta.ip?.slice(0, 64) ?? null,
            userAgent: meta.userAgent?.slice(0, 400) ?? null,
          },
        });
      }
      const doc = link.snapshot as unknown as PrintableDocument;
      const signature = await tx.signatureRecord.findFirst({
        where: {
          organizationId: orgId,
          scope: link.scope,
          targetId: link.targetId,
          documentVersion: doc.version,
        },
        select: { signerName: true, signedAt: true, documentHash: true },
      });
      const payable = await this.payable(tx, link);
      const gateway = payable && !payable.paid && canPay ? await this.gateway(tx, orgId) : null;
      const profile = payable
        ? await tx.taxProfile.findFirst({ where: { organizationId: orgId } })
        : null;
      return {
        scope: link.scope,
        document: doc,
        documentHash: link.documentHash,
        expiresAt: link.expiresAt,
        recipient: maskEmail(link.recipientEmail),
        state: await this.state(tx, link),
        signature,
        payment: payable
          ? {
              label: payable.label,
              amount: payable.amount,
              currency: payable.currency,
              paid: payable.paid,
              online: Boolean(gateway),
              testMode: gateway?.mode === 'test',
              instructions: profile?.paymentInstructions ?? null,
            }
          : null,
      };
    });
  }

  async requestOtp(rawToken: string | undefined) {
    const { orgId, token, link } = await this.resolve(rawToken);
    const dev = getAuthConfig().devReturnTokens;
    if (!this.mail.isConfigured() && !dev) {
      throw new ServiceUnavailableError(
        'Codes cannot be emailed right now. Please contact the sender.',
      );
    }
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await withTenant(this.db, orgId, async (tx) => {
      const fresh = await this.locked(tx, link);
      if ((await this.state(tx, fresh)) !== 'open')
        throw new ConflictError('This document is no longer waiting for a signature.');
      if (fresh.otpSendCount >= OTP_MAX_SENDS)
        throw new ConflictError('Too many codes were requested. Ask the sender for a new link.');
      const wait = fresh.otpSentAt ? fresh.otpSentAt.getTime() + OTP_COOLDOWN_MS - Date.now() : 0;
      if (wait > 0) throw new RateLimitedError(Math.ceil(wait / 1000));
      await tx.clientLink.update({
        where: { id: link.id },
        data: {
          otpHash: otpHash(token, link.id, otp),
          otpExpiresAt: new Date(Date.now() + OTP_TTL_MS),
          otpAttempts: 0,
          otpSendCount: { increment: 1 },
          otpSentAt: new Date(),
        },
      });
    });
    const doc = link.snapshot as unknown as PrintableDocument;
    // Sent directly: a one-time code must not be stored in the job table.
    const result = await this.mail.send(
      composeEmail(
        link.recipientEmail,
        `${otp} is your code to sign`,
        [
          `Use ${otp} to sign "${doc.title}" from ${doc.from}.`,
          'The code expires in 10 minutes. If you did not ask for it, ignore this email.',
        ],
        '',
      ),
    );
    if (!result.delivered && !dev)
      throw new ServiceUnavailableError('The code could not be sent. Try again in a minute.');
    return {
      sentTo: maskEmail(link.recipientEmail),
      ...(!result.delivered && dev ? { devOtp: otp } : {}),
    };
  }

  async sign(rawToken: string | undefined, input: z.infer<typeof signSchema>, meta: RequestMeta) {
    const { orgId, token, link } = await this.resolve(rawToken);
    const outcome = await withTenant(this.db, orgId, async (tx) => {
      const fresh = await this.locked(tx, link);
      if ((await this.state(tx, fresh)) !== 'open')
        throw new ConflictError('This document is no longer waiting for a signature.');
      if (
        input.documentHash !== fresh.documentHash ||
        documentHash(fresh.snapshot) !== fresh.documentHash
      ) {
        throw new ConflictError('The document changed. Reload the page and review it again.');
      }
      if (
        !fresh.otpHash ||
        !fresh.otpExpiresAt ||
        fresh.otpExpiresAt <= new Date() ||
        fresh.otpAttempts >= OTP_MAX_ATTEMPTS
      ) {
        return { error: 'This code has expired. Request a new one.' };
      }
      if (!safeEqualText(otpHash(token, link.id, input.otp), fresh.otpHash)) {
        // Returned, not thrown, so the failed attempt is committed.
        await tx.clientLink.update({
          where: { id: link.id },
          data: { otpAttempts: { increment: 1 } },
        });
        return { error: 'That code is not correct.' };
      }
      const now = new Date();
      const doc = fresh.snapshot as unknown as PrintableDocument;
      const record = await tx.signatureRecord.create({
        data: {
          organizationId: orgId,
          linkId: link.id,
          scope: link.scope,
          targetId: link.targetId,
          documentVersion: doc.version,
          signerName: input.signerName,
          signerEmail: link.recipientEmail,
          signedAt: now,
          ipAddress: meta.ip?.slice(0, 64) ?? null,
          userAgent: meta.userAgent?.slice(0, 400) ?? null,
          documentHash: fresh.documentHash,
          snapshot: asJson(doc),
          method: 'click_otp',
        },
      });
      await this.closeLinks(tx, link, now);
      await this.applySignature(tx, link, record);
      await enqueueJob(tx, orgId, `pdf:signature:${record.id}`, {
        name: 'pdf.render',
        payload: { scope: 'signature', targetId: record.id },
      });
      if (this.mail.isConfigured()) {
        await enqueueJob(tx, orgId, `signed:${record.id}`, {
          name: 'email.signed',
          payload: { signatureId: record.id },
        });
      }
      await this.audit.record(tx, {
        organizationId: orgId,
        actorType: 'system',
        actorIp: meta.ip,
        actorUserAgent: meta.userAgent,
        requestId: meta.requestId,
        action: `${link.scope}.signed`,
        resourceType: link.scope,
        resourceId: link.targetId,
        metadata: { signatureId: record.id, documentHash: record.documentHash },
      });
      return {
        signature: {
          signerName: record.signerName,
          signedAt: record.signedAt,
          documentHash: record.documentHash,
        },
      };
    });
    if ('error' in outcome)
      throw new ValidationError(outcome.error, [{ path: 'otp', message: outcome.error ?? '' }]);
    return outcome;
  }

  private closeLinks(tx: TenantTransaction, link: Link, now: Date) {
    return tx.clientLink.updateMany({
      where: {
        organizationId: link.organizationId,
        scope: link.scope,
        targetId: link.targetId,
        usedAt: null,
      },
      data: { usedAt: now, otpHash: null, otpExpiresAt: null },
    });
  }

  private async applySignature(
    tx: TenantTransaction,
    link: Link,
    s: Prisma.SignatureRecordGetPayload<object>,
  ) {
    const organizationId = link.organizationId;
    const signed = {
      status: 'active' as const,
      signedAt: s.signedAt,
      activatedAt: s.signedAt,
      signatoryName: s.signerName,
      signatoryEmail: s.signerEmail,
      signatureMode: 'click_otp',
      externalSignatureRef: s.id,
    };
    if (link.scope === 'contract') {
      await tx.contract.update({ where: { id: link.targetId }, data: signed });
      return;
    }
    if (link.scope === 'change_order') {
      const c = await tx.changeOrder.findUniqueOrThrow({ where: { id: link.targetId } });
      const project = await tx.project.findUniqueOrThrow({ where: { id: c.projectId } });
      const task = await tx.task.create({
        data: {
          organizationId,
          projectId: c.projectId,
          clientId: c.clientId,
          title: c.title,
          description: c.description,
          status: 'todo',
          createdBy: c.createdBy,
          ownerUserId: c.createdBy,
        },
      });
      await tx.project.update({
        where: { id: project.id },
        data: {
          budgetAmount: formatCents(toCents(project.budgetAmount ?? '0') + toCents(c.amount)),
          targetEndDate: project.targetEndDate
            ? addDays(project.targetEndDate, c.timelineDays)
            : null,
        },
      });
      await tx.changeOrder.update({
        where: { id: c.id },
        data: { status: 'approved', decidedAt: s.signedAt, taskId: task.id },
      });
      return;
    }

    const proposal = await tx.proposal.update({
      where: { id: link.targetId },
      data: {
        status: 'accepted',
        acceptedAt: s.signedAt,
        acceptedByName: s.signerName,
        acceptedByEmail: s.signerEmail,
        acceptedIp: s.ipAddress,
      },
    });
    await tx.client.updateMany({
      where: { id: proposal.clientId, status: 'onboarding' },
      data: { status: 'active' },
    });
    const flow = await tx.proposalFlow.findFirst({
      where: { organizationId, proposalId: proposal.id },
    });
    if (!flow) return;
    const deposit = depositFor(proposal.total, flow.depositPercent);
    if (deposit > 0n) {
      await tx.deposit.create({
        data: {
          organizationId,
          proposalId: proposal.id,
          clientId: proposal.clientId,
          amount: formatCents(deposit),
          currency: proposal.currency,
        },
      });
    }
    if (flow.contractBody) {
      const contract = await tx.contract.create({
        data: {
          ...signed,
          organizationId,
          number: await salesNumber(tx, organizationId, 'contract', 'CTR'),
          title: proposal.title,
          clientId: proposal.clientId,
          proposalId: proposal.id,
          value: proposal.total,
          currency: proposal.currency,
          startDate: s.signedAt,
          body: flow.contractBody,
          terms: proposal.terms,
          currentVersion: 1,
          sentAt: proposal.sentAt,
          createdBy: proposal.createdBy,
        },
        include: { client: { select: { id: true, name: true } } },
      });
      await tx.contractVersion.create({
        data: {
          organizationId,
          contractId: contract.id,
          version: 1,
          snapshot: asJson(await contractDocument(tx, contract)),
          changeSummary: `Signed with proposal ${proposal.number}`,
        },
      });
      await tx.proposalFlow.update({ where: { id: flow.id }, data: { contractId: contract.id } });
    }
    if (flow.leadId) {
      const lead = await tx.lead.findFirst({ where: { id: flow.leadId, organizationId } });
      const won = await tx.pipelineStage.findFirst({
        where: { organizationId, isWon: true },
        orderBy: { sortOrder: 'asc' },
      });
      if (lead && !lead.convertedAt) {
        await tx.lead.update({
          where: { id: lead.id },
          data: {
            qualifiedAt: lead.qualifiedAt ?? s.signedAt,
            convertedAt: s.signedAt,
            convertedBy: proposal.createdBy,
            convertedClientId: proposal.clientId,
            prospectingStage: 'converted',
            ...(won ? { stageId: won.id } : {}),
          },
        });
        if (won && won.id !== lead.stageId) {
          await tx.leadStageHistory.create({
            data: {
              organizationId,
              leadId: lead.id,
              fromStageId: lead.stageId,
              toStageId: won.id,
              source: 'proposal',
              note: `Proposal ${proposal.number} signed`,
            },
          });
        }
        await recordActivity(tx, {
          organizationId,
          leadId: lead.id,
          type: 'proposal',
          title: `Proposal ${proposal.number} signed`,
          actorType: 'system',
        });
      }
    }
  }

  async decline(
    rawToken: string | undefined,
    reason: string | null | undefined,
    meta: RequestMeta,
  ) {
    const { orgId, link } = await this.resolve(rawToken);
    return withTenant(this.db, orgId, async (tx) => {
      const fresh = await this.locked(tx, link);
      if ((await this.state(tx, fresh)) !== 'open')
        throw new ConflictError('This document is no longer open.');
      const now = new Date();
      const note = reason ?? null;
      if (link.scope === 'proposal') {
        await tx.proposal.update({
          where: { id: link.targetId },
          data: { status: 'rejected', rejectedAt: now, rejectedReason: note },
        });
      } else if (link.scope === 'contract') {
        await tx.contract.update({
          where: { id: link.targetId },
          data: {
            status: 'cancelled',
            terminatedAt: now,
            terminationReason: (note ?? 'Declined by client').slice(0, 300),
          },
        });
      } else {
        await tx.changeOrder.update({
          where: { id: link.targetId },
          data: { status: 'rejected', decidedAt: now, decisionNote: note },
        });
      }
      await this.closeLinks(tx, link, now);
      await this.audit.record(tx, {
        organizationId: orgId,
        actorType: 'system',
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: `${link.scope}.declined`,
        resourceType: link.scope,
        resourceId: link.targetId,
      });
      return { declined: true };
    });
  }

  async pay(rawToken: string | undefined, meta: RequestMeta) {
    const { orgId, link, canPay } = await this.resolve(rawToken);
    const { payable, gateway } = await withTenant(this.db, orgId, async (tx) => ({
      payable: await this.payable(tx, link),
      gateway: canPay ? await this.gateway(tx, orgId) : null,
    }));
    if (!payable || payable.paid) throw new ConflictError('There is nothing to pay on this link.');
    if (!gateway)
      throw new ConflictError(
        'Online payment is not available. Please follow the payment instructions.',
      );
    const checkout = await this.gateways.startCheckout(
      orgId,
      gateway.id,
      payable.target,
      null,
      meta,
    );
    return { checkoutUrl: checkout.checkoutUrl };
  }
}
