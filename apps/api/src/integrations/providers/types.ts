export type FetchJson = (
  url: string,
  init?: RequestInit,
) => Promise<{ status: number; ok: boolean; data: unknown; headers: Headers }>;

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  readonly providerMessage: string | null;

  constructor(status: number, message: string, retryAfterSeconds: number | null = null, providerMessage: string | null = null) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.providerMessage = providerMessage;
  }
}

export interface ProviderEnvRequirement {
  name: string;
  description: string;
}

export interface ProviderField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  help?: string;
}

export interface ProviderMeta {
  key: string;
  name: string;
  description: string;
  category: 'email' | 'calendar' | 'messaging' | 'ads' | 'custom';
  authType: 'oauth2' | 'api_key' | 'webhook';
  capabilities: string[];
  scopes: string[];
  docsPath: string;
  fields: ProviderField[];
  envRequirements: ProviderEnvRequirement[];
  manualAlternative: string;
  supportsAutoWebhookRegistration: boolean;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number | null;
  scopes: string[] | null;
}

export interface ProviderContext {
  organizationId: string;
  connectionId: string;
  connectionName: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
}

export interface SyncResult {
  stats: Record<string, number>;
  cursor?: string | null;
}

export interface SyncHooks {
  findLeadIdsByEmail(email: string): Promise<string[]>;
  recordActivityDeduplicated(input: {
    dedupeKey: string;
    leadId: string;
    type: 'email' | 'whatsapp' | 'meeting';
    title: string;
    description: string | null;
    direction: string | null;
    occurredAt: Date;
    metadata: Record<string, unknown>;
  }): Promise<boolean>;
  updateOutreachStatus(providerMessageId: string, deliveryStatus: string): Promise<void>;
  createLeadFromPayload(payload: {
    name: string;
    email?: string | null;
    phone?: string | null;
    companyName?: string | null;
    sourceDetail: string;
    notes?: string | null;
    externalId?: string | null;
  }): Promise<string | null>;
  recordInboundWhatsApp(input: {
    from: string;
    body: string;
    providerMessageId: string;
    contactName: string | null;
    occurredAt: Date;
  }): Promise<string | null>;
}

export interface WebhookChallengeInput {
  query: Record<string, string>;
  credentials: Record<string, unknown>;
  config: Record<string, unknown>;
}

export interface WebhookSignatureInput {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
}

export interface ParsedWebhookEvent {
  eventId: string;
  type: string;
  data: Record<string, unknown>;
}

export interface ProviderAdapter {
  meta: ProviderMeta;
  envStatus(): Array<{ name: string; present: boolean; description: string }>;
  isConfigured(): boolean;
  oauth?: {
    buildAuthorizationUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string;
    exchangeCode(input: {
      code: string;
      redirectUri: string;
      codeVerifier: string | null;
      fetchJson: FetchJson;
    }): Promise<{ tokens: OAuthTokens; accountId: string; accountLabel: string; config: Record<string, unknown> }>;
    refreshToken(input: { refreshToken: string; fetchJson: FetchJson }): Promise<OAuthTokens>;
  };
  verifyConnection?(input: {
    credentials: Record<string, unknown>;
    config: Record<string, unknown>;
    fetchJson: FetchJson;
    headers?: Record<string, string | string[] | undefined>;
  }): Promise<{ accountId: string; accountLabel: string; config: Record<string, unknown> }>;
  generateSecret?(): string;
  sync?(ctx: ProviderContext, hooks: SyncHooks, fetchJson: FetchJson): Promise<SyncResult>;
  sendEmail?(
    ctx: ProviderContext,
    input: { to: string; subject: string; body: string },
    fetchJson: FetchJson,
  ): Promise<{ providerMessageId: string; threadId?: string }>;
  sendWhatsApp?(
    ctx: ProviderContext,
    input: { to: string; templateName: string; languageCode: string; bodyParameters: string[] },
    fetchJson: FetchJson,
  ): Promise<{ providerMessageId: string }>;
  createCalendarEvent?(
    ctx: ProviderContext,
    input: { summary: string; description: string; start: string; end: string; timezone?: string; attendees: string[] },
    fetchJson: FetchJson,
  ): Promise<{ providerMessageId: string; htmlLink?: string | null }>;
  verifyWebhookSignature?(input: WebhookSignatureInput): boolean;
  verifyWebhookChallenge?(input: WebhookChallengeInput): { ok: boolean; response?: string };
  parseWebhookEvents?(
    payload: unknown,
    headers: Record<string, string | string[] | undefined>,
  ): ParsedWebhookEvent[];
  handleWebhookEvent?(
    input: { event: ParsedWebhookEvent; ctx: ProviderContext; hooks: SyncHooks; fetchJson: FetchJson },
  ): Promise<void>;
  registerWebhook?(
    ctx: ProviderContext,
    input: { callbackUrl: string },
    fetchJson: FetchJson,
  ): Promise<{ webhookId: string | null; mode: 'registered' | 'manual'; instructions: string }>;
}

export function stringValue(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  return fallback;
}

export function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(value) ? value[0] ?? null : value ?? null;
    }
  }
  return null;
}

export function parseRetryAfter(headers: Headers): number | null {
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds));
  const date = new Date(raw);
  if (!Number.isNaN(date.getTime())) {
    return Math.max(0, Math.round((date.getTime() - Date.now()) / 1000));
  }
  return null;
}

export function providerErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    const error = record.error;
    if (typeof error === 'string') {
      return typeof record.error_description === 'string' ? `${error}: ${record.error_description}` : error;
    }
    if (error && typeof error === 'object') {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === 'string') return message;
    }
    if (typeof record.message === 'string') return record.message;
  }
  return fallback;
}

export async function readJsonSafe(response: Response, fetchJson: FetchJson, url: string, init?: RequestInit) {
  return fetchJson(url, init);
}

export function extractEmails(value: string): string[] {
  const matches = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
  return [...new Set(matches.map((email) => email.toLowerCase()))];
}
