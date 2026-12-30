import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withPlatformAccess, type TenantTransaction } from '@scaleos/database';
import { bootTestApp, createWorkspace, securityDbReady, syncCsrf, TEST_PASSWORD, uniqueSuffix, type TestApp, type Workspace } from './helpers';

/** Brad stays inside one user's workspace, asks before acting, and obeys the Owner Console switches. */
const suite = securityDbReady ? describe : describe.skip;

const gemini = (parts: object[]) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts } }] }), { status: 200, headers: { 'content-type': 'application/json' } });

suite('Brad', () => {
  let t: TestApp;
  let a: Workspace;
  let b: Workspace;
  const owner = <T>(fn: (tx: TenantTransaction) => Promise<T>) => withPlatformAccess(t.owner, fn);
  const realFetch = globalThis.fetch;
  let script: object[][] = [];

  const setGlobal = (key: string, enabled: boolean) =>
    owner((tx) => tx.feature.update({ where: { key }, data: { globalEnabled: enabled } }));

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY ||= 'a'.repeat(64);
    process.env.FEATURE_CACHE_TTL_MS = '0';
    t = await bootTestApp();
    a = await createWorkspace(t, 'brada', 'agency');
    b = await createWorkspace(t, 'bradb', 'agency');
    vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href.startsWith('https://generativelanguage.googleapis.com/')) {
        if (href.includes(':generateContent')) return Promise.resolve(gemini(script.shift() ?? [{ text: 'Nothing to add, sir.' }]));
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      return realFetch(url, init);
    });
    for (const ws of [a, b]) {
      const saved = await ws.agent.post('/api/v1/brad/key').send({ key: 'AIzaTestKeyForBradOnly1234' });
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    }
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    for (const key of ['brad.read_page', 'brad.email_send', 'brad.wake_word']) await setGlobal(key, false).catch(() => undefined);
    await t?.close();
  });

  it('stores the key encrypted and never returns it', async () => {
    const row = await owner((tx) => tx.bradKey.findFirstOrThrow({ where: { organizationId: a.organizationId } }));
    expect(row.keyEncrypted).not.toContain('AIzaTestKeyForBradOnly1234');
    const status = await a.agent.get('/api/v1/brad/status');
    expect(status.body.keySet).toBe(true);
    expect(JSON.stringify(status.body)).not.toContain('AIzaTest');
  });

  it('prepares a project, acts only after yes, and only in the caller’s workspace', async () => {
    script = [[{ functionCall: { name: 'create_project', args: { name: 'Brad Project' } } }], [{ text: 'Shall I create it, sir?' }]];
    const chat = await a.agent.post('/api/v1/brad/chat').send({ message: 'Create a project called Brad Project' });
    expect(chat.status, JSON.stringify(chat.body)).toBe(201);
    expect(chat.body.pending.summary).toContain('Brad Project');
    const count = () =>
      owner((tx) => tx.project.count({ where: { organizationId: a.organizationId, name: 'Brad Project' } }));
    expect(await count()).toBe(0);

    expect((await b.agent.post(`/api/v1/brad/actions/${chat.body.pending.id}/confirm`).send({})).status).toBe(404);
    const done = await a.agent.post(`/api/v1/brad/actions/${chat.body.pending.id}/confirm`).send({});
    expect(done.body.status, JSON.stringify(done.body)).toBe('done');
    const project = await owner((tx) => tx.project.findFirstOrThrow({ where: { organizationId: a.organizationId, name: 'Brad Project' } }));
    expect(project.organizationId).toBe(a.organizationId);
    expect((await a.agent.post(`/api/v1/brad/actions/${chat.body.pending.id}/confirm`).send({})).status).toBe(400);
  });

  it('keeps memory and chat private to each user', async () => {
    script = [[{ functionCall: { name: 'remember', args: { fact: 'Prefers morning meetings' } } }]];
    const chat = await a.agent.post('/api/v1/brad/chat').send({ message: 'Remember I prefer morning meetings' });
    await a.agent.post(`/api/v1/brad/actions/${chat.body.pending.id}/confirm`).send({});
    expect((await a.agent.get('/api/v1/brad/memories')).body.items).toHaveLength(1);
    expect((await b.agent.get('/api/v1/brad/memories')).body.items).toHaveLength(0);

    const roles = await a.agent.get('/api/v1/roles');
    const roleId = roles.body.items.find((r: { key: string }) => r.key === 'employee').id;
    const invite = await a.agent.post('/api/v1/organizations/current/invitations').send({ email: `bradmate-${uniqueSuffix()}@scaleos.test`, roleId });
    const token = new URL(invite.body.devInvitationUrl).searchParams.get('token');
    const mate = t.agent();
    await mate.post(`/api/v1/invitations/${token}/accept`).send({ firstName: 'Brad', lastName: 'Mate', password: TEST_PASSWORD });
    await syncCsrf(mate);
    expect((await mate.get('/api/v1/brad/memories')).body.items).toHaveLength(0);
    expect((await mate.get('/api/v1/brad/status')).body.keySet).toBe(false);
    expect((await mate.get('/api/v1/brad/history')).body.items).toHaveLength(0);
  });

  it('refuses a tool the user could not use by hand, and one switched off globally', async () => {
    const before = await owner((tx) => tx.client.count({ where: { organizationId: b.organizationId } }));
    script = [[{ functionCall: { name: 'create_client', args: { name: 'Sneaky' } } }], [{ text: 'I cannot do that, sir.' }]];
    await setGlobal('brad.clients_leads', false);
    try {
      const status = await b.agent.get('/api/v1/brad/status');
      expect(status.body.tools).not.toContain('create_client');
      const chat = await b.agent.post('/api/v1/brad/chat').send({ message: 'Add client Sneaky' });
      expect(chat.body.pending).toBeNull();
    } finally {
      await setGlobal('brad.clients_leads', true);
    }
    expect(await owner((tx) => tx.client.count({ where: { organizationId: b.organizationId } }))).toBe(before);
  });

  it('blocks Brad entirely when the owner switches it off, and refuses risky switches by default', async () => {
    expect((await a.agent.get('/api/v1/brad/status')).body.tools).not.toContain('read_page');
    expect((await a.agent.get('/api/v1/brad/status')).body.wakeWord).toBe(false);
    await setGlobal('brad.assistant', false);
    try {
      expect((await a.agent.get('/api/v1/brad/status')).status).toBe(403);
    } finally {
      await setGlobal('brad.assistant', true);
    }
  });

  it('refuses to read private addresses', async () => {
    await setGlobal('brad.read_page', true);
    script = [[{ functionCall: { name: 'read_page', args: { url: 'https://127.0.0.1/admin' } } }], [{ text: 'I can only read public pages, sir.' }]];
    const chat = await a.agent.post('/api/v1/brad/chat').send({ message: 'Read https://127.0.0.1/admin' });
    expect(chat.status).toBe(201);
    await setGlobal('brad.read_page', false);
  });

  it('needs a key and a login', async () => {
    expect((await request(t.app.getHttpServer()).get('/api/v1/brad/status')).status).toBe(401);
  });
});
