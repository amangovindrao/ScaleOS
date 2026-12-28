import { randomUUID } from 'node:crypto';
import {
  ProviderHttpError,
  extractEmails,
  providerErrorMessage,
  stringValue,
  type FetchJson,
  type OAuthTokens,
  type ProviderAdapter,
  type ProviderContext,
  type SyncHooks,
} from './types';

function googleEnv() {
  return {
    clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    authorizeUrl: process.env.GOOGLE_OAUTH_AUTHORIZE_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    userInfoUrl: process.env.GOOGLE_OAUTH_USERINFO_URL || 'https://www.googleapis.com/oauth2/v3/userinfo',
    gmailBase: (process.env.GMAIL_API_BASE_URL || 'https://gmail.googleapis.com/gmail/v1').replace(/\/$/, ''),
    calendarBase: (process.env.GOOGLE_CALENDAR_API_BASE_URL || 'https://www.googleapis.com/calendar/v3').replace(/\/$/, ''),
  };
}

function googleEnvRequirements() {
  return [
    { name: 'GOOGLE_CLIENT_ID', description: 'OAuth 2.0 client ID from Google Cloud Console' },
    { name: 'GOOGLE_CLIENT_SECRET', description: 'OAuth 2.0 client secret from Google Cloud Console' },
  ];
}

function assertOk(status: number, data: unknown, headers: Headers, fallback: string): void {
  if (status >= 200 && status < 300) return;
  const retryAfter = headers.get('retry-after');
  const retrySeconds = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : null;
  throw new ProviderHttpError(status, providerErrorMessage(data, fallback), retrySeconds, providerErrorMessage(data, fallback));
}

async function exchangeGoogleCode(
  fetchJson: FetchJson,
  input: { code: string; redirectUri: string; codeVerifier: string | null },
): Promise<{ tokens: OAuthTokens; accountId: string; accountLabel: string; config: Record<string, unknown> }> {
  const env = googleEnv();
  const response = await fetchJson(env.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      code: input.code,
      client_id: env.clientId,
      client_secret: env.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
      ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
    }).toString(),
  });
  assertOk(response.status, response.data, response.headers, 'Google token exchange failed');
  const data = response.data as Record<string, unknown>;
  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  if (!accessToken) throw new ProviderHttpError(502, 'Google token response did not include an access token');
  const tokens: OAuthTokens = {
    accessToken,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
    expiresInSeconds: typeof data.expires_in === 'number' ? data.expires_in : null,
    scopes: typeof data.scope === 'string' ? data.scope.split(' ').filter(Boolean) : null,
  };
  const userInfo = await fetchJson(env.userInfoUrl, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });
  assertOk(userInfo.status, userInfo.data, userInfo.headers, 'Google account lookup failed');
  const info = userInfo.data as Record<string, unknown>;
  const email = typeof info.email === 'string' ? info.email : '';
  const sub = typeof info.sub === 'string' ? info.sub : email;
  const name = typeof info.name === 'string' ? info.name : email;
  return {
    tokens,
    accountId: sub,
    accountLabel: email || name || sub,
    config: { accountEmail: email, accountName: name },
  };
}

async function refreshGoogleToken(fetchJson: FetchJson, refreshToken: string): Promise<OAuthTokens> {
  const env = googleEnv();
  const response = await fetchJson(env.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      client_id: env.clientId,
      client_secret: env.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  assertOk(response.status, response.data, response.headers, 'Google token refresh failed');
  const data = response.data as Record<string, unknown>;
  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  if (!accessToken) throw new ProviderHttpError(502, 'Google refresh response did not include an access token');
  return {
    accessToken,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : refreshToken,
    expiresInSeconds: typeof data.expires_in === 'number' ? data.expires_in : null,
    scopes: typeof data.scope === 'string' ? data.scope.split(' ').filter(Boolean) : null,
  };
}

function buildGoogleAuthorizationUrl(
  scopes: string[],
  input: { state: string; codeChallenge: string; redirectUri: string },
): string {
  const env = googleEnv();
  const params = new URLSearchParams({
    client_id: env.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'consent',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${env.authorizeUrl}?${params.toString()}`;
}

const GMAIL_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];

export const gmailProvider: ProviderAdapter = {
  meta: {
    key: 'gmail',
    name: 'Gmail / Google Workspace',
    description:
      'Connect an authorized Google mailbox to send email from the CRM and associate recent email conversations with leads.',
    category: 'email',
    authType: 'oauth2',
    capabilities: ['send_email', 'sync_email_activity', 'oauth2', 'token_refresh'],
    scopes: GMAIL_SCOPES,
    docsPath: 'docs/integrations/gmail.md',
    fields: [],
    envRequirements: googleEnvRequirements(),
    manualAlternative: 'Log email outreach manually or import a CSV export of lead replies.',
    supportsAutoWebhookRegistration: false,
  },
  envStatus() {
    return googleEnvRequirements().map((item) => ({
      ...item,
      present: Boolean((process.env[item.name] || '').trim()),
    }));
  },
  isConfigured() {
    const env = googleEnv();
    return Boolean(env.clientId && env.clientSecret);
  },
  oauth: {
    buildAuthorizationUrl(input) {
      return buildGoogleAuthorizationUrl(GMAIL_SCOPES, input);
    },
    exchangeCode(input) {
      return exchangeGoogleCode(input.fetchJson, input);
    },
    refreshToken(input) {
      return refreshGoogleToken(input.fetchJson, input.refreshToken);
    },
  },
  async sync(ctx: ProviderContext, hooks: SyncHooks, fetchJson: FetchJson) {
    const env = googleEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const accountEmail = stringValue(ctx.config.accountEmail).toLowerCase();
    const stats = { fetched: 0, matched: 0, activitiesCreated: 0, skipped: 0 };
    const list = await fetchJson(`${env.gmailBase}/users/me/messages?maxResults=25`, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    assertOk(list.status, list.data, list.headers, 'Gmail message list failed');
    const messages = ((list.data as { messages?: Array<{ id: string }> }).messages ?? []).slice(0, 25);
    for (const message of messages) {
      stats.fetched += 1;
      const detail = await fetchJson(
        `${env.gmailBase}/users/me/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID`,
        { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } },
      );
      if (!detail.ok) {
        stats.skipped += 1;
        continue;
      }
      const data = detail.data as {
        id?: string;
        threadId?: string;
        internalDate?: string;
        snippet?: string;
        payload?: { headers?: Array<{ name: string; value: string }> };
      };
      const headers = data.payload?.headers ?? [];
      const header = (name: string) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
      const from = header('From');
      const to = header('To');
      const subject = header('Subject');
      const dateHeader = header('Date');
      const fromEmails = extractEmails(from);
      const toEmails = extractEmails(to);
      const direction = accountEmail && fromEmails.includes(accountEmail) ? 'outbound' : 'inbound';
      const counterpartEmails = [...new Set([...fromEmails, ...toEmails])].filter((email) => email !== accountEmail);
      const leadIds = new Set<string>();
      for (const email of counterpartEmails) {
        for (const leadId of await hooks.findLeadIdsByEmail(email)) {
          leadIds.add(leadId);
        }
      }
      if (leadIds.size === 0) {
        stats.skipped += 1;
        continue;
      }
      stats.matched += 1;
      const occurredAt = data.internalDate
        ? new Date(Number(data.internalDate))
        : dateHeader && !Number.isNaN(new Date(dateHeader).getTime())
          ? new Date(dateHeader)
          : new Date();
      for (const leadId of leadIds) {
        const created = await hooks.recordActivityDeduplicated({
          dedupeKey: `gmail:${message.id}:${leadId}`,
          leadId,
          type: 'email',
          title: `Email: ${subject || '(no subject)'}`,
          description: `From: ${from}${to ? ` | To: ${to}` : ''}${data.snippet ? `\n${data.snippet}` : ''}`,
          direction,
          occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
          metadata: {
            providerKey: 'gmail',
            providerMessageId: data.id ?? message.id,
            threadId: data.threadId ?? null,
            from,
            to,
            subject,
          },
        });
        if (created) stats.activitiesCreated += 1;
        else stats.skipped += 1;
      }
    }
    return { stats };
  },
  async sendEmail(ctx, input, fetchJson) {
    const env = googleEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const accountEmail = stringValue(ctx.config.accountEmail).trim();
    if (!accountEmail) {
      throw new ProviderHttpError(400, 'Connected Google account email is missing; reconnect Gmail');
    }
    const raw = [
      `From: ${accountEmail}`,
      `To: ${input.to}`,
      `Subject: =?UTF-8?B?${Buffer.from(input.subject, 'utf8').toString('base64')}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      input.body,
    ].join('\r\n');
    const response = await fetchJson(`${env.gmailBase}/users/me/messages/send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') }),
    });
    assertOk(response.status, response.data, response.headers, 'Gmail send failed');
    const data = response.data as { id?: string; threadId?: string };
    if (!data.id) throw new ProviderHttpError(502, 'Gmail did not return a message id');
    return { providerMessageId: data.id, threadId: data.threadId };
  },
  registerWebhook() {
    return Promise.resolve({
      webhookId: null,
      mode: 'manual',
      instructions:
        'Gmail push notifications require a Google Cloud Pub/Sub topic and watch registration. Configure Pub/Sub on the API server and use POST /api/v1/gmail/watch (not enabled in this build) — manual sync and CSV export remain available.',
    });
  },
};

const CALENDAR_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events'];

export const googleCalendarProvider: ProviderAdapter = {
  meta: {
    key: 'google_calendar',
    name: 'Google Calendar',
    description:
      'Connect a Google Calendar to create meetings with leads, sync upcoming events into lead timelines and schedule follow-ups.',
    category: 'calendar',
    authType: 'oauth2',
    capabilities: ['create_meeting', 'sync_meetings', 'oauth2', 'token_refresh', 'webhook_watch'],
    scopes: CALENDAR_SCOPES,
    docsPath: 'docs/integrations/google-calendar.md',
    fields: [],
    envRequirements: googleEnvRequirements(),
    manualAlternative: 'Log meetings manually on the lead timeline and create follow-ups with due dates.',
    supportsAutoWebhookRegistration: true,
  },
  envStatus() {
    return googleEnvRequirements().map((item) => ({
      ...item,
      present: Boolean((process.env[item.name] || '').trim()),
    }));
  },
  isConfigured() {
    const env = googleEnv();
    return Boolean(env.clientId && env.clientSecret);
  },
  oauth: {
    buildAuthorizationUrl(input) {
      return buildGoogleAuthorizationUrl(CALENDAR_SCOPES, input);
    },
    exchangeCode(input) {
      return exchangeGoogleCode(input.fetchJson, input);
    },
    refreshToken(input) {
      return refreshGoogleToken(input.fetchJson, input.refreshToken);
    },
  },
  async sync(ctx: ProviderContext, hooks: SyncHooks, fetchJson: FetchJson) {
    const env = googleEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const accountEmail = stringValue(ctx.config.accountEmail).toLowerCase();
    const now = Date.now();
    const timeMin = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const timeMax = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '50',
      timeMin,
      timeMax,
    });
    const response = await fetchJson(`${env.calendarBase}/calendars/primary/events?${params.toString()}`, {
      headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    assertOk(response.status, response.data, response.headers, 'Google Calendar list failed');
    const events = (response.data as { items?: Array<Record<string, unknown>> }).items ?? [];
    const stats = { fetched: 0, matched: 0, activitiesCreated: 0, skipped: 0 };
    for (const event of events) {
      stats.fetched += 1;
      const attendees = Array.isArray(event.attendees)
        ? (event.attendees as Array<{ email?: string }>).map((a) => (a.email ?? '').toLowerCase()).filter(Boolean)
        : [];
      const counterpartEmails = attendees.filter((email) => email !== accountEmail);
      const leadIds = new Set<string>();
      for (const email of counterpartEmails) {
        for (const leadId of await hooks.findLeadIdsByEmail(email)) {
          leadIds.add(leadId);
        }
      }
      if (leadIds.size === 0) {
        stats.skipped += 1;
        continue;
      }
      stats.matched += 1;
      const start = event.start as { dateTime?: string; date?: string } | undefined;
      const end = event.end as { dateTime?: string; date?: string } | undefined;
      const startValue = start?.dateTime ?? start?.date;
      const occurredAt = startValue && !Number.isNaN(new Date(startValue).getTime()) ? new Date(startValue) : new Date();
      for (const leadId of leadIds) {
        const created = await hooks.recordActivityDeduplicated({
          dedupeKey: `calendar:${stringValue(event.id)}:${leadId}`,
          leadId,
          type: 'meeting',
          title: `Meeting: ${stringValue(event.summary, 'Calendar event')}`,
          description: typeof event.description === 'string' ? event.description : null,
          direction: 'outbound',
          occurredAt,
          metadata: {
            providerKey: 'google_calendar',
            eventId: event.id ?? null,
            htmlLink: event.htmlLink ?? null,
            start: startValue ?? null,
            end: end?.dateTime ?? end?.date ?? null,
            attendees,
          },
        });
        if (created) stats.activitiesCreated += 1;
        else stats.skipped += 1;
      }
    }
    return { stats };
  },
  async createCalendarEvent(ctx, input, fetchJson) {
    const env = googleEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const body: Record<string, unknown> = {
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.start, ...(input.timezone ? { timeZone: input.timezone } : {}) },
      end: { dateTime: input.end, ...(input.timezone ? { timeZone: input.timezone } : {}) },
      attendees: input.attendees.map((email) => ({ email })),
    };
    const response = await fetchJson(`${env.calendarBase}/calendars/primary/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    assertOk(response.status, response.data, response.headers, 'Google Calendar event creation failed');
    const data = response.data as { id?: string; htmlLink?: string };
    if (!data.id) throw new ProviderHttpError(502, 'Google Calendar did not return an event id');
    return { providerMessageId: data.id, htmlLink: data.htmlLink ?? null };
  },
  async registerWebhook(ctx, input, fetchJson) {
    const env = googleEnv();
    const accessToken = stringValue(ctx.credentials.accessToken);
    const channelId = randomUUID();
    const response = await fetchJson(`${env.calendarBase}/calendars/primary/events/watch`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ id: channelId, type: 'web_hook', address: input.callbackUrl }),
    });
    assertOk(response.status, response.data, response.headers, 'Google Calendar webhook registration failed');
    const data = response.data as { id?: string };
    return {
      webhookId: data.id ?? channelId,
      mode: 'registered',
      instructions: 'Google Calendar watch channel registered for primary calendar events.',
    };
  },
};
