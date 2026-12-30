import {
  withTenant,
  withPlatformAccess,
  type PlatformClient,
  type TenantContextClient,
  type TenantTransaction,
} from '../tenant';
import {
  buildInvoiceDocument,
  clientLinkUrl,
  clientRecipient,
  createClientLink,
  documentHash,
  fixed2,
  type PrintableDocument,
} from './documents';
import { renderPdf } from './pdf';

/**
 * Durable jobs stored in `background_jobs`. A job is inserted in the same transaction as the change
 * that causes it, so it exists exactly once. The worker claims due jobs with SKIP LOCKED.
 * Payloads hold ids only: recipients and links are resolved when the job runs.
 */
export const JOB_QUEUE = 'flow';
export const DEFAULT_REMINDER_OFFSETS = [-3, 0, 3, 7, 14];
const DAY = 86_400_000;
const STALE_MS = 10 * 60_000;
const OPEN = ['issued', 'partially_paid', 'overdue'] as const;

export type FlowJob =
  | { name: 'email.client_link'; payload: { linkId: string } }
  | { name: 'email.reminder'; payload: { reminderId: string } }
  | { name: 'email.signed'; payload: { signatureId: string } }
  | { name: 'pdf.render'; payload: { scope: 'invoice' | 'signature'; targetId: string } };

export async function enqueueJob(
  tx: TenantTransaction,
  organizationId: string,
  key: string,
  job: FlowJob,
): Promise<boolean> {
  const result = await tx.backgroundJob.createMany({
    data: [
      {
        organizationId,
        queueName: JOB_QUEUE,
        jobName: job.name,
        idempotencyKey: `${organizationId}:${key}`,
        payload: job.payload,
        scheduledAt: new Date(),
      },
    ],
    skipDuplicates: true,
  });
  return result.count === 1;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
  attachment?: { fileName: string; content: Buffer };
}

export type Mailer = (email: OutgoingEmail) => Promise<void>;

export class PermanentJobError extends Error {}
/** The provider may have accepted the email even though no success came back. */
export class UncertainDeliveryError extends Error {}
/** The provider already accepted an earlier attempt of this job. */
export class AlreadyDeliveredError extends Error {}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function composeEmail(
  to: string,
  subject: string,
  paragraphs: string[],
  idempotencyKey: string,
  action?: { label: string; url: string },
): OutgoingEmail {
  const text = [...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : [])].join('\n\n');
  const html =
    paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('') +
    (action ? `<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>` : '');
  return { to, subject: subject.replace(/[\r\n]+/g, ' '), text, html, idempotencyKey };
}

/** Returns null when no provider is configured. */
export function resendMailer(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  const key = env[['RESEND', 'API', 'KEY'].join('_')];
  const from = env.EMAIL_FROM;
  if (env.EMAIL_PROVIDER !== 'resend' || !key || !from) return null;
  return async (email) => {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.idempotencyKey.slice(0, 256),
      },
      body: JSON.stringify({
        from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        ...(email.attachment
          ? {
              attachments: [
                {
                  filename: email.attachment.fileName,
                  content: email.attachment.content.toString('base64'),
                },
              ],
            }
          : {}),
      }),
    }).catch(() => {
      throw new UncertainDeliveryError('email_provider_unreachable');
    });
    if (response.ok) return;
    if (response.status === 409) {
      const body = (await response.json().catch(() => ({}))) as { name?: string };
      if (body.name === 'invalid_idempotent_request')
        throw new AlreadyDeliveredError('email_already_sent');
    }
    if (response.status === 400 || response.status === 422) {
      throw new PermanentJobError(`email_rejected_${response.status}`);
    }
    throw new Error(`email_provider_${response.status}`);
  };
}

export function backoffMs(attempt: number): number {
  return Math.min(60 * 60_000, 30_000 * 2 ** Math.max(0, attempt - 1));
}

export interface JobDeps {
  /** Cross-workspace client, used only to claim jobs and find workspaces with reminders on. */
  platform: PlatformClient;
  /** Tenant client used to run each job. */
  app: TenantContextClient;
  mailer: Mailer | null;
  webUrl: string;
  now?: () => Date;
  /** Restricts a run to one workspace (tests). */
  onlyOrganizationId?: string;
}

const fileNameFor = (doc: PrintableDocument) => `${doc.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;

async function storePdf(
  tx: TenantTransaction,
  organizationId: string,
  scope: string,
  targetId: string,
) {
  let doc: PrintableDocument;
  let footer: string | undefined;
  if (scope === 'signature') {
    const record = await tx.signatureRecord.findFirst({ where: { id: targetId, organizationId } });
    if (!record) throw new PermanentJobError('signature_missing');
    doc = record.snapshot as unknown as PrintableDocument;
    footer = `Signed electronically by ${record.signerName} (${record.signerEmail}) on ${record.signedAt.toISOString()} from IP ${record.ipAddress ?? 'unknown'}. Verified by one-time code. Document SHA-256: ${record.documentHash}`;
  } else {
    doc = await buildInvoiceDocument(tx, organizationId, targetId);
  }
  const contentHash = documentHash({ doc, footer: footer ?? null });
  const existing = await tx.generatedDocument.findFirst({
    where: { organizationId, scope, targetId, contentHash },
  });
  if (existing) return { fileName: existing.fileName, content: Buffer.from(existing.content) };
  const content = renderPdf(doc, footer);
  const fileName = fileNameFor(doc);
  await tx.generatedDocument.createMany({
    data: [
      { organizationId, scope, targetId, fileName, contentHash, content: new Uint8Array(content) },
    ],
    skipDuplicates: true,
  });
  return { fileName, content };
}

/** Mints a fresh link for delivery, so the raw token never sits in the job table. */
async function deliveryLink(
  tx: TenantTransaction,
  organizationId: string,
  source: {
    scope: string;
    targetId: string;
    clientId: string;
    recipientEmail: string;
    snapshot: unknown;
    expiresAt: Date;
    createdBy: string | null;
  },
) {
  return createClientLink(tx, {
    organizationId,
    scope: source.scope as 'invoice',
    targetId: source.targetId,
    clientId: source.clientId,
    recipientEmail: source.recipientEmail,
    document: source.snapshot as PrintableDocument,
    expiresAt: source.expiresAt,
    createdBy: source.createdBy,
  });
}

interface Prepared {
  email?: OutgoingEmail;
  done?: (tx: TenantTransaction) => Promise<void>;
  /** Undo side effects of preparation when sending fails. */
  undo?: (tx: TenantTransaction) => Promise<void>;
}

async function prepare(
  tx: TenantTransaction,
  deps: JobDeps,
  organizationId: string,
  job: FlowJob,
  key: string,
): Promise<Prepared> {
  const now = deps.now?.() ?? new Date();
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });
  if (org?.status !== 'active') return {};

  if (job.name === 'pdf.render') {
    await storePdf(tx, organizationId, job.payload.scope, job.payload.targetId);
    return {};
  }
  if (!deps.mailer) throw new Error('email_not_configured');

  if (job.name === 'email.client_link') {
    // Wait for a concurrent revoke, then read the link again.
    const seen = await tx.clientLink.findFirst({
      where: { id: job.payload.linkId, organizationId },
    });
    if (seen) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${seen.scope}:${seen.targetId}`}, 0))`;
    }
    const link = await tx.clientLink.findFirst({
      where: { id: job.payload.linkId, organizationId },
    });
    if (!link || link.revokedAt || link.usedAt || link.expiresAt <= now) return {};
    const doc = link.snapshot as unknown as PrintableDocument;
    const fresh = await deliveryLink(tx, organizationId, link);
    const verb = link.scope === 'invoice' ? 'View invoice' : 'Review and sign';
    return {
      email: composeEmail(
        link.recipientEmail,
        `${doc.heading} ${doc.number} from ${doc.from}`,
        [
          `${doc.from} sent you "${doc.title}".`,
          `This private link expires on ${link.expiresAt.toISOString().slice(0, 10)}.`,
        ],
        key,
        { label: verb, url: clientLinkUrl(deps.webUrl, fresh.token) },
      ),
      undo: async (t) => {
        await t.clientLink.update({
          where: { id: fresh.link.id },
          data: { revokedAt: new Date() },
        });
      },
    };
  }

  if (job.name === 'email.signed') {
    const record = await tx.signatureRecord.findFirst({
      where: { id: job.payload.signatureId, organizationId },
    });
    if (!record) throw new PermanentJobError('signature_missing');
    const doc = record.snapshot as unknown as PrintableDocument;
    const attachment = await storePdf(tx, organizationId, 'signature', record.id);
    return {
      email: {
        ...composeEmail(
          record.signerEmail,
          `Signed: ${doc.title}`,
          [
            `Thank you. Your signature on "${doc.title}" was recorded on ${record.signedAt.toISOString()}.`,
            `Document fingerprint (SHA-256): ${record.documentHash}`,
          ],
          key,
        ),
        attachment,
      },
    };
  }

  if (job.name === 'email.reminder') {
    const reminder = await tx.invoiceReminder.findFirst({
      where: { id: job.payload.reminderId, organizationId },
    });
    if (!reminder) throw new PermanentJobError('reminder_missing');
    if (reminder.status !== 'queued') return {};
    const mark = (status: string) => async (t: TenantTransaction) => {
      await t.invoiceReminder.update({
        where: { id: reminder.id },
        data: { status, sentAt: status === 'sent' ? new Date() : null },
      });
    };
    const invoice = await tx.financeInvoice.findFirst({
      where: { id: reminder.invoiceId, organizationId },
    });
    if (!invoice?.clientId || !(OPEN as readonly string[]).includes(invoice.status)) {
      await mark('skipped')(tx);
      return {};
    }
    const recipient = await clientRecipient(tx, organizationId, invoice.clientId);
    if (!recipient.email) {
      await mark('skipped')(tx);
      return {};
    }
    const doc = await buildInvoiceDocument(tx, organizationId, invoice.id);
    const fresh = await createClientLink(tx, {
      organizationId,
      scope: 'invoice',
      targetId: invoice.id,
      clientId: invoice.clientId,
      recipientEmail: recipient.email,
      document: doc,
      expiresAt: new Date(now.getTime() + 30 * DAY),
      createdBy: null,
    });
    const due = invoice.dueDate.toISOString().slice(0, 10);
    const late = invoice.dueDate.getTime() + DAY <= now.getTime();
    return {
      email: composeEmail(
        recipient.email,
        `${late ? 'Overdue' : 'Reminder'}: invoice ${invoice.invoiceNumber} from ${doc.from}`,
        [
          `Invoice ${invoice.invoiceNumber} has ${invoice.currency} ${fixed2(invoice.balanceDue)} outstanding. It ${late ? 'was' : 'is'} due on ${due}.`,
          'If you have already paid, please ignore this message.',
        ],
        key,
        { label: 'View invoice', url: clientLinkUrl(deps.webUrl, fresh.token) },
      ),
      done: mark('sent'),
      undo: async (t) => {
        await t.clientLink.update({
          where: { id: fresh.link.id },
          data: { revokedAt: new Date() },
        });
      },
    };
  }
  throw new PermanentJobError('unknown_job');
}

/** Queues one reminder. Returns false when that reminder already exists. */
export async function queueReminder(
  tx: TenantTransaction,
  organizationId: string,
  invoiceId: string,
  reminderKey: string,
  kind: 'auto' | 'manual',
): Promise<boolean> {
  const created = await tx.invoiceReminder.createMany({
    data: [{ organizationId, invoiceId, reminderKey, kind }],
    skipDuplicates: true,
  });
  if (created.count === 0) return false;
  const reminder = await tx.invoiceReminder.findFirstOrThrow({
    where: { organizationId, invoiceId, reminderKey },
  });
  await enqueueJob(tx, organizationId, `reminder:${reminder.id}`, {
    name: 'email.reminder',
    payload: { reminderId: reminder.id },
  });
  return true;
}

/** The latest offset that has been reached, so a paused worker never sends a burst of old ones. */
export function dueOffset(offsets: readonly number[], daysFromDue: number): number | null {
  const reached = offsets.filter((o) => o <= daysFromDue).sort((a, b) => b - a)[0];
  return reached === undefined || daysFromDue - reached > 2 ? null : reached;
}

export async function scheduleReminders(deps: JobDeps): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const profiles = await withPlatformAccess(deps.platform, (tx) =>
    tx.taxProfile.findMany({
      where: {
        remindersEnabled: true,
        ...(deps.onlyOrganizationId ? { organizationId: deps.onlyOrganizationId } : {}),
      },
      select: { organizationId: true, reminderOffsets: true },
    }),
  );
  let queued = 0;
  for (const profile of profiles) {
    const offsets = (Array.isArray(profile.reminderOffsets) ? profile.reminderOffsets : []).filter(
      (o): o is number => typeof o === 'number',
    );
    if (offsets.length === 0) continue;
    queued += await withTenant(deps.app, profile.organizationId, async (tx) => {
      const invoices = await tx.financeInvoice.findMany({
        where: {
          organizationId: profile.organizationId,
          status: { in: [...OPEN] },
          dueDate: {
            gte: new Date(today - (Math.max(...offsets) + 2) * DAY),
            lte: new Date(today - Math.min(...offsets) * DAY),
          },
        },
        select: { id: true, dueDate: true },
      });
      let count = 0;
      for (const invoice of invoices) {
        const offset = dueOffset(offsets, Math.round((today - invoice.dueDate.getTime()) / DAY));
        if (
          offset !== null &&
          (await queueReminder(tx, profile.organizationId, invoice.id, `auto:${offset}`, 'auto'))
        ) {
          count += 1;
        }
      }
      return count;
    });
  }
  return queued;
}

interface ClaimedJob {
  id: string;
  organization_id: string;
  job_name: string;
  idempotency_key: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

function claim(deps: JobDeps, limit: number): Promise<ClaimedJob[]> {
  const now = deps.now?.() ?? new Date();
  const stale = new Date(now.getTime() - STALE_MS);
  const only = deps.onlyOrganizationId ?? null;
  return withPlatformAccess(
    deps.platform,
    (tx) => tx.$queryRaw<ClaimedJob[]>`
      UPDATE background_jobs SET status = 'active', attempts = attempts + 1, started_at = ${now}, updated_at = now()
      WHERE id IN (
        SELECT id FROM background_jobs
        WHERE queue_name = ${JOB_QUEUE}
          AND (${only}::uuid IS NULL OR organization_id = ${only}::uuid)
          AND ((status IN ('queued', 'failed') AND scheduled_at <= ${now})
            OR (status = 'active' AND started_at < ${stale}))
        ORDER BY scheduled_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
      RETURNING id, organization_id, job_name, idempotency_key, payload, attempts, max_attempts`,
  );
}

/** Error text is limited to short codes; provider or database messages may hold personal data. */
function errorCode(error: unknown): string {
  if (error instanceof Error && /^[a-z0-9_]{3,60}$/.test(error.message)) return error.message;
  return error instanceof Error ? error.name : 'unknown_error';
}

export async function runDueJobs(deps: JobDeps, limit = 10) {
  const jobs = await claim(deps, limit);
  const summary = { completed: 0, retried: 0, dead: 0 };
  for (const job of jobs) {
    const org = job.organization_id;
    const flowJob = { name: job.job_name, payload: job.payload } as FlowJob;
    let prepared: Prepared = {};
    try {
      prepared = await withTenant(deps.app, org, (tx) =>
        prepare(tx, deps, org, flowJob, job.idempotency_key),
      );
      let earlier = false;
      if (prepared.email && deps.mailer) {
        await deps.mailer(prepared.email).catch((error: unknown) => {
          if (!(error instanceof AlreadyDeliveredError)) throw error;
          earlier = true;
        });
      }
      await withTenant(deps.app, org, async (tx) => {
        if (earlier) await prepared.undo?.(tx);
        await prepared.done?.(tx);
        await tx.backgroundJob.update({
          where: { id: job.id },
          data: { status: 'completed', finishedAt: new Date(), lastError: null },
        });
      });
      summary.completed += 1;
    } catch (error) {
      const dead = error instanceof PermanentJobError || job.attempts >= job.max_attempts;
      const now = deps.now?.() ?? new Date();
      await withTenant(deps.app, org, async (tx) => {
        // Keep the link alive when the email carrying it may have gone out.
        if (!(error instanceof UncertainDeliveryError)) await prepared.undo?.(tx);
        if (dead && flowJob.name === 'email.reminder') {
          await tx.invoiceReminder.updateMany({
            where: { id: flowJob.payload.reminderId, organizationId: org, status: 'queued' },
            data: { status: 'failed' },
          });
        }
        await tx.backgroundJob.update({
          where: { id: job.id },
          data: {
            status: dead ? 'dead_letter' : 'failed',
            lastError: errorCode(error),
            scheduledAt: new Date(now.getTime() + backoffMs(job.attempts)),
            finishedAt: dead ? now : null,
          },
        });
      });
      if (dead) summary.dead += 1;
      else summary.retried += 1;
    }
  }
  return summary;
}
