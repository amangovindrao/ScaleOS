import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  headerValue,
  stringValue,
  type ParsedWebhookEvent,
  type ProviderAdapter,
} from './types';

function normalizedHeaderSignature(headers: Record<string, string | string[] | undefined>): string | null {
  const provided = headerValue(headers, 'x-signature');
  if (!provided) return null;
  return provided.startsWith('sha256=') ? provided.slice('sha256='.length) : provided;
}

export const genericWebhookProvider: ProviderAdapter = {
  meta: {
    key: 'generic_webhook',
    name: 'Custom webhook source',
    description:
      'Receive leads from any external system (landing pages, partner tools, your own website) through a signed webhook. Each event is verified and de-duplicated before it creates a lead.',
    category: 'custom',
    authType: 'webhook',
    capabilities: ['receive_leads', 'webhook_signature', 'duplicate_protection'],
    scopes: [],
    docsPath: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Digest',
    fields: [
      {
        key: 'signingSecret',
        label: 'Webhook signing secret',
        secret: true,
        required: false,
        help: 'Shared secret used to sign every request in the X-Signature header. Leave empty to have ScaleOn generate one.',
      },
    ],
    envRequirements: [],
    manualAlternative: 'Use the CSV/XLSX import on the Leads page for one-off or bulk source files.',
    supportsAutoWebhookRegistration: false,
  },
  envStatus() {
    return [];
  },
  isConfigured() {
    return true;
  },
  verifyConnection() {
    return Promise.resolve({ accountId: 'generic_webhook', accountLabel: 'Inbound webhook endpoint', config: {} });
  },
  verifyWebhookSignature({ headers, rawBody, credentials }) {
    const secret = stringValue(credentials.signingSecret);
    if (!secret) return false;
    const provided = normalizedHeaderSignature(headers);
    if (!provided) return false;
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  },
  parseWebhookEvents(payload, headers): ParsedWebhookEvent[] {
    const root = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    const headerEventId = headerValue(headers, 'x-event-id');
    const rawId = typeof root.eventId === 'string' && root.eventId.trim()
      ? root.eventId
      : typeof root.id === 'string' && root.id.trim()
        ? root.id
        : headerEventId;
    const eventId = rawId?.trim() || `generic:sha256:${createHash('sha256').update(JSON.stringify(payload ?? {}), 'utf8').digest('hex')}`;
    return [{ eventId, type: 'lead', data: root }];
  },
  async handleWebhookEvent({ event, hooks }) {
    const lead = event.data.lead;
    if (!lead || typeof lead !== 'object') return;
    const record = lead as Record<string, unknown>;
    const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null;
    if (!name) return;
    await hooks.createLeadFromPayload({
      name,
      email: typeof record.email === 'string' ? record.email : null,
      phone: typeof record.phone === 'string' ? record.phone : null,
      companyName: typeof record.companyName === 'string' ? record.companyName : null,
      sourceDetail: 'Custom webhook',
      notes: typeof record.notes === 'string' ? record.notes : null,
      externalId: event.eventId,
    });
  },
  generateSecret(): string {
    return `whsec_${randomBytes(24).toString('hex')}`;
  },
};
