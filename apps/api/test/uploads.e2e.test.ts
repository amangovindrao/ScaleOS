import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withPlatformAccess, type TenantTransaction } from '@scaleos/database';
import { FEATURES, LIMITS } from '@scaleos/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bootTestApp,
  createWorkspace,
  idOf,
  securityDbReady,
  type TestApp,
  type Workspace,
} from './helpers';
import { EXE, PDF, PNG } from './upload-fixtures';

const suite = securityDbReady ? describe : describe.skip;

const body = (fileName: string, mimeType: string, content: Buffer | string) => ({
  fileName,
  mimeType,
  contentBase64: Buffer.from(content).toString('base64'),
});

function expectSafeDownload(headers: Record<string, string>) {
  expect(headers['content-disposition']).toMatch(/^attachment;/);
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['content-security-policy']).toContain('sandbox');
}

suite('Safe uploads', () => {
  let t: TestApp;
  let a: Workspace;
  let b: Workspace;
  let dir: string;
  let fileId: string;
  let leadId: string;

  const owner = <T>(fn: (tx: TenantTransaction) => Promise<T>) => withPlatformAccess(t.owner, fn);

  async function setOverride(
    organizationId: string,
    key: string,
    value: { enabled: boolean; limitValue?: number } | null,
  ) {
    await owner(async (tx) => {
      const feature = await tx.feature.findUniqueOrThrow({ where: { key } });
      await tx.organizationFeatureEntitlement.deleteMany({
        where: { organizationId, featureId: feature.id },
      });
      if (value) {
        await tx.organizationFeatureEntitlement.create({
          data: {
            organizationId,
            featureId: feature.id,
            enabled: value.enabled,
            limitValue: value.limitValue ?? null,
            source: 'override',
          },
        });
      }
    });
  }

  beforeAll(async () => {
    if (!process.env.APP_ENCRYPTION_KEY) {
      process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    }
    dir = mkdtempSync(join(tmpdir(), 'scaleos-uploads-'));
    process.env.UPLOAD_DIR = dir;
    process.env.CLAMAV_HOST = '';
    process.env.FEATURE_CACHE_TTL_MS = '0';
    t = await bootTestApp();
    a = await createWorkspace(t, 'files-a');
    b = await createWorkspace(t, 'files-b');
    leadId = idOf((await a.agent.post('/api/v1/crm/leads').send({ name: 'Fictional Lead' })).body);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('uploads, lists and downloads a file', async () => {
    const res = await a.agent
      .post('/api/v1/files')
      .send(body('../../brief.pdf', 'application/pdf', PDF));
    expect(res.status).toBe(201);
    fileId = res.body.file.id as string;
    expect(res.body.file).toMatchObject({
      fileName: 'brief.pdf',
      mimeType: 'application/pdf',
      sizeBytes: PDF.length,
      uploadedBy: a.userId,
    });
    expect(JSON.stringify(res.body)).not.toContain('objectKey');

    const row = await owner((tx) => tx.fileObject.findUniqueOrThrow({ where: { id: fileId } }));
    expect(row.objectKey).toMatch(
      new RegExp(`^org/${a.organizationId}/\\d{4}/\\d{2}/[0-9a-f]{48}$`),
    );
    expect(existsSync(join(dir, row.objectKey))).toBe(true);

    const list = await a.agent.get('/api/v1/files');
    expect(list.body.items.map((item: { id: string }) => item.id)).toEqual([fileId]);
    expect(list.body.storageUsedBytes).toBe(PDF.length);

    const download = await a.agent.get(`/api/v1/files/${fileId}/download`).responseType('blob');
    expect(download.status).toBe(200);
    expectSafeDownload(download.headers);
    expect(Buffer.from(download.body as Buffer).equals(PDF)).toBe(true);
  });

  it('accepts files above the default 1 MB JSON limit and refuses those over 5 MB', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024, 0x20)]);
    const ok = await a.agent.post('/api/v1/files').send(body('big.pdf', 'application/pdf', big));
    expect(ok.status).toBe(201);
    await a.agent.delete(`/api/v1/files/${ok.body.file.id}`).expect(200);
    const huge = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024, 0x20)]);
    const refused = await a.agent
      .post('/api/v1/files')
      .send(body('huge.pdf', 'application/pdf', huge));
    expect(refused.status).toBe(400);
  });

  it('refuses spoofed and dangerous content', async () => {
    const cases = [
      body('photo.png', 'image/png', 'this is plain text'),
      body('report.pdf', 'application/pdf', EXE),
      body('page.html', 'text/html', '<html></html>'),
      body('logo.svg', 'image/svg+xml', '<svg></svg>'),
      body('notes.txt', 'text/plain', '<script>alert(1)</script>'),
    ];
    for (const payload of cases) {
      expect((await a.agent.post('/api/v1/files').send(payload)).status).toBe(400);
      expect(
        (await a.agent.post(`/api/v1/crm/leads/${leadId}/attachments`).send(payload)).status,
      ).toBe(400);
    }
  });

  it('hides files from other workspaces', async () => {
    expect((await b.agent.get('/api/v1/files')).body.items).toEqual([]);
    expect((await b.agent.get(`/api/v1/files/${fileId}/download`)).status).toBe(404);
    expect((await b.agent.delete(`/api/v1/files/${fileId}`)).status).toBe(404);
    expect(
      (await b.agent.get('/api/v1/files').set('x-organization-id', a.organizationId)).status,
    ).toBe(403);
    expect((await t.agent().get(`/api/v1/files/${fileId}/download`)).status).toBe(401);
    expect((await a.agent.get('/api/v1/files/not-a-uuid/download')).status).toBe(404);
  });

  it('validates lead attachments and serves them safely', async () => {
    const res = await a.agent
      .post(`/api/v1/crm/leads/${leadId}/attachments`)
      .send(body('notes.txt', 'text/plain', 'Call back on Monday'));
    expect(res.status).toBe(201);
    const url = `/api/v1/crm/leads/attachments/${res.body.id}`;
    const download = await a.agent.get(url);
    expect(download.status).toBe(200);
    expect(download.text).toBe('Call back on Monday');
    expectSafeDownload(download.headers);
    expect((await b.agent.get(url)).status).toBe(404);
    expect((await a.agent.get('/api/v1/files')).body.storageUsedBytes).toBe(PDF.length + 19);
  });

  it('enforces the storage limit for files and lead attachments', async () => {
    await setOverride(a.organizationId, LIMITS.storageMb, { enabled: true, limitValue: 1 });
    try {
      const payload = body(
        'large.pdf',
        'application/pdf',
        Buffer.concat([PDF, Buffer.alloc(1024 * 1024, 0x20)]),
      );
      for (const url of ['/api/v1/files', `/api/v1/crm/leads/${leadId}/attachments`]) {
        const res = await a.agent.post(url).send(payload);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('LIMIT_REACHED');
      }
      expect((await a.agent.get(`/api/v1/files/${fileId}/download`)).status).toBe(200);
    } finally {
      await setOverride(a.organizationId, LIMITS.storageMb, null);
    }
  });

  it('fails closed when the configured scanner is unreachable', async () => {
    process.env.CLAMAV_HOST = '127.0.0.1';
    process.env.CLAMAV_PORT = '1';
    process.env.CLAMAV_TIMEOUT_MS = '500';
    try {
      const res = await a.agent.post('/api/v1/files').send(body('a.pdf', 'application/pdf', PDF));
      expect(res.status).toBe(503);
    } finally {
      process.env.CLAMAV_HOST = '';
    }
  });

  it('checks avatars with the shared validator', async () => {
    const avatar = (type: string, content: Buffer) =>
      a.agent
        .post('/api/v1/users/me/avatar')
        .send({ dataUrl: `data:${type};base64,${content.toString('base64')}` });
    const wav = Buffer.concat([Buffer.from('RIFF0000WAVEfmt '), Buffer.alloc(32)]);
    expect((await avatar('image/webp', wav)).status).toBe(400);
    expect((await avatar('image/png', PNG)).status).toBeLessThan(300);
  });

  it('is gated by the delivery.projects feature', async () => {
    await setOverride(b.organizationId, FEATURES.deliveryProjects, { enabled: false });
    try {
      const res = await b.agent.get('/api/v1/files');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FEATURE_NOT_ENTITLED');
    } finally {
      await setOverride(b.organizationId, FEATURES.deliveryProjects, null);
    }
  });

  it('deletes a file and audits each step', async () => {
    const row = await owner((tx) => tx.fileObject.findUniqueOrThrow({ where: { id: fileId } }));
    expect((await a.agent.delete(`/api/v1/files/${fileId}`)).status).toBe(200);
    expect((await a.agent.get(`/api/v1/files/${fileId}/download`)).status).toBe(404);
    expect(existsSync(join(dir, row.objectKey))).toBe(false);
    const events = await owner((tx) =>
      tx.auditEvent.findMany({ where: { resourceId: fileId }, select: { action: true } }),
    );
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['files.uploaded', 'files.downloaded', 'files.deleted']),
    );
  });
});
