import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseClient, Prisma, TenantTransaction } from '@scaleos/database';
import { withPlatformAccess, withTenant } from '@scaleos/database';
import {
  AppError,
  ConflictError,
  NotFoundError,
  PreconditionFailedError,
  ServiceUnavailableError,
  ValidationError,
} from '@scaleos/shared';
import { getAuthConfig } from '../auth/auth-config';
import { assertDepositTaxReady, lockKey, recalculateInvoice, settleDeposit, workspaceToday } from './tax-store';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT, PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../database/database.service';
import { CredentialCryptoService } from '../integrations/credential-crypto';
import {
  formatCents,
  invoiceBalance,
  toCents,
  verifyGatewayWebhookSignature,
} from './finance-logic';
import {
  auditFinance,
  financeOrgId,
  findInvoiceOrThrow,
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
  if (!Object.hasOwn(PROVIDER_REQUIRED_FIELDS, value)) throw new ValidationError(`Unsupported payment gateway: ${value}`);
  return value as ProviderKey;
}

function missingFields(provider: ProviderKey, credentials: Record<string, unknown>): string[] {
  return PROVIDER_REQUIRED_FIELDS[provider].filter(
    (field) => typeof credentials[field] !== 'string' || String(credentials[field]).trim() === '',
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN_STATUSES: readonly string[] = ['issued', 'partially_paid', 'overdue'];

/** Live collection stays off until an operator enables it on the server. */
function assertModeAllowed(mode: string) {
  if (mode === 'live' && process.env.PAYMENTS_ALLOW_LIVE !== 'true') {
    throw new PreconditionFailedError('Only test mode is available for payment gateways.');
  }
}

function assertKeysMatchMode(provider: ProviderKey, mode: string, credentials: Record<string, unknown>) {
  assertModeAllowed(mode);
  const key = stringField(provider === 'razorpay' ? credentials.keyId : credentials.secretKey);
  const expected = provider === 'razorpay' ? `rzp_${mode}_` : provider === 'stripe' ? `_${mode}_` : null;
  if (expected && !(provider === 'razorpay' ? key.startsWith(expected) : /^(sk|rk)_(test|live)_/.test(key) && key.includes(expected))) {
    throw new ValidationError(`This key is not a ${mode} mode key for ${provider}.`);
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
    assertKeysMatchMode(provider, input.mode ?? 'test', input.credentials);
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
      if (input.mode || input.credentials) {
        assertKeysMatchMode(provider, input.mode ?? existing.mode, input.credentials ?? this.crypto.decryptJson(existing.credentialsEncrypted));
      }
      const updated = await tx.financeGatewayConnection.update({
        where: { id },
        data: {
          displayName: input.displayName,
          mode: input.mode,
          credentialsEncrypted: encrypted,
          config: input.config as Prisma.InputJsonValue | undefined,
          isEnabled: input.isEnabled,
          status: (input.isEnabled ?? existing.isEnabled) ? 'connected' : 'disabled',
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
    return this.startCheckout(financeOrgId(auth), connectionId, { invoiceId }, auth.user.id, meta);
  }

  /** Opens a hosted checkout for an invoice balance or a pending deposit. */
  async startCheckout(
    orgId: string,
    connectionId: string,
    target: { invoiceId: string } | { depositId: string },
    actorUserId: string | null,
    meta: RequestMeta | undefined,
  ) {
    const prepared = await withTenant(this.db, orgId, async (tx) => {
      const row = await tx.financeGatewayConnection.findFirst({ where: { id: connectionId, organizationId: orgId } });
      if (!row) throw new NotFoundError('Gateway connection not found');
      if (!row.isEnabled) throw new ConflictError('Payment gateway is disabled');
      if (row.status !== 'connected') throw new ConflictError('Payment gateway is not connected');
      assertModeAllowed(row.mode);
      let amount: string;
      let currency: string;
      let label: string;
      let invoiceId: string | null = null;
      let depositId: string | null = null;
      if ('invoiceId' in target) {
        const invoice = await findInvoiceOrThrow(tx, orgId, target.invoiceId);
        if (!OPEN_STATUSES.includes(invoice.status)) {
          throw new ConflictError(`Cannot collect payment for an invoice in status ${invoice.status}`);
        }
        amount = invoiceBalance(invoice).balanceDue;
        currency = invoice.currency;
        label = `Invoice ${invoice.invoiceNumber}`;
        invoiceId = invoice.id;
      } else {
        const deposit = await tx.deposit.findFirst({ where: { id: target.depositId, organizationId: orgId } });
        if (!deposit) throw new NotFoundError('Deposit not found');
        if (deposit.status !== 'pending') throw new ConflictError(`This deposit is already ${deposit.status}.`);
        await assertDepositTaxReady(tx, orgId, deposit.clientId, await workspaceToday(tx, orgId));
        amount = formatCents(toCents(deposit.amount));
        currency = deposit.currency;
        label = 'Project deposit';
        depositId = deposit.id;
      }
      if (toCents(amount) <= 0n) throw new ConflictError('Nothing is left to pay');
      const transaction = await tx.financeTransaction.create({
        data: {
          organizationId: orgId,
          connectionId,
          invoiceId,
          provider: row.provider,
          amount,
          currency,
          status: 'created',
          idempotencyKey: randomUUID(),
          createdBy: actorUserId,
          metadata: depositId ? { depositId } : {},
        },
      });
      return { row, transaction, amount, currency, label };
    });
    const { row, transaction, amount, currency, label } = prepared;
    const provider = assertProvider(row.provider);
    const credentials = this.crypto.decryptJson(row.credentialsEncrypted);
    const config = (row.config ?? {}) as Record<string, unknown>;
    const returnUrl =
      typeof config.returnUrl === 'string' && /^https?:\/\//.test(config.returnUrl)
        ? config.returnUrl
        : `${getAuthConfig().webUrl}/c/paid`;
    const minor = String(toCents(amount));
    try {
      let providerOrderId: string;
      let checkoutUrl: string;
      if (provider === 'razorpay') {
        const basic = Buffer.from(`${String(credentials.keyId)}:${String(credentials.keySecret)}`).toString('base64');
        const response = await fetch('https://api.razorpay.com/v1/payment_links', {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
          headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(minor),
            currency,
            reference_id: transaction.id,
            description: label.slice(0, 200),
            callback_url: returnUrl,
            callback_method: 'get',
            notes: { transactionId: transaction.id },
          }),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) throw new Error(`Razorpay checkout failed (${response.status})`);
        providerOrderId = stringField(data.id);
        checkoutUrl = stringField(data.short_url);
      } else if (provider === 'stripe') {
        const form = new URLSearchParams({
          mode: 'payment',
          success_url: returnUrl,
          cancel_url: returnUrl,
          'line_items[0][price_data][currency]': currency.toLowerCase(),
          'line_items[0][price_data][product_data][name]': label,
          'line_items[0][price_data][unit_amount]': minor,
          'line_items[0][quantity]': '1',
          'metadata[transactionId]': transaction.id,
        });
        const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${String(credentials.secretKey)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Idempotency-Key': transaction.idempotencyKey,
          },
          body: form.toString(),
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) throw new Error(`Stripe checkout failed (${response.status})`);
        providerOrderId = stringField(data.id);
        checkoutUrl = stringField(data.url);
      } else {
        throw new ValidationError(`Payment collection is not implemented for ${provider}; use manual payments`);
      }
      if (!providerOrderId || !checkoutUrl.startsWith('https://')) throw new Error('Gateway returned no checkout');
      await withTenant(this.db, orgId, async (tx) => {
        await tx.financeTransaction.update({ where: { id: transaction.id }, data: { status: 'pending', providerOrderId } });
        await this.audit.record(tx, {
          organizationId: orgId,
          actorType: actorUserId ? 'user' : 'system',
          actorUserId,
          actorIp: meta?.ip ?? null,
          requestId: meta?.requestId ?? null,
          action: 'finance.gateway.payment_order',
          resourceType: 'finance_transaction',
          resourceId: transaction.id,
          afterState: { providerOrderId, status: 'pending' },
        });
      });
      return { transactionId: transaction.id, amount, currency, provider, orderId: providerOrderId, checkoutUrl, mode: row.mode };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gateway request failed';
      await withTenant(this.db, orgId, (tx) =>
        tx.financeTransaction.update({ where: { id: transaction.id }, data: { status: 'failed', errorMessage: message } }),
      );
      if (error instanceof ValidationError) throw error;
      throw new ServiceUnavailableError('The payment gateway could not start checkout. Try again shortly.');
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

  /** Handles an inbound gateway webhook. Each verified event is applied at most once. */
  async processWebhook(
    connectionId: string,
    headers: Record<string, string | string[] | undefined>,
    rawBody: string,
    parsedBody: unknown,
  ) {
    if (!UUID.test(connectionId)) throw new NotFoundError('Gateway connection not found');
    const connection = await withPlatformAccess(this.platform, (tx) =>
      tx.financeGatewayConnection.findUnique({ where: { id: connectionId } }),
    );
    if (!connection) throw new NotFoundError('Gateway connection not found');
    const provider = assertProvider(connection.provider);
    const credentials = this.crypto.decryptJson(connection.credentialsEncrypted);
    const secret = typeof credentials.webhookSecret === 'string' ? credentials.webhookSecret : '';
    const signature = headerValue(headers, PROVIDER_SIGNATURE_HEADERS[provider]);
    const verified =
      rawBody !== '' &&
      (provider === 'stripe'
        ? verifyStripeSignature(secret, rawBody, signature)
        : verifyGatewayWebhookSignature({ secret, payload: rawBody, signature: signature ?? '' }));

    const body = (parsedBody && typeof parsedBody === 'object' ? parsedBody : {}) as Record<string, unknown>;
    const eventType = extractEventType(provider, body).slice(0, 120);
    const orgId = connection.organizationId;

    if (!verified) {
      // Unverified calls get their own id, so they can never occupy a real event's id.
      await withTenant(this.db, orgId, (tx) =>
        tx.financeWebhookEvent.create({
          data: {
            organizationId: orgId,
            connectionId,
            provider,
            eventId: `invalid:${randomUUID()}`,
            eventType,
            status: 'invalid_signature',
            payload: {},
          },
        }),
      );
      throw new AppError('UNAUTHENTICATED', 401, 'Webhook signature is not valid');
    }

    // Razorpay sends the event id in a header. Without any id, the body hash identifies a replay.
    const eventId = (
      (provider === 'razorpay' ? headerValue(headers, 'x-razorpay-event-id') : null) ??
      extractEventId(provider, body) ??
      `sha256:${createHash('sha256').update(rawBody).digest('hex')}`
    ).slice(0, 200);

    try {
      return await withTenant(this.db, orgId, async (tx) => {
        await lockKey(tx, `webhook:${connectionId}:${eventId}`);
        const existing = await tx.financeWebhookEvent.findUnique({
          where: { connectionId_eventId: { connectionId, eventId } },
        });
        if (existing && existing.status !== 'failed') {
          return { status: 'duplicate', eventId, webhookStatus: existing.status };
        }
        const outcome = await this.applyWebhookEvent(tx, orgId, connection, eventType, body);
        const status = outcome.processed ? ('processed' as const) : ('ignored' as const);
        const data = { status, processedAt: new Date(), errorMessage: outcome.detail ?? null };
        if (existing) await tx.financeWebhookEvent.update({ where: { id: existing.id }, data });
        else {
          await tx.financeWebhookEvent.create({
            data: {
              organizationId: orgId,
              connectionId,
              provider,
              eventId,
              eventType,
              signatureVerified: true,
              payload: body as Prisma.InputJsonValue,
              ...data,
            },
          });
        }
        return { status, eventId, detail: outcome.detail };
      });
    } catch (error) {
      const business = error instanceof ConflictError || error instanceof ValidationError || error instanceof NotFoundError || error instanceof PreconditionFailedError;
      if (!business) throw error; // 5xx makes the gateway retry; nothing was committed.
      await withTenant(this.db, orgId, (tx) =>
        tx.financeWebhookEvent.upsert({
          where: { connectionId_eventId: { connectionId, eventId } },
          create: {
            organizationId: orgId,
            connectionId,
            provider,
            eventId,
            eventType,
            signatureVerified: true,
            status: 'failed',
            payload: body as Prisma.InputJsonValue,
            processedAt: new Date(),
            errorMessage: error.message,
          },
          update: { processedAt: new Date(), errorMessage: error.message },
        }),
      );
      return { status: 'failed', eventId, detail: error.message };
    }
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
    // The target comes from our own transaction row, never from ids in the payload.
    const match =
      payment.transactionId && UUID.test(payment.transactionId)
        ? { id: payment.transactionId }
        : payment.providerOrderId
          ? { providerOrderId: payment.providerOrderId }
          : null;
    const found = match
      ? await tx.financeTransaction.findFirst({ where: { ...match, organizationId: orgId, connectionId: connection.id } })
      : null;
    if (!found) return { processed: false, detail: 'No matching transaction for gateway event' };
    await lockKey(tx, `gateway-tx:${found.id}`);
    const transaction = await tx.financeTransaction.findUniqueOrThrow({ where: { id: found.id } });
    if (transaction.status === 'succeeded' || transaction.status === 'refunded') {
      return { processed: false, detail: 'Transaction already finalised' };
    }
    if (!payment.captured) {
      await tx.financeTransaction.update({
        where: { id: transaction.id },
        data: { status: 'failed', errorCode: payment.failureCode?.slice(0, 80), errorMessage: payment.failureMessage },
      });
      return { processed: true, detail: 'Recorded failed gateway payment' };
    }
    const amount = toCents(payment.amount);
    if (amount !== toCents(transaction.amount)) throw new ValidationError('Gateway amount does not match the order');
    if (payment.currency && payment.currency.toUpperCase() !== transaction.currency) {
      throw new ValidationError('Gateway currency does not match the order');
    }
    const idempotencyKey = `webhook:${connection.id}:${payment.providerTransactionId ?? transaction.id}`;
    if (await tx.financePayment.findFirst({ where: { organizationId: orgId, idempotencyKey } })) {
      return { processed: false, detail: 'Payment already recorded' };
    }
    const today = await workspaceToday(tx, orgId);
    const depositId = (transaction.metadata as { depositId?: string } | null)?.depositId;
    let paymentId: string;
    let receipt: string;
    if (depositId) {
      const settled = await settleDeposit(tx, orgId, depositId, {
        method: 'payment_gateway',
        receivedOn: today,
        gateway: {
          connectionId: connection.id,
          provider: connection.provider,
          providerTransactionId: payment.providerTransactionId,
          idempotencyKey,
        },
      });
      paymentId = settled.payment.id;
      receipt = settled.voucher.number;
    } else {
      if (!transaction.invoiceId) return { processed: false, detail: 'Payment event has no invoice reference' };
      const invoice = await findInvoiceOrThrow(tx, orgId, transaction.invoiceId);
      if (!OPEN_STATUSES.includes(invoice.status)) {
        throw new ConflictError(`Invoice is ${invoice.status} and cannot accept gateway payments`);
      }
      if (amount > toCents(invoiceBalance(invoice).balanceDue)) {
        throw new ValidationError('Gateway payment exceeds the outstanding invoice balance');
      }
      receipt = await nextDocumentNumber(tx, orgId, 'receipt', today);
      const recorded = await tx.financePayment.create({
        data: {
          organizationId: orgId,
          receiptNumber: receipt,
          invoiceId: invoice.id,
          clientId: invoice.clientId,
          projectId: invoice.projectId,
          amount: formatCents(amount),
          currency: invoice.currency,
          method: 'payment_gateway',
          methodLabel: connection.provider,
          referenceNumber: payment.providerTransactionId ?? payment.providerOrderId ?? null,
          paymentDate: today,
          status: 'recorded',
          source: 'gateway',
          isManualEntry: false,
          connectionId: connection.id,
          providerTransactionId: payment.providerTransactionId ?? null,
          idempotencyKey,
          verifiedAt: new Date(),
        },
      });
      paymentId = recorded.id;
      await recalculateInvoice(tx, orgId, invoice.id, 'gateway_payment_recorded', null);
    }
    await tx.financeTransaction.update({
      where: { id: transaction.id },
      data: { status: 'succeeded', paymentId, providerTransactionId: payment.providerTransactionId },
    });
    await this.audit.record(tx, {
      organizationId: orgId,
      actorType: 'integration',
      action: 'finance.payment.gateway_recorded',
      resourceType: 'finance_payment',
      resourceId: paymentId,
      metadata: { provider: connection.provider, transactionId: transaction.id },
    });
    return { processed: true, detail: `Recorded payment ${receipt}` };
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
    const link = entity?.payment_link?.entity;
    const notes = { ...((payment.notes ?? {}) as Record<string, unknown>), ...((link?.notes ?? {}) as Record<string, unknown>) };
    if (link && typeof link.reference_id === 'string') notes.transactionId = link.reference_id;
    // An authorized payment is not money received yet.
    const captured = eventType === 'payment.captured' || eventType === 'order.paid' || eventType === 'payment_link.paid';
    const failed = /failed/i.test(eventType);
    if (!captured && !failed) return null;
    const amountPaise = typeof payment.amount === 'number' ? payment.amount : 0;
    return {
      captured,
      invoiceId: typeof notes.invoiceId === 'string' ? notes.invoiceId : null,
      transactionId: typeof notes.transactionId === 'string' ? notes.transactionId : null,
      providerOrderId: typeof link?.id === 'string' ? link.id : typeof payment.order_id === 'string' ? payment.order_id : null,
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
    const captured =
      (eventType === 'checkout.session.completed' && object.payment_status === 'paid') ||
      eventType === 'checkout.session.async_payment_succeeded' ||
      eventType === 'payment_intent.succeeded';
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
