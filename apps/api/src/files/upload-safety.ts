import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { ServiceUnavailableError, ValidationError } from '@scaleos/shared';

/** Shared checks for every uploaded file. Nothing here trusts the declared name or type. */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_NAME_LENGTH = 200;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_INFLATED_BYTES = 100 * 1024 * 1024;

type Kind = 'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'text' | 'ooxml' | 'ole' | 'zip';

interface AllowedType {
  kind: Kind;
  /** First entry is the canonical extension. */
  extensions: readonly string[];
  /** Main part an Office Open XML package must contain. */
  mainPart?: string;
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const ALLOWED_TYPES = new Map<string, AllowedType>([
  ['application/pdf', { kind: 'pdf', extensions: ['pdf'] }],
  ['image/png', { kind: 'png', extensions: ['png'] }],
  ['image/jpeg', { kind: 'jpeg', extensions: ['jpg', 'jpeg'] }],
  ['image/gif', { kind: 'gif', extensions: ['gif'] }],
  ['image/webp', { kind: 'webp', extensions: ['webp'] }],
  ['text/plain', { kind: 'text', extensions: ['txt'] }],
  ['text/csv', { kind: 'text', extensions: ['csv'] }],
  [XLSX, { kind: 'ooxml', extensions: ['xlsx'], mainPart: 'xl/workbook.xml' }],
  [DOCX, { kind: 'ooxml', extensions: ['docx'], mainPart: 'word/document.xml' }],
  [PPTX, { kind: 'ooxml', extensions: ['pptx'], mainPart: 'ppt/presentation.xml' }],
  ['application/vnd.ms-excel', { kind: 'ole', extensions: ['xls'] }],
  ['application/msword', { kind: 'ole', extensions: ['doc'] }],
  ['application/vnd.ms-powerpoint', { kind: 'ole', extensions: ['ppt'] }],
  ['application/zip', { kind: 'zip', extensions: ['zip'] }],
]);

const MIME_ALIASES = new Map<string, string>([
  ['image/jpg', 'image/jpeg'],
  ['image/pjpeg', 'image/jpeg'],
  ['application/x-zip-compressed', 'application/zip'],
  ['application/x-zip', 'application/zip'],
  ['application/csv', 'text/csv'],
]);

const EXECUTABLE_EXTENSIONS = new Set([
  'exe',
  'dll',
  'com',
  'scr',
  'msi',
  'msp',
  'bat',
  'cmd',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'mjs',
  'cjs',
  'wsf',
  'wsh',
  'hta',
  'cpl',
  'jar',
  'sh',
  'bash',
  'zsh',
  'csh',
  'app',
  'apk',
  'dmg',
  'pkg',
  'deb',
  'rpm',
  'lnk',
  'reg',
  'pif',
  'scf',
  'iso',
  'img',
  'vhd',
  'chm',
  'php',
  'phtml',
  'asp',
  'aspx',
  'jsp',
  'cgi',
  'pl',
  'py',
  'rb',
  'docm',
  'xlsm',
  'pptm',
  'url',
]);
const MARKUP_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'xht',
  'shtml',
  'mht',
  'mhtml',
  'svg',
  'svgz',
  'xml',
  'xsl',
  'xslt',
  'swf',
]);

const ALLOWED_DESCRIPTION = 'Allowed: PDF, images, text/CSV, Office documents and ZIP';

export interface UploadInput {
  fileName: string;
  mimeType: string;
  contentBase64: string;
}

export interface UploadPolicy {
  maxBytes?: number;
  /** Narrower subset of the shared allowlist. */
  allowedTypes?: readonly string[];
}

export interface SafeUpload {
  fileName: string;
  mimeType: string;
  /** Canonical extension with a leading dot, e.g. ".pdf". */
  extension: string;
  content: Buffer;
  sizeBytes: number;
  sha256: string;
  scan: 'clean' | 'skipped';
}

function reject(path: string, message: string, detail: string = message): never {
  throw new ValidationError(message, [{ path, message: detail }]);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function normalizeMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return MIME_ALIASES.get(base) ?? base;
}

export function isAllowedUploadType(mimeType: string): boolean {
  return ALLOWED_TYPES.has(mimeType);
}

/** Reduces a client-supplied name to a plain, displayable base name. */
export function sanitizeFileName(raw: string): string {
  const base = raw.normalize('NFC').split(/[\\/]/).pop() ?? '';
  const clean = base
    // Control characters and invisible format characters (including bidi overrides).
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  let name = clean;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = `_${name}`;
  if (name.length > MAX_NAME_LENGTH) {
    const ext = extensionOf(name);
    const suffix = ext && ext.length <= 10 ? `.${ext}` : '';
    name = name.slice(0, MAX_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
  }
  return name;
}

function withExtension(name: string, type: AllowedType): string {
  if (type.extensions.includes(extensionOf(name))) return name;
  const suffix = `.${type.extensions[0] ?? 'bin'}`;
  return name.slice(0, MAX_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
}

function tooLarge(maxBytes: number): never {
  const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  return reject('contentBase64', `File exceeds the ${mb} MB limit`, 'File too large');
}

/** Strict base64 decoding that refuses oversized input before allocating it. */
export function decodeBase64Upload(encoded: string, maxBytes: number = MAX_UPLOAD_BYTES): Buffer {
  const data = encoded.replace(/^data:[^,]{0,200};base64,/, '').replace(/[\r\n]/g, '');
  if (data.length > Math.ceil(maxBytes / 3) * 4) tooLarge(maxBytes);
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const body = data.slice(0, data.length - padding);
  if (
    /[^A-Za-z0-9+/]/.test(body) ||
    body.length % 4 === 1 ||
    (padding > 0 && data.length % 4 !== 0)
  ) {
    reject('contentBase64', 'Invalid file content', 'Must be base64 encoded');
  }
  const content = Buffer.from(data, 'base64');
  if (content.length === 0) reject('contentBase64', 'File is empty');
  if (content.length > maxBytes) tooLarge(maxBytes);
  return content;
}

function startsWith(content: Buffer, bytes: readonly number[], offset = 0): boolean {
  return (
    content.length >= offset + bytes.length && bytes.every((b, i) => content[offset + i] === b)
  );
}

function ascii(content: Buffer, start: number, end: number): string {
  return content.subarray(start, end).toString('latin1');
}

function isExecutable(content: Buffer): boolean {
  if (ascii(content, 0, 2) === '#!') return true;
  if (startsWith(content, [0x7f, 0x45, 0x4c, 0x46])) return true; // ELF
  if (startsWith(content, [0x00, 0x61, 0x73, 0x6d])) return true; // WebAssembly
  if (content.length >= 4) {
    const magic = content.readUInt32BE(0);
    // Mach-O (both byte orders), fat Mach-O and Java class files.
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) return true;
  }
  // DOS/PE: "MZ" followed by binary header bytes (plain text may legitimately start with "MZ").
  return ascii(content, 0, 2) === 'MZ' && content.subarray(0, 64).includes(0);
}

const ACTIVE_MARKUP =
  /<!(?:doctype\s+(?:html|svg))|<\s*(?:html|head|body|script|iframe|frame|object|embed|svg|math|meta|link|style|base|form|applet)\b|<\?xml|<\?php/i;

function checkText(content: Buffer): void {
  if (content.includes(0)) {
    reject('contentBase64', 'Text files cannot contain binary data');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    reject('contentBase64', 'Text files must be UTF-8 encoded');
  }
  if (ACTIVE_MARKUP.test(text)) {
    reject('contentBase64', 'HTML, SVG and script content is not allowed');
  }
}

interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

function badZip(): never {
  return reject('contentBase64', 'The archive is damaged or unsupported');
}

function readZipDirectory(content: Buffer): ZipEntry[] {
  let eocd = -1;
  for (let i = content.length - 22; i >= Math.max(0, content.length - 65_557); i -= 1) {
    if (content.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) badZip();
  const count = content.readUInt16LE(eocd + 10);
  if (count > MAX_ZIP_ENTRIES) reject('contentBase64', 'The archive contains too many files');
  let offset = content.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > eocd || content.readUInt32LE(offset) !== 0x02014b50) badZip();
    const nameLength = content.readUInt16LE(offset + 28);
    const next =
      offset +
      46 +
      nameLength +
      content.readUInt16LE(offset + 30) +
      content.readUInt16LE(offset + 32);
    if (next > eocd) badZip();
    entries.push({
      flags: content.readUInt16LE(offset + 8),
      method: content.readUInt16LE(offset + 10),
      compressedSize: content.readUInt32LE(offset + 20),
      size: content.readUInt32LE(offset + 24),
      offset: content.readUInt32LE(offset + 42),
      name: content.subarray(offset + 46, offset + 46 + nameLength).toString('utf8'),
    });
    offset = next;
  }
  return entries;
}

/** Inflates every entry against a fixed budget, so lying size headers cannot hide a zip bomb. */
function checkZip(content: Buffer, type: AllowedType): void {
  const entries = readZipDirectory(content);
  const bomb = (): never => reject('contentBase64', 'The archive expands to too much data');
  if (entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_ZIP_INFLATED_BYTES) bomb();
  const seen = new Set<number>();
  const names = new Set<string>();
  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, '/');
    if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').includes('..')) {
      reject('contentBase64', 'The archive contains unsafe file paths');
    }
    if (entry.flags & 1) reject('contentBase64', 'Encrypted archives are not supported');
    if (seen.has(entry.offset)) badZip();
    seen.add(entry.offset);
    const lower = name.toLowerCase();
    names.add(lower);
    const ext = extensionOf(lower.replace(/[\s.]+$/, ''));
    if (EXECUTABLE_EXTENSIONS.has(ext) || lower.endsWith('vbaproject.bin')) {
      reject(
        'contentBase64',
        'Archives and documents containing programs or macros are not allowed',
      );
    }
    if (type.kind === 'zip' && MARKUP_EXTENSIONS.has(ext) && ext !== 'xml') {
      reject('contentBase64', 'Archives containing HTML or SVG files are not allowed');
    }

    if (entry.offset + 30 > content.length || content.readUInt32LE(entry.offset) !== 0x04034b50) {
      badZip();
    }
    const start =
      entry.offset +
      30 +
      content.readUInt16LE(entry.offset + 26) +
      content.readUInt16LE(entry.offset + 28);
    if (start + entry.compressedSize > content.length) badZip();
    const data = content.subarray(start, start + entry.compressedSize);
    let inflated: Buffer;
    if (entry.method === 0) {
      inflated = data;
    } else if (entry.method === 8) {
      try {
        inflated = inflateRawSync(data, { maxOutputLength: Math.max(1, entry.size) });
      } catch (error) {
        if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') bomb();
        badZip();
      }
    } else {
      badZip();
    }
    if (inflated.length !== entry.size) badZip();
    if (type.kind === 'zip' && isExecutable(inflated)) {
      reject('contentBase64', 'Archives containing programs are not allowed');
    }
  }
  if (type.kind === 'ooxml') {
    if (!names.has('[content_types].xml') || !names.has(type.mainPart ?? '')) mismatch();
  }
}

function mismatch(): never {
  return reject(
    'contentBase64',
    'File content does not match its declared type',
    'File content does not match its declared type',
  );
}

function hasSignature(kind: Kind, content: Buffer): boolean {
  switch (kind) {
    case 'pdf':
      return ascii(content, 0, 5) === '%PDF-';
    case 'png':
      return startsWith(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpeg':
      return startsWith(content, [0xff, 0xd8, 0xff]);
    case 'gif':
      return ['GIF87a', 'GIF89a'].includes(ascii(content, 0, 6));
    case 'webp':
      return ascii(content, 0, 4) === 'RIFF' && ascii(content, 8, 12) === 'WEBP';
    case 'ole':
      return startsWith(content, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'ooxml':
    case 'zip':
      return startsWith(content, [0x50, 0x4b, 0x03, 0x04]);
    case 'text':
      return true;
  }
}

/** Validates name, type, size and content. Does not scan for malware; see validateUpload. */
export function inspectUpload(
  input: { fileName: string; mimeType: string; content: Buffer },
  policy: UploadPolicy = {},
): Omit<SafeUpload, 'scan'> {
  const { content } = input;
  const name = sanitizeFileName(input.fileName);
  if (!name) reject('fileName', 'fileName is required', 'Required');
  const ext = extensionOf(name);
  if (EXECUTABLE_EXTENSIONS.has(ext)) reject('fileName', 'Executable files are not allowed');
  if (MARKUP_EXTENSIONS.has(ext)) reject('fileName', 'HTML, SVG and XML files are not allowed');

  let mimeType = normalizeMimeType(input.mimeType);
  // Windows labels CSV files as Excel.
  if (mimeType === 'application/vnd.ms-excel' && ext === 'csv') mimeType = 'text/csv';
  const type = ALLOWED_TYPES.get(mimeType);
  if (!type || (policy.allowedTypes && !policy.allowedTypes.includes(mimeType))) {
    reject('mimeType', 'Unsupported file type', ALLOWED_DESCRIPTION);
  }

  const maxBytes = policy.maxBytes ?? MAX_UPLOAD_BYTES;
  if (content.length === 0) reject('contentBase64', 'File is empty');
  if (content.length > maxBytes) tooLarge(maxBytes);
  if (isExecutable(content)) reject('contentBase64', 'Executable files are not allowed');
  if (!hasSignature(type.kind, content)) mismatch();

  if (type.kind === 'text') checkText(content);
  else if (type.kind === 'zip' || type.kind === 'ooxml') checkZip(content, type);
  else if (
    mimeType.startsWith('image/') &&
    /<(?:script|html|svg|iframe)[\s>]/i.test(content.toString('latin1'))
  ) {
    // Images can be shown inline (avatars), so refuse ones carrying markup.
    reject('contentBase64', 'HTML, SVG and script content is not allowed');
  }

  return {
    fileName: withExtension(name, type),
    mimeType,
    extension: `.${type.extensions[0] ?? 'bin'}`,
    content,
    sizeBytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

// ---------------------------------------------------------------------------
// ClamAV (clamd INSTREAM)
// ---------------------------------------------------------------------------

const CLAMAV_CHUNK = 64 * 1024;

function envInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function clamdInstream(host: string, port: number, timeoutMs: number, content: Buffer) {
  return new Promise<string>((resolve, rejectScan) => {
    const socket = connect({ host, port });
    const received: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) rejectScan(error);
      else resolve(Buffer.concat(received).toString('utf8').replace(/\0.*$/s, '').trim());
    };
    const timer = setTimeout(() => finish(new Error('timeout')), timeoutMs);
    socket.on('error', (error) => finish(error));
    socket.on('data', (chunk: Buffer) => {
      received.push(chunk);
      size += chunk.length;
      if (chunk.includes(0) || size > 4096) finish(null);
    });
    socket.on('close', () => finish(null));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < content.length; offset += CLAMAV_CHUNK) {
        const chunk = content.subarray(offset, offset + CLAMAV_CHUNK);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}

/**
 * Scans with clamd when CLAMAV_HOST is set. Fails closed: if the scanner is configured but gives
 * anything other than a clean answer, the file is refused.
 */
export async function scanForMalware(
  content: Buffer,
  env: NodeJS.ProcessEnv = process.env,
): Promise<'clean' | 'skipped'> {
  const host = env.CLAMAV_HOST?.trim();
  if (!host) return 'skipped';
  const port = envInt(env.CLAMAV_PORT, 3310, 1, 65_535);
  const timeoutMs = envInt(env.CLAMAV_TIMEOUT_MS, 10_000, 100, 60_000);
  let reply: string;
  try {
    reply = await clamdInstream(host, port, timeoutMs, content);
  } catch {
    reply = '';
  }
  if (reply === 'stream: OK') return 'clean';
  if (/^stream: .+ FOUND$/.test(reply)) {
    reject('contentBase64', 'This file was rejected by the malware scanner');
  }
  throw new ServiceUnavailableError(
    'File scanning is unavailable right now. Try uploading again shortly.',
  );
}

export async function validateUpload(
  input: UploadInput,
  policy: UploadPolicy = {},
): Promise<SafeUpload> {
  const content = decodeBase64Upload(input.contentBase64, policy.maxBytes ?? MAX_UPLOAD_BYTES);
  const inspected = inspectUpload({ ...input, content }, policy);
  return { ...inspected, scan: await scanForMalware(content) };
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Headers that make the browser save the file and never render or sniff it. */
export function downloadHeaders(fileName: string, mimeType: string): Record<string, string> {
  const name = sanitizeFileName(fileName) || 'download';
  const fallback = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
  return {
    'Content-Type': isAllowedUploadType(mimeType) ? mimeType : 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${rfc5987(name)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
  };
}
