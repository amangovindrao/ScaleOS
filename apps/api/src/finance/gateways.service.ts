import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DatabaseClient, Prisma, TenantTransaction } from '@scaleon/database';
import { withPlatformAccess } from '@scaleon/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleon/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import { CredentialCryptoService } from '../integrations/credential-crypto';
import {
  formatCents,
  invoiceBalance,
  invoiceStatusFromBalance,
  toCents,
  verifyGatewayWebhookSignature,
} from './finance-logic';
import {
  auditFinance,
  ensureFinanceSettings,
  findInvoiceOrThrow,
  logInvoiceEvent,
  nextDocumentNumber,
  withFinanceTenant,
} from './finance-shared';

type ProviderKey = 'razorpay' | 'stripe' | 'payu' | 'phonepe' | 'generic';

const PROVIDER_REQUIRED_FIELDS: Record<ProviderKey, readonly string[]> = {
  razorpay: ['keyId', 'keySecret', 'webhookSecret'],
  stripe: ['secretKey', 'webhookSecret'],
  payu: ['merchantKey', 'merchantSalt', 'webhookSecret'],
  phonepe: ['merchantId', 'saltKey', 'webhookSecret'],
  generic: ['webhookSecret'],
};

const PROVIDER_SIGNATURE_HEADERS: Record<ProviderKey, string> = {
  razorpay: 'x-razorpay-signature',
  stripe: 'stripe-signature',
  payu: 'x-webhook-signature',
  phonepe: 'x-webhook-signature',
  generic: 'x-webhook-signature',
};

function assertProvider(value: string): ProviderKey {
  if (!(value in PROVIDER_REQUIRED_FIELDS)) throw new ValidationError(`Unsupported payment gateway: ${value}`);
  return value as ProviderKey;
}

function missingFields(provider: ProviderKey, credentials: Record<string, unknown>): string[] {
  return PROVIDER_REQUIRED_FIELDS[provider].filter(
    (field) => typeof credentials[field] !== 'string' || String(credentials[field]).trim() === '',
  );
}

function describeUnknown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  if (value === null || value === undefined) return 'unknown error';
  try {
    return JSON.stringify(value);
  } catch {
    return 'unknown error';
  }
}

function stringField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | null {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return raw[0] ?? null;
  return typeof raw === 'string' ? raw : null;
}

@Injectable()
export class GatewaysService {
  private readonly crypto = new CredentialCryptoService();

  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    @Inject(PLATFORM_DB_CLIENT) private readonly platform: PlatformDatabaseClient,
    private readonly audit: AuditService,
  ) {}

  async listConnections(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const rows = await tx.financeGatewayConnection.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map(({ credentialsEncrypted: _hidden, ...safe }) => safe);
    });
  }

  async createConnection(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      provider: string;
      displayName: string;
      mode?: 'test' | 'live';
      credentials: Record<string, unknown>;
      config?: Record<string, unknown>;
      isEnabled?: boolean;
    },
  ) {
    const provider = assertProvider(input.provider);
    const missing = missingFields(provider, input.credentials);
    if (missing.length > 0) throw new ValidationError(`Missing gateway credentials: ${missing.join(', ')}`);
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeGatewayConnection.findUnique({
        where: { organizationId_provider: { organizationId: orgId, provider } },
      });
      if (existing) throw new ConflictError('A connection for this gateway already exists');
      const created = await tx.financeGatewayConnection.create({
        data: {
          organizationId: orgId,
          provider,
          displayName: input.displayName,
          mode: input.mode ?? 'test',
          isEnabled: input.isEnabled ?? false,
          status: 'connected',
          credentialsEncrypted: this.crypto.encryptJson(input.credentials),
          config: (input.config ?? {}) as Prisma.InputJsonValue,
          lastVerifiedAt: new Date(),
          createdBy: auth.user.id,
        },
      });
      const { credentialsEncrypted: _hidden, ...safe } = created;
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.gateway.create',
        resourceType: 'finance_gateway_connection',
        resourceId: created.id,
        afterState: safe,
      });
      return safe;
    });
  }

  async updateConnection(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    input: {
      displayName?: string;
      mode?: 'test' | 'live';
      credentials?: Record<string, unknown>;
      config?: Record<string, unknown>;
      isEnabled?: boolean;
    },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeGatewayConnection.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Gateway connection not found');
      const provider = assertProvider(existing.provider);
      let encrypted: string | undefined;
      if (input.credentials) {
        const missing = missingFields(provider, input.credentials);
        if (missing.length > 0) throw new ValidationError(`Missing gateway credentials: ${missing.join(', ')}`);
        encrypted = this.crypto.encryptJson(input.credentials);
      }
      const updated = await tx.financeGatewayConnection.update({
        where: { id },
        data: {
          displayName: input.displayName,
          mode: input.mode,
          credentialsEncrypted: encrypted,
          config: input.config as Prisma.InputJsonValue | undefined,
          isEnabled: input.isEnabled,
          status: input.isEnabled === false ? 'disabled' : 'connected',
          lastVerifiedAt: input.credentials ? new Date() : undefined,
          lastError: input.credentials ? null : undefined,
        },
      });
      const { credentialsEncrypted: _hidden, ...safe } = updated;
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.gateway.update',
        resourceType: 'finance_gateway_connection',
        resourceId: id,
        afterState: safe,
      });
      return safe;
    });
  }

  async deleteConnection(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeGatewayConnection.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Gateway connection not found');
      const transactionCount = await tx.financeTransaction.count({ where: { connectionId: id } });
      if (transactionCount > 0) {
        throw new ConflictError('Disable this gateway instead; it has transaction history');
      }
      await tx.financeWebhookEvent.deleteMany({ where: { connectionId: id } });
      await tx.financeGatewayConnection.delete({ where: { id } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.gateway.delete',
        resourceType: 'finance_gateway_connection',
        resourceId: id,
      });
      return { deleted: true };
    });
  }

  async verifyConnection(auth: AuthContext, meta: RequestMeta | undefined, id: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeGatewayConnection.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Gateway connection not found');
      const provider = assertProvider(existing.provider);
      let credentials: Record<string, unknown>;
      try {
        credentials = this.crypto.decryptJson(existing.credentialsEncrypted);
      } catch {
        await tx.financeGatewayConnection.update({
          where: { id },
          data: { status: 'error', lastError: 'Stored credentials could not be decrypted' },
        });
        throw new ValidationError('Stored credentials could not be decrypted; re-enter them');
      }
      const missing = missingFields(provider, credentials);
      const updated = await tx.financeGatewayConnection.update({
        where: { id },
        data: missing.length === 0
          ? { status: 'connected', lastVerifiedAt: new Date(), lastError: null }
          : { status: 'error', lastError: `Missing fields: ${missing.join(', ')}` },
      });
      const { credentialsEncrypted: _hidden, ...safe } = updated;
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.gateway.verify',
        resourceType: 'finance_gateway_connection',
        resourceId: id,
        afterState: safe,
      });
      if (missing.length > 0) throw new ValidationError(`Missing gateway credentials: ${missing.join(', ')}`);
      return safe;
    });
  }

  async createPaymentOrder(auth: AuthContext, meta: RequestMeta | undefined, connectionId: string, invoiceId: string) {
    const connection = await withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const row = await tx.financeGatewayConnection.findFirst({ where: { id: connectionId, organizationId: orgId } });
      if (!row) throw new NotFoundError('Gateway connection not found');
      if (!row.isEnabled) throw new ConflictError('Payment gateway is disabled');
      if (row.status !== 'connected') throw new ConflictError('Payment gateway is not connected');
      const invoice = await findInvoiceOrThrow(tx, orgId, invoiceId);
      if (!['issued', 'partially_paid', 'overdue'].includes(invoice.status)) {
        throw new ConflictError(`Cannot collect payment for an invoice in status ${invoice.status}`);
      }
      const balance = invoiceBalance({
        total: invoice.total,
        amountPaid: invoice.amountPaid,
        amountCredited: invoice.amountCredited,
      });
      const idempotencyKey = randomUUID();
      const transaction = await tx.financeTransaction.create({
        data: {
          organizationId: orgId,
          connectionId,
          invoiceId,
          provider: row.provider,
          amount: balance.balanceDue,
          currency: invoice.currency,
          status: 'created',
          idempotencyKey,
          createdBy: auth.user.id,
        },
      });
      return { row, invoice, balance, transaction };
    });
    const provider = assertProvider(connection.row.provider);
    const credentials = this.crypto.decryptJson(connection.row.credentialsEncrypted);
    let providerOrderId: string | null = null;
    let checkout: Record<string, unknown>;
    try {
      if (provider === 'razorpay') {
        const auth0 = Buffer.from(`${String(credentials.keyId)}:${String(credentials.keySecret)}`).toString('base64');
        const response = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: { Authorization: `Basic ${auth0}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(toCents(connection.balance.balanceDue)),
            currency: connection.invoice.currency,
            receipt: connection.transaction.idempotencyKey.slice(0, 40),
            notes: { invoiceId: connection.invoice.id, organizationId: connection.invoice.organizationId },
          }),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          throw new Error(`Razorpay order creation failed (${response.status}): ${describeUnknown(data.error)}`);
        }
        providerOrderId = stringField(data.id);
        checkout = { provider: 'razorpay', orderId: providerOrderId, keyId: credentials.keyId, amount: Number(toCents(connection.balance.balanceDue)), currency: connection.invoice.currency };
      } else if (provider === 'stripe') {
        const config = (connection.row.config ?? {}) as Record<string, unknown>;
        const returnUrl = typeof config.returnUrl === 'string' ? config.returnUrl : 'https://example.invalid';
        const form = new URLSearchParams({
          mode: 'payment',
          success_url: returnUrl,
          cancel_url: returnUrl,
          'line_items[0][price_data][currency]': connection.invoice.currency.toLowerCase(),
          'line_items[0][price_data][product_data][name]': `Invoice ${connection.invoice.invoiceNumber}`,
          'line_items[0][price_data][unit_amount]': String(toCents(connection.balance.balanceDue)),
          'line_items[0][quantity]': '1',
          'metadata[invoiceId]': connection.invoice.id,
          'metadata[organizationId]': connection.invoice.organizationId,
          'metadata[transactionId]': connection.transaction.id,
        });
        const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${String(credentials.secretKey)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          throw new Error(`Stripe checkout creation failed (${response.status}): ${describeUnknown(data.error)}`);
        }
        providerOrderId = stringField(data.id);
        checkout = { provider: 'stripe', checkoutUrl: data.url, sessionId: providerOrderId };
      } else {
        throw new ValidationError(`Payment collection is not implemented for ${provider}; use manual payments`);
      }
      await withFinanceTenant(this.db, auth, async (tx) => {
        await tx.financeTransaction.update({
          where: { id: connection.transaction.id },
          data: { status: 'pending', providerOrderId },
        });
        await auditFinance(this.audit, tx, auth, meta, {
          action: 'finance.gateway.payment_order',
          resourceType: 'finance_transaction',
          resourceId: connection.transaction.id,
          afterState: { providerOrderId, status: 'pending' },
        });
      });
      return { transactionId: connection.transaction.id, amount: connection.balance.balanceDue, ...checkout };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gateway request failed';
      await withFinanceTenant(this.db, auth, async (tx) => {
        await tx.financeTransaction.update({
          where: { id: connection.transaction.id },
          data: { status: 'failed', errorMessage: message },
        });
      });
      throw error;
    }
  }

  async listTransactions(auth: AuthContext, connectionId?: string) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeTransaction.findMany({
        where: { organizationId: orgId, ...(connectionId ? { connectionId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  async listWebhookEvents(auth: AuthContext, connectionId?: string) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeWebhookEvent.findMany({
        where: { organizationId: orgId, ...(connectionId ? { connectionId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  /** Handles an inbound gateway webhook. Idempotent per (connection, event id). */
  async processWebhook(
    connectionId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string,
    parsedBody: unknown,
  ) {
    const connection = await withPlatformAccess(this.platform, (tx) =>
      tx.financeGatewayConnection.findUnique({ where: { id: connectionId } }),
    );
    if (!connection) throw new NotFoundError('Gateway connection not found');
    const provider = assertProvider(connection.provider);
    const credentials = this.crypto.decryptJson(connection.credentialsEncrypted);
    const secret = typeof credentials.webhookSecret === 'string' ? credentials.webhookSecret : '';
    const signature = headerValue(headers, PROVIDER_SIGNATURE_HEADERS[provider]);
    const verified =
      provider === 'stripe'
        ? verifyStripeSignature(secret, rawBody, signature)
        : verifyGatewayWebhookSignature({ secret, payload: rawBody, signature: signature ?? '' });

    const body = (parsedBody && typeof parsedBody === 'object' ? parsedBody : {}) as Record<string, unknown>;
    const eventId = extractEventId(provider, body) ?? randomUUID();
    const eventType = extractEventType(provider, body);
    const organizationId = connection.organizationId;

    return withFinanceTenant(this.db, { organizationId } as unknown as AuthContext, async (tx, orgId) => {
      const existing = await tx.financeWebhookEvent.findUnique({
        where: { connectionId_eventId: { connectionId, eventId } },
      });
      if (existing) {
        return { status: 'duplicate', eventId, webhookStatus: existing.status };
      }
      const stored = await tx.financeWebhookEvent.create({
        data: {
          organizationId: orgId,
          connectionId,
          provider,
          eventId,
          eventType,
          signatureVerified: verified,
          status: verified ? 'received' : 'invalid_signature',
          payload: body as Prisma.InputJsonValue,
        },
      });
      if (!verified) return { status: 'rejected', eventId, webhookStatus: stored.status };

      try {
        const outcome = await this.applyWebhookEvent(tx, orgId, connection, eventType, body);
        await tx.financeWebhookEvent.update({
          where: { id: stored.id },
          data: {
            status: outcome.processed ? 'processed' : 'ignored',
            processedAt: new Date(),
            errorMessage: outcome.detail,
          },
        });
        return { status: outcome.processed ? 'processed' : 'ignored', eventId, detail: outcome.detail };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Webhook processing failed';
        await tx.financeWebhookEvent.update({
          where: { id: stored.id },
          data: { status: 'failed', processedAt: new Date(), errorMessage: message },
        });
        return { status: 'failed', eventId, detail: message };
      }
    });
  }

  private async applyWebhookEvent(
    tx: TenantTransaction,
    orgId: string,
    connection: { id: string; provider: string },
    eventType: string,
    body: Record<string, unknown>,
  ): Promise<{ processed: boolean; detail?: string }> {
    const payment = extractPaymentOutcome(connection.provider, eventType, body);
    if (!payment) return { processed: false, detail: `Event ${eventType} does not change payment state` };
    const invoiceId = payment.invoiceId;
    if (!invoiceId) return { processed: false, detail: 'Payment event has no invoice reference' };

    const transaction = payment.transactionId
      ? await tx.financeTransaction.findFirst({ where: { id: payment.transactionId, organizationId: orgId } })
      : payment.providerOrderId
        ? await tx.financeTransaction.findFirst({
            where: { organizationId: orgId, providerOrderId: payment.providerOrderId },
          })
        : null;
    if (transaction) {
      if (transaction.status === 'succeeded' || transaction.status === 'refunded') {
        return { processed: false, detail: 'Transaction already finalised' };
      }
      if (!payment.captured) {
        await tx.financeTransaction.update({
          where: { id: transaction.id },
          data: { status: 'failed', errorCode: payment.failureCode, errorMessage: payment.failureMessage },
        });
        return { processed: true, detail: 'Recorded failed gateway payment' };
      }
      if (payment.providerTransactionId) {
        const duplicate = await tx.financePayment.findFirst({
          where: {
            organizationId: orgId,
            providerTransactionId: payment.providerTransactionId,
            connectionId: connection.id,
          },
        });
        if (duplicate) return { processed: false, detail: 'Payment already recorded' };
      }
      const invoice = await findInvoiceOrThrow(tx, orgId, invoiceId);
      const amount = toCents(payment.amount);
      const balance = invoiceBalance({
        total: invoice.total,
        amountPaid: invoice.amountPaid,
        amountCredited: invoice.amountCredited,
      });
      if (!['issued', 'partially_paid', 'overdue'].includes(invoice.status)) {
        throw new ConflictError(`Invoice is ${invoice.status} and cannot accept gateway payments`);
      }
      if (amount > toCents(balance.balanceDue)) {
        throw new ValidationError('Gateway payment exceeds the outstanding invoice balance');
      }
      const settings = await ensureFinanceSettings(tx, orgId);
      const receiptNumber = await nextDocumentNumber(tx, orgId, 'receipt');
      const recorded = await tx.financePayment.create({
        data: {
          organizationId: orgId,
          receiptNumber,
          invoiceId: invoice.id,
          clientId: invoice.clientId,
          projectId: invoice.projectId,
          amount: formatCents(amount),
          currency: payment.currency ?? invoice.currency ?? settings.baseCurrency,
          method: 'payment_gateway',
          methodLabel: connection.provider,
          referenceNumber: payment.providerTransactionId ?? payment.providerOrderId ?? null,
          paymentDate: new Date(),
          status: 'recorded',
          source: 'gateway',
          isManualEntry: false,
          connectionId: connection.id,
          providerTransactionId: payment.providerTransactionId ?? null,
          idempotencyKey: `webhook:${connection.id}:${payment.providerTransactionId ?? payment.providerOrderId ?? randomUUID()}`,
          verifiedAt: new Date(),
        },
      });
      const amountPaid = toCents(invoice.amountPaid) + amount;
      const newBalance = invoiceBalance({
        total: invoice.total,
        amountPaid: formatCents(amountPaid),
        amountCredited: invoice.amountCredited,
      });
      const status = invoiceStatusFromBalance({
        total: invoice.total,
        amountPaid: formatCents(amountPaid),
        amountCredited: invoice.amountCredited,
        dueDate: invoice.dueDate,
      });
      await tx.financeInvoice.update({
        where: { id: invoice.id },
        data: {
          amountPaid: formatCents(amountPaid),
          balanceDue: newBalance.balanceDue,
          status,
          paidAt: newBalance.settled ? (invoice.paidAt ?? new Date()) : null,
        },
      });
      await logInvoiceEvent(tx, {
        organizationId: orgId,
        invoiceId: invoice.id,
        eventType: 'gateway_payment_recorded',
        metadata: { paymentId: recorded.id, provider: connection.provider },
      });
      await tx.financeTransaction.update({
        where: { id: transaction.id },
        data: { status: 'succeeded', paymentId: recorded.id, providerTransactionId: payment.providerTransactionId },
      });
      return { processed: true, detail: `Recorded payment ${recorded.receiptNumber}` };
    }
    return { processed: false, detail: 'No matching transaction for gateway event' };
  }
}

function verifyStripeSignature(secret: string, payload: string, header: string | null): boolean {
  if (!secret || !header) return false;
  const parts = header.split(',').map((part) => part.trim().split('='));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value ?? '');
  if (!timestamp || signatures.length === 0) return false;
  return signatures.some((signature) =>
    verifyGatewayWebhookSignature({
      secret,
      payload,
      signature,
      timestamp,
      toleranceSeconds: 300,
    }),
  );
}

function extractEventId(provider: string, body: Record<string, unknown>): string | null {
  if (provider === 'razorpay') {
    const header = typeof body.id === 'string' ? body.id : null;
    return header;
  }
  if (provider === 'stripe') return typeof body.id === 'string' ? body.id : null;
  return typeof body.eventId === 'string' ? body.eventId : typeof body.id === 'string' ? body.id : null;
}

function extractEventType(provider: string, body: Record<string, unknown>): string {
  if (provider === 'razorpay') return typeof body.event === 'string' ? body.event : 'unknown';
  if (provider === 'stripe') return typeof body.type === 'string' ? body.type : 'unknown';
  return typeof body.eventType === 'string' ? body.eventType : typeof body.type === 'string' ? body.type : 'unknown';
}

interface NormalizedPaymentOutcome {
  captured: boolean;
  invoiceId: string | null;
  transactionId: string | null;
  providerOrderId: string | null;
  providerTransactionId: string | null;
  amount: string;
  currency: string | null;
  failureCode: string | null;
  failureMessage: string | null;
}

function extractPaymentOutcome(
  provider: string,
  eventType: string,
  body: Record<string, unknown>,
): NormalizedPaymentOutcome | null {
  if (provider === 'razorpay') {
    const entity = body.payload as Record<string, Record<string, Record<string, unknown>> | undefined> | undefined;
    const payment = entity?.payment?.entity;
    if (!payment) return null;
    const notes = (payment.notes ?? {}) as Record<string, unknown>;
    const captured = /captured|authorized/i.test(eventType);
    const failed = /failed/i.test(eventType);
    if (!captured && !failed) return null;
    const amountPaise = typeof payment.amount === 'number' ? payment.amount : 0;
    return {
      captured,
      invoiceId: typeof notes.invoiceId === 'string' ? notes.invoiceId : null,
      transactionId: typeof notes.transactionId === 'string' ? notes.transactionId : null,
      providerOrderId: typeof payment.order_id === 'string' ? payment.order_id : null,
      providerTransactionId: typeof payment.id === 'string' ? payment.id : null,
      amount: formatCents(BigInt(Math.round(amountPaise))),
      currency: typeof payment.currency === 'string' ? payment.currency : null,
      failureCode: typeof payment.error_code === 'string' ? payment.error_code : null,
      failureMessage: typeof payment.error_description === 'string' ? payment.error_description : null,
    };
  }
  if (provider === 'stripe') {
    const data = body.data as Record<string, unknown> | undefined;
    const object = data?.object as Record<string, unknown> | undefined;
    if (!object) return null;
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const captured = eventType === 'checkout.session.completed' || eventType === 'payment_intent.succeeded';
    const failed = eventType === 'payment_intent.payment_failed' || eventType === 'checkout.session.async_payment_failed';
    if (!captured && !failed) return null;
    const amountTotal = typeof object.amount_total === 'number' ? object.amount_total : typeof object.amount_received === 'number' ? object.amount_received : typeof object.amount === 'number' ? object.amount : 0;
    return {
      captured,
      invoiceId: typeof metadata.invoiceId === 'string' ? metadata.invoiceId : null,
      transactionId: typeof metadata.transactionId === 'string' ? metadata.transactionId : null,
      providerOrderId: typeof object.id === 'string' ? object.id : null,
      providerTransactionId: typeof object.payment_intent === 'string' ? object.payment_intent : typeof object.id === 'string' ? object.id : null,
      amount: formatCents(BigInt(Math.round(amountTotal))),
      currency: typeof object.currency === 'string' ? object.currency.toUpperCase() : null,
      failureCode: null,
      failureMessage: typeof object.failure_message === 'string' ? object.failure_message : null,
    };
  }
  const captured = /success|paid|captured|completed/i.test(eventType);
  const failed = /fail/i.test(eventType);
  if (!captured && !failed) return null;
  const amount = typeof body.amount === 'string' || typeof body.amount === 'number' ? body.amount : '0';
  return {
    captured,
    invoiceId: typeof body.invoiceId === 'string' ? body.invoiceId : null,
    transactionId: typeof body.transactionId === 'string' ? body.transactionId : null,
    providerOrderId: typeof body.orderId === 'string' ? body.orderId : null,
    providerTransactionId: typeof body.paymentId === 'string' ? body.paymentId : null,
    amount: formatCents(toCents(amount)),
    currency: typeof body.currency === 'string' ? body.currency.toUpperCase() : null,
    failureCode: typeof body.errorCode === 'string' ? body.errorCode : null,
    failureMessage: typeof body.errorMessage === 'string' ? body.errorMessage : null,
  };
}
