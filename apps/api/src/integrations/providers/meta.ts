import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  ProviderHttpError,
  headerValue,
  providerErrorMessage,
  stringValue,
  type FetchJson,
  type OAuthTokens,
  type ParsedWebhookEvent,
  type ProviderAdapter,
} from './types';

const META_SCOPES = [
  'public_profile',
  'email',
  'pages_show_list',
  'pages_manage_metadata',
  'leads_retrieval',
  'business_management',
];

function metaEnv() {
  return {
    appId: (process.env.META_APP_ID || '').trim(),
    appSecret: (process.env.META_APP_SECRET || '').trim(),
    authorizeUrl: process.env.META_OAUTH_AUTHORIZE_URL || 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: process.env.META_OAUTH_TOKEN_URL || 'https://graph.facebook.com/v21.0/oauth/access_token',
    graphBase: (process.env.META_GRAPH_API_BASE_URL || 'https://graph.facebook.com/v21.0').replace(/\/$/, ''),
  };
}

function assertOk(status: number, data: unknown, headers: Headers, fallback: string): void {
  if (status >= 200 && status < 300) return;
  const retryAfter = headers.get('retry-after');
  const retrySeconds = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : null;
  throw new ProviderHttpError(status, providerErrorMessage(data, fallback), retrySeconds, providerErrorMessage(data, fallback));
}

function appCredentials(): { appId: string; appSecret: string } {
  const env = metaEnv();
  if (!env.appId || !env.appSecret) {
    throw new ProviderHttpError(422, 'Meta OAuth is not configured: set META_APP_ID and META_APP_SECRET on the API server');
  }
  return { appId: env.appId, appSecret: env.appSecret };
}

function toTokens(data: Record<string, unknown>, fallbackRefresh: string | null): OAuthTokens {
  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  if (!accessToken) throw new ProviderHttpError(502, 'Meta token response did not include an access token');
  return {
    accessToken,
    refreshToken: fallbackRefresh,
    expiresInSeconds: typeof data.expires_in === 'number' ? data.expires_in : null,
    scopes: typeof data.scope === 'string' ? data.scope.split(',').map((s) => s.trim()).filter(Boolean) : null,
  };
}

async function exchangeForLongLived(fetchJson: FetchJson, shortToken: string): Promise<OAuthTokens> {
  const env = metaEnv();
  const { appId, appSecret } = appCredentials();
  const response = await fetchJson(
    `${env.tokenUrl}?grant_type=fb_exchange_token&client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(shortToken)}`,
    { headers: { accept: 'application/json' } },
  );
  assertOk(response.status, response.data, response.headers, 'Meta long-lived token exchange failed');
  return toTokens(response.data as Record<string, unknown>, null);
}

export const metaProvider: ProviderAdapter = {
  meta: {
    key: 'meta',
    name: 'Meta (Facebook & Instagram)',
    description:
      'Connect authorized Facebook Pages and Instagram business assets to pull Lead Ads form submissions into the CRM as leads and log them in the timeline.',
    category: 'ads',
    authType: 'oauth2',
    capabilities: ['oauth2', 'lead_ads_webhook', 'lead_forms_sync'],
    scopes: META_SCOPES,
    docsPath: 'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/',
    fields: [
      { key: 'verifyToken', label: 'Webhook verify token', secret: true, required: false, help: 'Must match the verify token configured on your Meta app webhook.' },
    ],
    envRequirements: [
      { name: 'META_APP_ID', description: 'Meta app ID from developers.facebook.com' },
      { name: 'META_APP_SECRET', description: 'Meta app secret (also used for webhook signature verification)' },
    ],
    manualAlternative:
      'Export Lead Ads submissions from Meta Ads Manager as CSV and import them on the Leads page (Import).',
    supportsAutoWebhookRegistration: false,
  },
  envStatus() {
    const env = metaEnv();
    return [
      { name: 'META_APP_ID', present: env.appId.length > 0, description: 'Meta app ID' },
      { name: 'META_APP_SECRET', present: env.appSecret.length > 0, description: 'Meta app secret' },
    ];
  },
  isConfigured() {
    const env = metaEnv();
    return env.appId.length > 0 && env.appSecret.length > 0;
  },
  oauth: {
    buildAuthorizationUrl(input) {
      const env = metaEnv();
      const { appId } = appCredentials();
      const params = new URLSearchParams({
        client_id: appId,
        redirect_uri: input.redirectUri,
        state: input.state,
        response_type: 'code',
        scope: META_SCOPES.join(','),
      });
      return `${env.authorizeUrl}?${params.toString()}`;
    },
    async exchangeCode({ code, redirectUri, fetchJson }) {
      const env = metaEnv();
      const { appId, appSecret } = appCredentials();
      const response = await fetchJson(
        `${env.tokenUrl}?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&redirect_uri=${encodeURIComponent(redirectUri)}&code=${encodeURIComponent(code)}`,
        { headers: { accept: 'application/json' } },
      );
      assertOk(response.status, response.data, response.headers, 'Meta authorization code exchange failed');
      const short = toTokens(response.data as Record<string, unknown>, null);
      const tokens = await exchangeForLongLived(fetchJson, short.accessToken);
      const me = await fetchJson(`${env.graphBase}/me?fields=id,name,email&access_token=${encodeURIComponent(tokens.accessToken)}`, {
        headers: { accept: 'application/json' },
      });
      assertOk(me.status, me.data, me.headers, 'Meta account lookup failed');
      const info = me.data as Record<string, unknown>;
      const accountId = typeof info.id === 'string' ? info.id : '';
      const accountLabel = typeof info.name === 'string' ? info.name : accountId;
      return {
        tokens,
        accountId,
        accountLabel,
        config: { accountName: accountLabel, accountEmail: typeof info.email === 'string' ? info.email : null },
      };
    },
    async refreshToken({ refreshToken, fetchJson }) {
      if (!refreshToken) throw new ProviderHttpError(422, 'Meta connection has no token to refresh; reconnect the account');
      return exchangeForLongLived(fetchJson, refreshToken);
    },
  },
  async verifyConnection({ credentials, fetchJson }) {
    const env = metaEnv();
    const accessToken = stringValue(credentials.accessToken).trim();
    if (!accessToken) throw new ProviderHttpError(422, 'Meta connection requires an access token');
    const response = await fetchJson(
      `${env.graphBase}/me?fields=id,name&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { accept: 'application/json' } },
    );
    assertOk(response.status, response.data, response.headers, 'Meta connection verification failed');
    const info = response.data as Record<string, unknown>;
    const accountId = typeof info.id === 'string' ? info.id : '';
    const accountLabel = typeof info.name === 'string' ? info.name : accountId;
    return { accountId, accountLabel, config: { accountName: accountLabel } };
  },
  async sync(ctx, _hooks, fetchJson) {
    const env = metaEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const response = await fetchJson(
      `${env.graphBase}/me/accounts?fields=id,name&limit=100&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { accept: 'application/json' } },
    );
    assertOk(response.status, response.data, response.headers, 'Meta authorized pages lookup failed');
    const data = response.data as { data?: Array<{ id?: string; name?: string }> };
    const pages = Array.isArray(data.data) ? data.data : [];
    return { stats: { pagesAuthorized: pages.length, leadFormsSynced: 0 } };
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
    const env = metaEnv();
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
    const root = payload as {
      object?: string;
      entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: Record<string, unknown> }> }>;
    };
    const events: ParsedWebhookEvent[] = [];
    for (const entry of root.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'leadgen' || !change.value) continue;
        const leadgenId = change.value.leadgen_id;
        if (leadgenId === undefined || leadgenId === null) continue;
        events.push({
          eventId: `meta:leadgen:${stringValue(leadgenId)}`,
          type: 'leadgen',
          data: { ...change.value, pageId: entry.id ?? change.value.page_id ?? null },
        });
      }
    }
    return events;
  },
  async handleWebhookEvent({ event, ctx, hooks, fetchJson }) {
    if (event.type !== 'leadgen') return;
    const env = metaEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const leadgenId = stringValue(event.data.leadgen_id);
    if (!leadgenId || !accessToken) return;
    const response = await fetchJson(
      `${env.graphBase}/${encodeURIComponent(leadgenId)}?fields=id,created_time,form_id,field_data&access_token=${encodeURIComponent(accessToken)}`,
      { headers: { accept: 'application/json' } },
    );
    assertOk(response.status, response.data, response.headers, 'Meta lead retrieval failed');
    const data = response.data as { id?: string; form_id?: string; field_data?: Array<{ name?: string; values?: string[] }> };
    const fields = new Map<string, string>();
    for (const field of data.field_data ?? []) {
      if (field.name && Array.isArray(field.values) && field.values.length > 0) {
        fields.set(field.name.toLowerCase(), String(field.values[0] ?? '').trim());
      }
    }
    const fullName = fields.get('full_name') || fields.get('name') || '';
    const first = fields.get('first_name') || '';
    const last = fields.get('last_name') || '';
    const email = fields.get('email') || null;
    const phone = fields.get('phone_number') || fields.get('phone') || null;
    const company = fields.get('company_name') || fields.get('company') || null;
    const name = fullName || [first, last].filter(Boolean).join(' ') || email || phone || `Meta lead ${leadgenId}`;
    await hooks.createLeadFromPayload({
      name,
      email,
      phone,
      companyName: company,
      sourceDetail: `Meta Lead Ads form ${data.form_id ?? 'unknown'}`,
      externalId: `meta:${leadgenId}`,
      notes: null,
    });
  },
  registerWebhook(_ctx, input) {
    return Promise.resolve({
      webhookId: null,
      mode: 'manual',
      instructions: `In the Meta App Dashboard → Webhooks, subscribe the "leadgen" field to ${input.callbackUrl} using your verify token.`,
    });
  },
};
