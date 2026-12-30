function decodeQuotedPrintable(input: string) {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function decodePart(body: string, encoding: string) {
  const clean = body.replace(/\r\n/g, '\n').trim();
  if (/base64/i.test(encoding)) {
    try {
      return Buffer.from(clean.replace(/\s+/g, ''), 'base64').toString('utf8');
    } catch {
      return clean;
    }
  }
  if (/quoted-printable/i.test(encoding)) return decodeQuotedPrintable(clean);
  return clean;
}

function headerValue(headers: string, name: string) {
  const match = headers.match(new RegExp(`^${name}:\\s*([^\\n]+(?:\\n[ \\t][^\\n]+)*)`, 'im'));
  return match?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
}

function stripHtml(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function splitHeaders(raw: string) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const index = normalized.search(/\n\n/);
  if (index < 0) return { headers: '', body: normalized };
  return { headers: normalized.slice(0, index), body: normalized.slice(index + 2) };
}

function extractFromMultipart(raw: string, boundary: string): { plain: string; html: string } {
  const marker = `--${boundary}`;
  const chunks = raw.split(marker).slice(1);
  let plain = '';
  let html = '';
  for (const chunk of chunks) {
    if (chunk.startsWith('--')) continue;
    const { headers, body } = splitHeaders(chunk.replace(/^\n/, ''));
    const type = headerValue(headers, 'Content-Type').toLowerCase();
    const encoding = headerValue(headers, 'Content-Transfer-Encoding');
    const nested = type.match(/boundary="?([^";]+)"?/i)?.[1];
    if (nested) {
      const inner = extractFromMultipart(body, nested);
      plain ||= inner.plain;
      html ||= inner.html;
      continue;
    }
    const decoded = decodePart(body, encoding);
    if (type.includes('text/plain') && !plain) plain = decoded;
    else if (type.includes('text/html') && !html) html = decoded;
  }
  return { plain, html };
}

/** Turns a raw RFC822 message into readable text. Safe to run on already-clean text. */
export function readableMailBody(source: string | Buffer | undefined) {
  const raw = (typeof source === 'string' ? source : source?.toString('utf8') ?? '').trim();
  if (!raw) return '';
  const looksMime =
    /Content-Type:\s*multipart\//i.test(raw) ||
    /^--[0-9A-Za-z'()+_,\-./:=?]+/m.test(raw) ||
    /Content-Transfer-Encoding:/i.test(raw);
  if (!looksMime) {
    return raw.replace(/\s+/g, ' ').trim().slice(0, 20_000);
  }
  const { headers, body } = splitHeaders(raw);
  const type = headerValue(headers, 'Content-Type') || raw.slice(0, 400);
  const boundaries = [...raw.matchAll(/boundary="?([^";\s]+)"?/gi)].map((match) => match[1]!);
  for (const boundary of boundaries) {
    const parts = extractFromMultipart(raw, boundary);
    const text = (parts.plain || stripHtml(parts.html)).trim();
    if (text && !/^content-type:/i.test(text) && !text.startsWith('--')) return text.slice(0, 20_000);
  }
  const plain = raw.match(
    /Content-Type:\s*text\/plain[^]*?(?:charset="?UTF-8"?\s*)([\s\S]+?)(?=--[0-9A-Za-z'()+_,\-./:=?]{8,}|$)/i,
  );
  if (plain?.[1]) {
    const text = plain[1].replace(/Content-Type:[\s\S]*$/i, '').trim();
    if (text.length > 20) return text.slice(0, 20_000);
  }
  const encoding = headerValue(headers, 'Content-Transfer-Encoding');
  const decoded = decodePart(body || raw, encoding);
  const text = /text\/html/i.test(type) ? stripHtml(decoded) : decoded;
  return text.replace(/\n{3,}/g, '\n\n').trim().slice(0, 20_000);
}
