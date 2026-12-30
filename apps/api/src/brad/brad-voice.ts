/**
 * Brad speaks with Ultron's voice: the same Edge neural voice, pitch and rate, then the same
 * metallic effect (comb, doubled voice, low boost, ring) as OpenUltron's ultron_voice.py.
 * Audio is raw 24 kHz PCM, so no decoder or DSP library is needed.
 */
import { randomBytes } from 'node:crypto';
import { edgeTokenV2 } from './edge-token';
import { request } from 'node:https';
import type { Socket } from 'node:net';

const TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM = '143.0.3650.75';
const VOICE = 'en-US-ChristopherNeural';
const HINDI_VOICE = 'hi-IN-MadhurNeural';
const OUTPUT = 'audio-24khz-48kbitrate-mono-mp3';
const MAX_CACHE = 64;

const shortCache = new Map<string, Buffer>();
let clockSkewMs = 0;

/** A small WebSocket client, because the voice service requires browser-style headers. */
function openSocket(): Promise<{
  socket: Socket;
  send: (text: string) => void;
  onData: (fn: (opcode: number, data: Buffer) => void) => void;
}> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const req = request({
      host: 'speech.platform.bing.com',
      path:
        '/consumer/speech/synthesize/readaloud/edge/v1' +
        `?TrustedClientToken=${TOKEN}&Sec-MS-GEC=${edgeTokenV2((Date.now() + clockSkewMs) / 1000, TOKEN)}&Sec-MS-GEC-Version=2-${CHROMIUM}&ConnectionId=${randomBytes(16).toString('hex')}`,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM} Safari/537.36 Edg/${CHROMIUM}`,
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()};`,
      },
    });
    req.on('upgrade', (_res, socket: Socket) => {
      let buffer = Buffer.alloc(0);
      let handler: ((opcode: number, data: Buffer) => void) | null = null;
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        for (;;) {
          if (buffer.length < 2) return;
          const opcode = (buffer[0] ?? 0) & 0x0f;
          let length = (buffer[1] ?? 0) & 0x7f;
          let offset = 2;
          if (length === 126) {
            if (buffer.length < 4) return;
            length = buffer.readUInt16BE(2);
            offset = 4;
          } else if (length === 127) {
            if (buffer.length < 10) return;
            length = Number(buffer.readBigUInt64BE(2));
            offset = 10;
          }
          if (buffer.length < offset + length) return;
          const payload = buffer.subarray(offset, offset + length);
          buffer = buffer.subarray(offset + length);
          handler?.(opcode, payload);
        }
      });
      const send = (text: string) => {
        const body = Buffer.from(text);
        const mask = randomBytes(4);
        const masked = Buffer.alloc(body.length);
        for (let i = 0; i < body.length; i += 1) masked[i] = (body[i] ?? 0) ^ (mask[i % 4] ?? 0);
        const head = body.length < 126 ? Buffer.from([0x81, 0x80 | body.length]) : Buffer.alloc(4);
        if (body.length >= 126) {
          head[0] = 0x81;
          head[1] = 0x80 | 126;
          head.writeUInt16BE(body.length, 2);
        }
        socket.write(Buffer.concat([head, mask, masked]));
      };
      resolve({ socket, send, onData: (fn) => (handler = fn) });
    });
    req.on('response', (res) => {
      const serverDate = res.headers.date ? Date.parse(res.headers.date) : NaN;
      if (!Number.isNaN(serverDate)) clockSkewMs = serverDate - Date.now();
      reject(new Error(`voice_handshake_${res.statusCode}`));
    });
    req.on('error', () => reject(new Error('voice_unavailable')));
    req.setTimeout(10_000, () => req.destroy());
    req.end();
  });
}

const escapeXml = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex -- control characters are not valid in SSML
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Same rule as Ultron: Devanagari, or mostly Hindi words in Latin letters, gets the Hindi voice. */
export function isHindi(text: string): boolean {
  if (/[\u0900-\u097f]/.test(text)) return true;
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hindi = new Set([
    'hai',
    'haan',
    'nahi',
    'nahin',
    'kya',
    'aap',
    'main',
    'mein',
    'ka',
    'ki',
    'ke',
    'ko',
    'aur',
    'sir',
    'theek',
    'accha',
    'kar',
    'raha',
    'hoon',
    'baat',
    'koi',
    'abhi',
  ]);
  const hits = words.filter((w) => hindi.has(w)).length;
  return hits >= 2 && hits >= 0.25 * words.length;
}

async function fetchPcm(text: string, retried = false): Promise<Buffer> {
  let connection: Awaited<ReturnType<typeof openSocket>>;
  try {
    connection = await openSocket();
  } catch (error) {
    // A 403 usually means clock drift; the skew is corrected from the server date, so retry once.
    if (!retried && error instanceof Error && error.message === 'voice_handshake_403')
      return fetchPcm(text, true);
    throw error;
  }
  const { socket, send, onData } = connection;
  return new Promise((resolve, reject) => {
    const id = randomBytes(16).toString('hex');
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('voice_timeout'));
    }, 15000);
    const stamp = () => new Date().toString();
    onData((opcode, data) => {
      if (opcode === 1) {
        if (data.toString().includes('Path:turn.end')) {
          clearTimeout(timer);
          socket.end();
          resolve(Buffer.concat(chunks));
        }
        return;
      }
      if (opcode !== 2 || data.length < 2) return;
      const headerLength = data.readUInt16BE(0);
      if (
        data
          .subarray(2, 2 + headerLength)
          .toString()
          .includes('Path:audio')
      )
        chunks.push(data.subarray(2 + headerLength));
    });
    socket.on('error', () => {
      clearTimeout(timer);
      reject(new Error('voice_unavailable'));
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (chunks.length === 0) reject(new Error('voice_unavailable'));
    });
    send(
      `X-Timestamp:${stamp()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: OUTPUT,
              },
            },
          },
        }),
    );
    const voice = isHindi(text) ? HINDI_VOICE : VOICE;
    send(
      `X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${stamp()}Z\r\nPath:ssml\r\n\r\n` +
        `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voice}'>` +
        `<prosody pitch='-12Hz' rate='-6%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>\r\n`,
    );
  });
}

/** Short lines Brad says often are kept, as Ultron keeps them. Returns MP3; the browser applies the effect. */
export async function speak(text: string): Promise<Buffer> {
  const cached = shortCache.get(text);
  if (cached) return cached;
  const audio = await fetchPcm(text);
  if (audio.length === 0) throw new Error('voice_unavailable');
  if (text.length <= 60) {
    if (shortCache.size >= MAX_CACHE) shortCache.delete(shortCache.keys().next().value as string);
    shortCache.set(text, audio);
  }
  return audio;
}
