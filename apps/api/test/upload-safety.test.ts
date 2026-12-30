import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_XLSX_INFLATED_BYTES, parseXlsx } from '../src/crm/tabular';
import { newStorageKey, resolveStoragePath } from '../src/files/file-storage';
import {
  decodeBase64Upload,
  downloadHeaders,
  inspectUpload,
  sanitizeFileName,
  scanForMalware,
} from '../src/files/upload-safety';
import { EXE, PDF, PNG, XLSX_MIME, makeXlsx, makeZip, sheetXml } from './upload-fixtures';

const inspect = (fileName: string, mimeType: string, content: Buffer | string) =>
  inspectUpload({ fileName, mimeType, content: Buffer.from(content) });

describe('upload inspection', () => {
  it('accepts allowed files whose content matches', () => {
    expect(inspect('a.pdf', 'application/pdf', PDF).extension).toBe('.pdf');
    expect(inspect('a.PNG', 'image/png', PNG).fileName).toBe('a.PNG');
    expect(inspect('a.txt', 'text/plain; charset=utf-8', 'héllo, 1 < 2').mimeType).toBe(
      'text/plain',
    );
    expect(inspect('a.csv', 'application/vnd.ms-excel', 'a,b\n1,2').mimeType).toBe('text/csv');
    expect(inspect('a.xlsx', XLSX_MIME, makeXlsx()).extension).toBe('.xlsx');
    expect(
      inspect('a.zip', 'application/x-zip-compressed', makeZip({ 'a.txt': 'hi' })).mimeType,
    ).toBe('application/zip');
  });

  it('refuses content that does not match the declared type', () => {
    expect(() => inspect('a.pdf', 'application/pdf', PNG)).toThrow(/does not match/);
    expect(() => inspect('a.png', 'image/png', 'not an image')).toThrow(/does not match/);
    expect(() => inspect('a.webp', 'image/webp', 'RIFF0000WAVEfmt ')).toThrow(/does not match/);
    expect(() => inspect('a.xlsx', XLSX_MIME, makeZip({ 'a.txt': 'hi' }))).toThrow(
      /does not match/,
    );
  });

  it('refuses executables, HTML and SVG', () => {
    expect(() => inspect('a.exe', 'application/pdf', PDF)).toThrow(/Executable/);
    expect(() => inspect('a.pdf', 'application/pdf', EXE)).toThrow(/Executable/);
    expect(() => inspect('a.txt', 'text/plain', '#!/bin/sh\necho')).toThrow(/Executable/);
    expect(() => inspect('a.svg', 'image/svg+xml', '<svg/>')).toThrow(/SVG/);
    expect(() => inspect('a', 'text/html', '<html></html>')).toThrow(/Unsupported/);
    expect(() => inspect('a.txt', 'text/plain', '<!DOCTYPE html><p>x')).toThrow(/HTML/);
    expect(() => inspect('a.txt', 'text/plain', '<?xml version="1.0"?><svg></svg>')).toThrow();
    expect(() =>
      inspect('a.png', 'image/png', Buffer.concat([PNG, Buffer.from('<script>x</script>')])),
    ).toThrow(/script/);
  });

  it('requires valid UTF-8 text without NUL', () => {
    expect(() => inspect('a.txt', 'text/plain', 'a\0b')).toThrow(/binary/);
    expect(() => inspect('a.txt', 'text/plain', Buffer.from([0x61, 0xff, 0xfe]))).toThrow(/UTF-8/);
  });

  it('refuses unsafe archives', () => {
    const zip = (content: Buffer) => inspect('a.zip', 'application/zip', content);
    expect(() => zip(makeZip({ '../evil.txt': 'x' }))).toThrow(/unsafe/);
    expect(() => zip(makeZip({ 'run.exe': 'x' }))).toThrow(/programs/);
    expect(() => zip(makeZip({ 'run.dat': EXE }))).toThrow(/programs/);
    expect(() => zip(makeZip({ 'a.txt': 'x'.repeat(10_000) }, { declaredSize: 10 }))).toThrow(
      /too much/,
    );
    expect(() => zip(makeZip({ 'a.txt': 'x' }, { declaredSize: 500 * 1024 * 1024 }))).toThrow(
      /too much/,
    );
  });

  it('enforces size and strict base64', () => {
    expect(decodeBase64Upload('aGk=')).toEqual(Buffer.from('hi'));
    expect(decodeBase64Upload('data:text/plain;base64,aGk=')).toEqual(Buffer.from('hi'));
    expect(() => decodeBase64Upload('a$b!')).toThrow(/Invalid/);
    expect(() => decodeBase64Upload('')).toThrow(/empty/);
    expect(() => decodeBase64Upload(Buffer.alloc(2000).toString('base64'), 1000)).toThrow(
      /exceeds/,
    );
    expect(() =>
      inspectUpload(
        { fileName: 'a.pdf', mimeType: 'application/pdf', content: PDF },
        { allowedTypes: ['image/png'] },
      ),
    ).toThrow(/Unsupported/);
  });

  it('sanitizes file names', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\Users\\x\\report.pdf')).toBe('report.pdf');
    expect(sanitizeFileName('inv\u202Efdp.exe')).toBe('invfdp.exe');
    expect(sanitizeFileName('a<b>"c".txt')).toBe('a_b__c_.txt');
    expect(sanitizeFileName('CON.txt')).toBe('_CON.txt');
    expect(sanitizeFileName(`${'a'.repeat(300)}.pdf`)).toMatch(/^a{196}\.pdf$/);
    expect(inspect('report', 'application/pdf', PDF).fileName).toBe('report.pdf');
  });

  it('builds safe download headers', () => {
    const headers = downloadHeaders('résumé "x".pdf', 'application/pdf');
    expect(headers['Content-Disposition']).toMatch(/^attachment; filename="r_sum_ _x_.pdf"/);
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Content-Security-Policy']).toContain('sandbox');
    expect(downloadHeaders('a.html', 'text/html')['Content-Type']).toBe('application/octet-stream');
  });

  it('keeps storage keys inside the root', () => {
    const key = newStorageKey('org-1');
    expect(key).toMatch(/^org\/org-1\/\d{4}\/\d{2}\/[0-9a-f]{48}$/);
    expect(newStorageKey('org-1')).not.toBe(key);
    expect(resolveStoragePath(tmpdir(), key)).not.toBeNull();
    expect(resolveStoragePath(tmpdir(), '../outside')).toBeNull();
  });
});

describe('ClamAV scanning', () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });

  /** Fake clamd that parses INSTREAM framing and answers once the terminator arrives. */
  async function fakeClamd(reply: string | null, seen: Buffer[] = []) {
    server = createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on('error', () => undefined);
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        expect(buffer.subarray(0, 10).toString()).toBe('zINSTREAM\0');
        let offset = 10;
        const parts: Buffer[] = [];
        while (offset + 4 <= buffer.length) {
          const length = buffer.readUInt32BE(offset);
          if (length === 0) {
            seen.push(Buffer.concat(parts));
            if (reply !== null) socket.end(`${reply}\0`);
            return;
          }
          if (offset + 4 + length > buffer.length) return;
          parts.push(buffer.subarray(offset + 4, offset + 4 + length));
          offset += 4 + length;
        }
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return {
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: String((server.address() as AddressInfo).port),
      CLAMAV_TIMEOUT_MS: '300',
    };
  }

  it('is skipped when not configured', async () => {
    expect(await scanForMalware(PDF, {})).toBe('skipped');
  });

  it('streams the whole file and accepts a clean answer', async () => {
    const seen: Buffer[] = [];
    const content = Buffer.alloc(200_000, 7);
    expect(await scanForMalware(content, await fakeClamd('stream: OK', seen))).toBe('clean');
    expect(seen[0]?.equals(content)).toBe(true);
  });

  it('rejects infected files', async () => {
    await expect(
      scanForMalware(PDF, await fakeClamd('stream: Test-Signature FOUND')),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it('fails closed on errors, silence and an unreachable scanner', async () => {
    await expect(
      scanForMalware(PDF, await fakeClamd('INSTREAM size limit exceeded. ERROR')),
    ).rejects.toMatchObject({
      status: 503,
    });
    server?.close();
    const env = await fakeClamd(null);
    await expect(scanForMalware(PDF, env)).rejects.toMatchObject({ status: 503 });
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    await expect(scanForMalware(PDF, env)).rejects.toMatchObject({ status: 503 });
  });
});

describe('XLSX parser limits', () => {
  it('still reads a normal workbook', () => {
    expect(parseXlsx(makeXlsx())).toEqual({
      headers: ['name'],
      rows: [{ name: 'Fictional Lead' }],
    });
  });

  it('caps decompressed output', () => {
    const bomb = makeXlsx(Buffer.alloc(MAX_XLSX_INFLATED_BYTES + 1024, 0x20));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(() => parseXlsx(bomb)).toThrow(/too large when decompressed/);
  });

  it('refuses out-of-range columns', () => {
    expect(() => parseXlsx(makeXlsx(sheetXml('ZZZZZZ1')))).toThrow(/column out of range/);
  });
});
