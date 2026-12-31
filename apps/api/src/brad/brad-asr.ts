import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { NotFoundError, ServiceUnavailableError } from '@scaleos/shared';

const ALLOWED_MODELS = new Set([
  'en-ru-uk.tzf.gz',
  'en-es-it-pt.tzf.gz',
  'hi-mr-ur.tzf.gz',
  'fr-de.tzf.gz',
  'ar.tzf.gz',
  'zh.tzf.gz',
  'ja.tzf.gz',
  'ko.tzf.gz',
  'id-ms.tzf.gz',
  'tr-az.tzf.gz',
  'pl-cs-sk.tzf.gz',
  'nl-sv-no-da-is-af.tzf.gz',
  'gu-bn-pa-si-or-as.tzf.gz',
  'ta-te-kn-ml.tzf.gz',
  'vi.tzf.gz',
]);

const UPSTREAM_BASES = [
  'https://dkaraush.github.io/tinyasr/models',
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models',
];

const CACHE_DIR = resolve(process.cwd(), '.data', 'tinyasr');
const inflight = new Map<string, Promise<string>>();

/**
 * Resolve a whitelisted tinyasr model file from local disk cache, downloading it on first request.
 */
export async function getTinyAsrModelPath(file: string): Promise<string> {
  if (!ALLOWED_MODELS.has(file)) {
    throw new NotFoundError('Unknown speech model.');
  }

  const target = join(CACHE_DIR, file);
  if (existsSync(target)) return target;

  const existing = inflight.get(file);
  if (existing) return existing;

  const download = (async () => {
    await mkdir(CACHE_DIR, { recursive: true });
    for (const base of UPSTREAM_BASES) {
      try {
        const res = await fetch(`${base}/${file}`, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength < 1024) continue;
        const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmp, buf);
        await rename(tmp, target);
        return target;
      } catch {
        // Try next mirror
      }
    }
    throw new ServiceUnavailableError('Could not download the tinyasr speech model.');
  })();

  inflight.set(file, download);
  try {
    return await download;
  } finally {
    inflight.delete(file);
  }
}

export function streamTinyAsrModel(filePath: string) {
  return createReadStream(filePath);
}
