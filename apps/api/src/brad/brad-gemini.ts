/** Minimal Gemini client using the user's own key. The key travels in a header, never in a URL. */
import { ServiceUnavailableError, ValidationError } from '@scaleos/shared';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
/**
 * Tried in order. Google retires model names often, so a fixed name breaks within months; the
 * "-latest" names follow Google's current release. BRAD_MODEL, when set, is tried first.
 */
const MODELS = [
  ...(process.env.BRAD_MODEL ? [process.env.BRAD_MODEL] : []),
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

export interface GeminiPart {
  text?: string;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

export interface GeminiTurn {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface GeminiTool {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

/** Models that answered "not found" or "retired" are skipped for a while. */
const unavailableUntil = new Map<string, number>();

async function call(key: string, model: string, body: unknown): Promise<Response | null> {
  return fetch(`${BASE}/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
}

export async function checkGeminiKey(key: string): Promise<void> {
  let reached = false;
  for (const model of MODELS) {
    const response = await fetch(`${BASE}/models/${model}`, {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!response) continue;
    reached = true;
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new ValidationError('Google did not accept that key. Check it and paste it again.');
    }
    if (response.ok) return;
  }
  if (!reached)
    throw new ServiceUnavailableError('Google could not be reached. Try again shortly.');
  throw new ServiceUnavailableError('Google could not check that key right now.');
}

export async function askGemini(
  key: string,
  system: string,
  turns: GeminiTurn[],
  tools: GeminiTool[],
): Promise<GeminiPart[]> {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: turns,
    ...(tools.length > 0 ? { tools: [{ functionDeclarations: tools }] } : {}),
    generationConfig: { temperature: 0.4, maxOutputTokens: 800 },
  };
  let lastStatus = 0;
  for (const model of MODELS) {
    if ((unavailableUntil.get(model) ?? 0) > Date.now()) continue;
    let response = await call(key, model, body);
    // One quick retry when Google reports a temporary overload.
    if (response && (response.status === 503 || response.status === 500)) {
      await new Promise((r) => setTimeout(r, 800));
      response = await call(key, model, body);
    }
    if (!response)
      throw new ServiceUnavailableError('Brad could not reach Google. Try again shortly.');
    if (response.status === 404) {
      unavailableUntil.set(model, Date.now() + 60 * 60_000);
      continue;
    }
    if (response.status === 503 || response.status === 500) {
      lastStatus = response.status;
      continue;
    }
    if (response.status === 429) {
      throw new ServiceUnavailableError(
        'Your Google key has reached its limit for now. Try again later.',
      );
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new ValidationError(
        'Google refused the request or your key. Add the key again in Brad settings.',
      );
    }
    if (!response.ok)
      throw new ServiceUnavailableError('Brad could not get an answer. Try again shortly.');
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
    };
    return data.candidates?.[0]?.content?.parts ?? [];
  }
  throw new ServiceUnavailableError(
    lastStatus
      ? 'Google is busy right now. Try again in a moment.'
      : 'No Gemini model answered. Try again shortly.',
  );
}
