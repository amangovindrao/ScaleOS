/** Tasks outside ScaleOs: web search, reading a public page, weather and news. */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { ValidationError } from '@scaleos/shared';

const MAX_BYTES = 1_000_000;
const UA = 'Mozilla/5.0 (compatible; ScaleOsBrad/1.0)';

const decode = (text: string) =>
  text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

const stripTags = (html: string) =>
  decode(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

function isPrivate(address: string): boolean {
  if (isIP(address) === 6) {
    const a = address.toLowerCase();
    return (
      a === '::1' ||
      a === '::' ||
      a.startsWith('fc') ||
      a.startsWith('fd') ||
      a.startsWith('fe80') ||
      a.startsWith('::ffff:')
    );
  }
  const [a = 0, b = 0] = address.split('.').map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

/** Only public https pages on the default port; every redirect hop is checked again. */
async function assertPublic(url: URL) {
  if (
    url.protocol !== 'https:' ||
    (url.port && url.port !== '443') ||
    url.username ||
    url.password
  ) {
    throw new ValidationError('Brad can only read public https pages.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0 || addresses.some((entry) => isPrivate(entry.address))) {
    throw new ValidationError('Brad can only read public https pages.');
  }
}

async function get(url: string, accept: string): Promise<Response> {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  return response;
}

async function readCapped(response: Response): Promise<string> {
  const buffer = Buffer.from(await response.arrayBuffer());
  return buffer.subarray(0, MAX_BYTES).toString('utf8');
}

export async function webSearch(query: string) {
  const response = await get(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    'text/html',
  );
  const html = await readCapped(response);
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const pattern =
    /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
  for (let m = pattern.exec(html); m && results.length < 5; m = pattern.exec(html)) {
    let href = decode(m[1] ?? '');
    const wrapped = /[?&]uddg=([^&]+)/.exec(href);
    if (wrapped?.[1]) href = decodeURIComponent(wrapped[1]);
    if (href.startsWith('//')) href = `https:${href}`;
    results.push({
      title: stripTags(m[2] ?? ''),
      url: href,
      snippet: stripTags(m[3] ?? '').slice(0, 300),
    });
  }
  return { query, results };
}

export async function readPage(rawUrl: string) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop < 4; hop += 1) {
    await assertPublic(url);
    const response = await get(url.toString(), 'text/html, text/plain');
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get('location');
      if (!next) break;
      url = new URL(next, url);
      continue;
    }
    if (!response.ok)
      throw new ValidationError(`That page answered with status ${response.status}.`);
    const type = response.headers.get('content-type') ?? '';
    if (!/text\/html|text\/plain|application\/xhtml/.test(type))
      throw new ValidationError('Brad can only read text pages.');
    const body = await readCapped(response);
    const text = /html/.test(type)
      ? stripTags(
          body.replace(
            /<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi,
            ' ',
          ),
        )
      : body;
    return { url: url.toString(), text: text.slice(0, 6000) };
  }
  throw new ValidationError('That page redirected too many times.');
}

export async function weather(place: string) {
  const geo = (await (
    await get(
      `https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(place)}`,
      'application/json',
    )
  ).json()) as {
    results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
  };
  const hit = geo.results?.[0];
  if (!hit) throw new ValidationError(`Brad could not find ${place}.`);
  const now = (await (
    await get(
      `https://api.open-meteo.com/v1/forecast?latitude=${hit.latitude}&longitude=${hit.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m`,
      'application/json',
    )
  ).json()) as {
    current?: Record<string, number>;
  };
  return {
    place: `${hit.name}${hit.country ? `, ${hit.country}` : ''}`,
    current: now.current ?? null,
  };
}

export async function news(topic: string | null) {
  const url = topic
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-IN&gl=IN&ceid=IN:en`
    : 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en';
  const xml = await readCapped(await get(url, 'application/rss+xml'));
  const items = [
    ...xml.matchAll(
      /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/g,
    ),
  ]
    .slice(0, 6)
    .map((m) => ({
      title: decode((m[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '')),
      published: m[2] ?? '',
    }));
  return { topic, items };
}
