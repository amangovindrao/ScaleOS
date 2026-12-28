import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ProviderHttpError,
  headerValue,
  providerErrorMessage,
  stringValue,
  type ParsedWebhookEvent,
  type ProviderAdapter,
} from './types';

function whatsappEnv() {
  return {
    graphBase: (
      process.env.WHATSAPP_API_BASE_URL ||
      process.env.META_GRAPH_API_BASE_URL ||
      'https://graph.facebook.com/v21.0'
    ).replace(/\/$/, ''),
    appSecret: (process.env.WHATSAPP_APP_SECRET || '').trim(),
  };
}

function assertOk(status: number, data: unknown, headers: Headers, fallback: string): void {
  if (status >= 200 && status < 300) return;
  const retryAfter = headers.get('retry-after');
  const retrySeconds = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : null;
  throw new ProviderHttpError(status, providerErrorMessage(data, fallback), retrySeconds, providerErrorMessage(data, fallback));
}

export const whatsappBusinessProvider: ProviderAdapter = {
  meta: {
    key: 'whatsapp_business',
    name: 'WhatsApp Business Cloud API',
    description:
      'Connect an authorized WhatsApp Business account to log conversations against leads, send approved template messages and receive inbound messages through webhooks.',
    category: 'messaging',
    authType: 'api_key',
    capabilities: ['send_whatsapp_template', 'receive_messages', 'log_conversations', 'message_status_webhook'],
    scopes: [],
    docsPath: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
    fields: [
      {
        key: 'accessToken',
        label: 'Permanent access token',
        secret: true,
        required: true,
        help: 'System-user token with whatsapp_business_messaging and whatsapp_business_management permissions.',
      },
      { key: 'phoneNumberId', label: 'Phone number ID', secret: false, required: true },
      { key: 'wabaId', label: 'WhatsApp Business Account ID', secret: false, required: false },
      { key: 'appSecret', label: 'Meta app secret', secret: true, required: false, help: 'Used to verify webhook payloads (X-Hub-Signature-256).' },
      { key: 'verifyToken', label: 'Webhook verify token', secret: true, required: true, help: 'Any random string you choose; Meta echoes it back during subscription.' },
    ],
    envRequirements: [
      {
        name: 'WHATSAPP_APP_SECRET',
        description: 'Optional fallback Meta app secret used for webhook signature verification when the connection does not store one',
      },
    ],
    manualAlternative:
      'Record WhatsApp conversations manually from the lead profile (Outreach → channel WhatsApp); CSV import also creates outreach history.',
    supportsAutoWebhookRegistration: false,
  },
  envStatus() {
    const env = whatsappEnv();
    return [
      { name: 'WHATSAPP_APP_SECRET', present: env.appSecret.length > 0, description: 'Fallback app secret for webhook signature verification' },
    ];
  },
  isConfigured() {
    return true;
  },
  async verifyConnection({ credentials, fetchJson }) {
    const env = whatsappEnv();
    const accessToken = stringValue(credentials.accessToken).trim();
    const phoneNumberId = stringValue(credentials.phoneNumberId).trim();
    if (!accessToken || !phoneNumberId) {
      throw new ProviderHttpError(422, 'WhatsApp connection requires an access token and phone number ID');
    }
    const response = await fetchJson(
      `${env.graphBase}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { accept: 'application/json' } },
    );
    assertOk(response.status, response.data, response.headers, 'WhatsApp Business verification failed');
    const data = response.data as Record<string, unknown>;
    const display = typeof data.display_phone_number === 'string' ? data.display_phone_number : phoneNumberId;
    const name = typeof data.verified_name === 'string' ? data.verified_name : 'WhatsApp Business number';
    return {
      accountId: typeof data.id === 'string' ? data.id : phoneNumberId,
      accountLabel: `${name} (${display})`,
      config: { phoneNumberDisplay: display, verifiedName: name },
    };
  },
  async sendWhatsApp(ctx, input, fetchJson) {
    const env = whatsappEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const phoneNumberId = stringValue(ctx.credentials.phoneNumberId);
    const response = await fetchJson(`${env.graphBase}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'template',
        template: {
          name: input.templateName,
          language: { code: input.languageCode || 'en' },
          ...(input.bodyParameters.length > 0
            ? { components: [{ type: 'body', parameters: input.bodyParameters.map((text) => ({ type: 'text', text })) }] }
            : {}),
        },
      }),
    });
    assertOk(response.status, response.data, response.headers, 'WhatsApp send failed');
    const data = response.data as { messages?: Array<{ id?: string }> };
    const providerMessageId = data.messages?.[0]?.id;
    if (!providerMessageId) {
      throw new ProviderHttpError(502, 'WhatsApp accepted the message but did not return a message ID');
    }
    return { providerMessageId };
  },
  verifyWebhookChallenge({ query, credentials }) {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];
    const expected = stringValue(credentials.verifyToken);
    if (mode === 'subscribe' && token && challenge && expected && token === expected) {
      return { ok: true, response: challenge };
    }
    return { ok: false };
  },
  verifyWebhookSignature({ headers, rawBody, credentials }) {
    const env = whatsappEnv();
    const appSecret = stringValue(credentials.appSecret ?? env.appSecret);
    if (!appSecret) return false;
    const provided = headerValue(headers, 'x-hub-signature-256');
    if (!provided || !provided.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(provided.slice('sha256='.length), 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  },
  parseWebhookEvents(payload): ParsedWebhookEvent[] {
    if (!payload || typeof payload !== 'object') return [];
    const root = payload as { entry?: Array<{ id?: string; changes?: Array<{ value?: Record<string, unknown> }> }> };
    const events: ParsedWebhookEvent[] = [];
    for (const entry of root.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value || typeof value !== 'object') continue;
        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const message of messages) {
          const record = message as Record<string, unknown>;
          const id = typeof record.id === 'string' ? record.id : null;
          if (!id) continue;
          const from = typeof record.from === 'string' ? record.from : '';
          const textRecord = record.text && typeof record.text === 'object' ? (record.text as Record<string, unknown>) : null;
          const text = typeof textRecord?.body === 'string' ? textRecord.body : '';
          events.push({ eventId: `wa:msg:${id}`, type: 'message', data: { ...record, from, body: text } });
        }
        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        for (const status of statuses) {
          const record = status as Record<string, unknown>;
          const id = typeof record.id === 'string' ? record.id : null;
          const state = typeof record.status === 'string' ? record.status : null;
          if (!id || !state) continue;
          events.push({ eventId: `wa:status:${id}:${state}`, type: 'status', data: record });
        }
      }
    }
    return events;
  },
  async handleWebhookEvent({ event, hooks }) {
    if (event.type === 'message') {
      const data = event.data;
      const profile = data.profile && typeof data.profile === 'object' ? (data.profile as Record<string, unknown>) : null;
      await hooks.recordInboundWhatsApp({
        from: typeof data.from === 'string' ? data.from : '',
        body: typeof data.body === 'string' ? data.body : '',
        providerMessageId: event.eventId.slice('wa:msg:'.length),
        contactName: typeof profile?.name === 'string' ? profile.name : null,
        occurredAt: new Date(),
      });
      return;
    }
    if (event.type === 'status') {
      const state = typeof event.data.status === 'string' ? event.data.status : null;
      const providerMessageId = event.eventId.split(':')[2];
      if (state && providerMessageId) {
        await hooks.updateOutreachStatus(providerMessageId, `whatsapp_${state}`);
      }
    }
  },
};
