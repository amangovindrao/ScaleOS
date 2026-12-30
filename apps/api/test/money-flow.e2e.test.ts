import { createHash, createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  documentHash,
  runDueJobs,
  scheduleReminders,
  withPlatformAccess,
  type JobDeps,
  type OutgoingEmail,
  type TenantTransaction,
} from '@scaleos/database';
import { PLATFORM_DB_CLIENT, type PlatformDatabaseClient } from '../src/database/database.service';
import { isValidGstin } from '../src/finance/tax-logic';
import {
  bootTestApp,
  createWorkspace,
  idOf,
  securityDbReady,
  syncCsrf,
  TEST_PASSWORD,
  uniqueSuffix,
  type Agent,
  type TestApp,
  type Workspace,
} from './helpers';

/** Lead to reminder, end to end, for a freelancer and for an agency with two users. */
const suite = securityDbReady ? describe : describe.skip;

function fakeGstin(state: string): string {
  const base = `${state}AAAAA0000A1Z`;
  return [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    .map((c) => base + c)
    .find(isValidGstin) as string;
}
const cents = (v: string | number) => Math.round(Number(v) * 100);
const tokenOf = (url: string) => url.split('#')[1] as string;

suite('Lead to payment flow', () => {
  let t: TestApp;
  const owner = <T>(fn: (tx: TenantTransaction) => Promise<T>) => withPlatformAccess(t.owner, fn);

  async function call(agent: Agent, method: 'get' | 'post' | 'patch', path: string, body?: object) {
    const res = await agent[method](`/api/v1${path}`).send(body);
    if (res.status >= 300)
      throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }
  const pub = (token: string, action = '', body: object = {}) => {
    const server = request(t.app.getHttpServer());
    const req = action
      ? server.post(`/api/v1/public/client-link/${action}`).send(body)
      : server.get('/api/v1/public/client-link');
    return req.set('x-client-link', token);
  };
  async function sign(token: string) {
    const view = await pub(token);
    expect(view.status).toBe(200);
    expect(view.body.state).toBe('open');
    const otp = await pub(token, 'otp');
    expect(otp.status).toBe(200);
    const signed = await pub(token, 'sign', {
      signerName: 'Casey Client',
      otp: otp.body.devOtp,
      documentHash: view.body.documentHash,
      consent: true,
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    return signed.body.signature;
  }
  function jobs(ws: Workspace, sent: OutgoingEmail[], extra: Partial<JobDeps> = {}): JobDeps {
    return {
      platform: t.app.get<PlatformDatabaseClient>(PLATFORM_DB_CLIENT),
      app: t.appDb,
      webUrl: 'http://localhost:3000',
      onlyOrganizationId: ws.organizationId,
      mailer: (m) => {
        sent.push(m);
        return Promise.resolve();
      },
      ...extra,
    };
  }

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY ||= randomBytes(32).toString('hex');
    process.env.FEATURE_CACHE_TTL_MS = '0';
    t = await bootTestApp();
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllGlobals();
    await t?.close();
  });

  async function runFlow(
    ws: Workspace,
    worker: { agent: Agent; userId: string } | null,
    gst: boolean,
  ) {
    const a = ws.agent;
    if (gst) {
      await call(a, 'post', '/billing/tax-rules', {
        kind: 'gst',
        ruleKey: 'standard',
        label: 'GST 18%',
        sacCode: '998314',
        ratePercent: '18',
        effectiveFrom: '2020-01-01',
      });
      await call(a, 'post', '/billing/tax-rules', {
        kind: 'tds',
        ruleKey: 'prof',
        label: 'Professional fees',
        sectionCode: 'TEST-393',
        ratePercent: '10',
        effectiveFrom: '2020-01-01',
      });
      await call(a, 'patch', '/billing/settings/tax', {
        gstEnabled: true,
        gstin: fakeGstin('27'),
        defaultGstRuleKey: 'standard',
      });
    }
    await call(a, 'patch', '/billing/settings/reminders', {
      remindersEnabled: true,
      reminderOffsets: [-3, 0, 3],
    });

    // Lead
    const leadId = idOf(
      await call(a, 'post', '/crm/leads', {
        name: 'Casey Client',
        companyName: 'Fictional Co',
        email: 'casey@example.test',
      }),
    );
    const service = await call(a, 'post', '/services', {
      name: 'Website',
      sellingPrice: '10000.00',
    });

    // Proposal
    const proposal = await call(a, 'post', '/proposals', {
      leadId,
      title: 'Website build',
      scope: 'Five pages',
      contractBody: 'Test agreement text.',
      depositPercent: '50',
      items: [
        {
          serviceId: service.id,
          name: 'Website',
          quantity: '1',
          unitPrice: '10000.00',
          ...(gst ? { taxRate: '18' } : {}),
        },
      ],
    });
    if (gst) await call(a, 'patch', `/clients/${proposal.clientId}`, { gstin: fakeGstin('27') });
    const first = await call(a, 'post', `/proposals/${proposal.id}/send`, {});
    expect((await a.patch(`/api/v1/proposals/${proposal.id}`).send({ title: 'x' })).status).toBe(
      409,
    );
    await call(a, 'post', `/proposals/${proposal.id}/revise`);
    expect((await pub(tokenOf(first.link.url))).status).toBe(404);
    const sentLink = await call(a, 'post', `/proposals/${proposal.id}/send`, {});
    expect(sentLink.proposal.currentVersion).toBe(2);
    const token = tokenOf(sentLink.link.url);
    const stored = await owner((tx) =>
      tx.clientLink.findUniqueOrThrow({ where: { id: sentLink.link.id } }),
    );
    expect(stored.tokenHash).not.toContain(token.split('.')[1]);

    // Sign
    const view = await pub(token);
    const bad = await pub(token, 'sign', {
      signerName: 'Casey Client',
      otp: '000000',
      documentHash: view.body.documentHash,
      consent: true,
    });
    expect(bad.status).toBe(400);
    await sign(token);
    const signed = await call(a, 'get', `/proposals/${proposal.id}`);
    expect(signed.status).toBe('accepted');
    expect(signed.signatures[0].documentHash).toBe(documentHash(view.body.document));
    expect(signed.signatures[0].ipAddress).toBeTruthy();
    expect(signed.signatures[0].signedAt).toBeTruthy();
    await expect(
      owner((tx) =>
        tx.signatureRecord.update({
          where: { id: signed.signatures[0].id },
          data: { signerName: 'X' },
        }),
      ),
    ).rejects.toThrow();
    expect((await call(a, 'get', `/contracts/${signed.contractId}`)).status).toBe('active');

    // Deposit
    expect((await a.post(`/api/v1/proposals/${proposal.id}/start-project`).send({})).status).toBe(
      422,
    );
    const deposit = await call(a, 'post', `/billing/deposits/${signed.deposit.id}/payment`, {
      method: 'upi',
      referenceNumber: 'UTR1',
    });
    expect(cents(deposit.voucher.amount)).toBe(gst ? 590000 : 500000);
    expect(cents(deposit.voucher.taxAmount)).toBe(gst ? 90000 : 0);
    expect(
      (await a.get(`/api/v1/billing/receipt-vouchers/${deposit.voucher.id}/pdf`)).headers[
        'content-type'
      ],
    ).toContain('pdf');

    // Project and tasks
    const doer = worker ?? { agent: a, userId: ws.userId };
    const started = await call(a, 'post', `/proposals/${proposal.id}/start-project`, {
      tasks: [{ title: 'Design', assigneeUserId: doer.userId }],
    });
    const projectId = started.project.id;
    const taskId = started.tasks[0].id;
    await call(doer.agent, 'post', `/tasks/${taskId}/status`, { status: 'in_progress' });

    // Time
    const entry = await call(doer.agent, 'post', '/time-entries', {
      projectId,
      taskId,
      durationMinutes: 90,
    });
    await call(doer.agent, 'post', `/time-entries/${entry.id}/submit`);
    if (worker)
      expect((await worker.agent.post(`/api/v1/time-entries/${entry.id}/approve`)).status).toBe(
        403,
      );
    await call(a, 'post', `/time-entries/${entry.id}/approve`);

    // Change request
    const co = await call(a, 'post', '/change-orders', {
      projectId,
      title: 'Extra page',
      description: 'One more page',
      amount: '2000.00',
      timelineDays: 2,
    });
    const coLink = await call(a, 'post', `/change-orders/${co.id}/send`, {});
    await sign(tokenOf(coLink.link.url));
    expect((await call(a, 'get', `/change-orders/${co.id}`)).status).toBe('approved');

    // Invoice: 10000 + 2000 + 1.5h * 1000 = 13500
    const draft = await call(a, 'post', `/billing/projects/${projectId}/invoice`, {
      hourlyRate: '1000.00',
      taxRegime: gst ? 'gst' : 'non_gst',
    });
    expect(
      (
        await a
          .post(`/api/v1/billing/projects/${projectId}/invoice`)
          .send({ hourlyRate: '1000.00' })
      ).status,
    ).toBe(422);
    const total = gst ? 1593000 : 1350000;
    expect(cents(draft.total)).toBe(total);
    const issued = await call(a, 'post', `/finance/invoices/${draft.id}/issue`);
    expect(issued.status).toBe('partially_paid');
    expect(cents(issued.amountPaid)).toBe(cents(deposit.voucher.amount));
    expect(
      (await a.patch(`/api/v1/finance/invoices/${draft.id}`).send({ notes: 'edit' })).status,
    ).toBe(409);
    await expect(
      owner((tx) => tx.financeInvoice.update({ where: { id: draft.id }, data: { total: '1' } })),
    ).rejects.toThrow();
    if (gst) {
      expect(issued.invoiceNumber.length).toBeLessThanOrEqual(16);
      const detail = (await call(a, 'get', `/finance/invoices/${draft.id}`)).taxDetail;
      expect(cents(detail.cgst) + cents(detail.sgst)).toBe(243000);
      expect(cents(detail.igst)).toBe(0);
    }

    // Credit note for 1000 net
    const note = await call(a, 'post', '/finance/credit-notes', {
      invoiceId: draft.id,
      reason: 'Goodwill',
      lines: [{ description: 'Goodwill', quantity: '1', unitPrice: '1000.00' }],
    });
    await call(a, 'post', `/finance/credit-notes/${note.id}/issue`);

    // Reminder (manual and scheduled), delivered once
    await call(a, 'post', `/billing/invoices/${draft.id}/remind`);
    expect((await a.post(`/api/v1/billing/invoices/${draft.id}/remind`)).status).toBe(409);
    const mail: OutgoingEmail[] = [];
    const due = new Date(issued.dueDate);
    expect(await scheduleReminders(jobs(ws, mail, { now: () => due }))).toBe(1);
    expect(await scheduleReminders(jobs(ws, mail, { now: () => due }))).toBe(0);
    const ran = await runDueJobs(jobs(ws, mail), 50);
    expect(ran.retried + ran.dead).toBe(0);
    expect(mail).toHaveLength(2);
    expect((await runDueJobs(jobs(ws, mail), 50)).completed).toBe(0);
    const reminderToken = /\/c#(\S+)/.exec(mail[0]?.text ?? '')?.[1] as string;
    expect((await pub(reminderToken)).body.payment.paid).toBe(false);

    // Payment
    const balance = cents((await call(a, 'get', `/finance/invoices/${draft.id}`)).balanceDue);
    expect(balance).toBe(total - cents(deposit.voucher.amount) - cents(note.total));
    const tds = gst ? 135000 : 0;
    const fmt = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
    const payment = {
      invoiceId: draft.id,
      amount: fmt(balance - tds),
      method: 'bank_transfer',
      idempotencyKey: `pay-${draft.id}`,
      ...(gst ? { tds: { ruleKey: 'prof', amount: fmt(tds) } } : {}),
    };
    const paid = await call(a, 'post', '/finance/payments', payment);
    expect((await call(a, 'post', '/finance/payments', payment)).id).toBe(paid.id);
    const done = await call(a, 'get', `/finance/invoices/${draft.id}`);
    expect(done.status).toBe('paid');
    if (gst) expect(done.tds[0].sectionCode).toBe('TEST-393');
    expect(
      (await call(a, 'get', `/finance/reports/clients/${proposal.clientId}/statement`))
        .closingBalance,
    ).toBe('0.00');
    expect((await call(a, 'get', '/finance/dashboard')).collected.netYear).toBe(
      fmt(total - cents(note.total) - tds),
    );
    await call(a, 'get', '/finance/reports/monthly-revenue');
    return {
      proposalId: proposal.id as string,
      clientId: proposal.clientId as string,
      projectId: projectId as string,
    };
  }

  let solo: Workspace;
  let soloIds: Awaited<ReturnType<typeof runFlow>>;

  it('runs the whole flow for a freelancer (non-GST)', async () => {
    solo = await createWorkspace(t, 'flowsolo', 'freelancer');
    soloIds = await runFlow(solo, null, false);
  }, 90_000);

  it('runs the whole flow for an agency with two users (GST and TDS)', async () => {
    const agency = await createWorkspace(t, 'flowagency', 'agency');
    const roles = await call(agency.agent, 'get', '/roles');
    const roleId = roles.items.find((r: { key: string }) => r.key === 'employee').id;
    const invite = await call(agency.agent, 'post', '/organizations/current/invitations', {
      email: `mate-${uniqueSuffix()}@scaleos.test`,
      roleId,
    });
    const inviteToken = new URL(invite.devInvitationUrl).searchParams.get('token');
    const mate = t.agent();
    await call(mate, 'post', `/invitations/${inviteToken}/accept`, {
      firstName: 'Team',
      lastName: 'Mate',
      password: TEST_PASSWORD,
    });
    await syncCsrf(mate);
    const me = await call(mate, 'get', '/auth/me');
    await runFlow(agency, { agent: mate, userId: me.user.id }, true);

    // Another workspace sees none of it.
    expect((await agency.agent.get(`/api/v1/proposals/${soloIds.proposalId}`)).status).toBe(404);
    expect((await agency.agent.get(`/api/v1/clients/${soloIds.clientId}`)).status).toBe(404);
    expect(
      (await agency.agent.post(`/api/v1/billing/projects/${soloIds.projectId}/invoice`).send({}))
        .status,
    ).toBe(404);
    expect((await mate.get('/api/v1/proposals')).status).toBe(403);
  }, 90_000);

  it('locks out OTP guessing and honours revocation', async () => {
    const c = await call(solo.agent, 'post', '/contracts', {
      clientId: soloIds.clientId,
      title: 'NDA',
      body: 'Keep it private.',
    });
    const { link } = await call(solo.agent, 'post', `/contracts/${c.id}/send`, {});
    const token = tokenOf(link.url);
    const { body } = await pub(token, 'otp');
    expect((await pub(token, 'otp')).status).toBe(429);
    const wrong = body.devOtp === '111111' ? '222222' : '111111';
    const attempt = (otp: string) =>
      pub(token, 'sign', {
        signerName: 'Casey',
        otp,
        documentHash: link.documentHash,
        consent: true,
      });
    for (let i = 0; i < 5; i += 1) expect((await attempt(wrong)).status).toBe(400);
    expect((await attempt(body.devOtp)).status).toBe(400);
    await call(solo.agent, 'post', `/client-links/${link.id}/revoke`);
    expect((await pub(token)).status).toBe(404);
  });

  it('processes a verified gateway webhook once, even when replayed', async () => {
    const secret = randomBytes(16).toString('hex');
    const creds = { keyId: 'rzp_test_fake', keySecret: 'fake', webhookSecret: secret };
    expect(
      (
        await solo.agent
          .post('/api/v1/finance/gateways')
          .send({ provider: 'razorpay', displayName: 'R', mode: 'live', credentials: creds })
      ).status,
    ).toBe(422);
    const gw = await call(solo.agent, 'post', '/finance/gateways', {
      provider: 'razorpay',
      displayName: 'Razorpay',
      isEnabled: true,
      credentials: creds,
    });
    const inv = await call(solo.agent, 'post', '/finance/invoices', {
      clientId: soloIds.clientId,
      lines: [{ description: 'Work', quantity: '1', unitPrice: '250.50' }],
    });
    await call(solo.agent, 'post', `/finance/invoices/${inv.id}/issue`);
    const { link } = await call(solo.agent, 'post', `/billing/invoices/${inv.id}/send`, {});

    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      String(url).startsWith('https://api.razorpay.com')
        ? Promise.resolve(
            new Response(JSON.stringify({ id: 'plink_1', short_url: 'https://rzp.io/i/test' })),
          )
        : realFetch(url, init),
    );
    const pay = await pub(tokenOf(link.url), 'pay');
    vi.unstubAllGlobals();
    expect(pay.body.checkoutUrl).toBe('https://rzp.io/i/test');

    // Unusual spacing proves the signature is checked over the raw bytes.
    const raw = JSON.stringify(
      {
        event: 'payment_link.paid',
        payload: {
          payment_link: { entity: { id: 'plink_1' } },
          payment: { entity: { id: 'pay_1', amount: 25050, currency: 'INR' } },
        },
      },
      null,
      2,
    );
    const hook = (sig: string, eventId = 'evt_1') =>
      request(t.app.getHttpServer())
        .post(`/api/v1/finance/webhooks/${gw.id}`)
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', sig)
        .set('x-razorpay-event-id', eventId)
        .send(raw);
    expect((await hook('0'.repeat(64))).status).toBe(401);
    const sig = createHmac('sha256', secret).update(raw).digest('hex');
    const results = await Promise.all([hook(sig), hook(sig)]);
    expect(results.map((r) => r.body.status).sort()).toEqual(['duplicate', 'processed']);
    expect((await hook(sig, 'evt_2')).body.status).toBe('ignored');
    expect(await owner((tx) => tx.financePayment.count({ where: { invoiceId: inv.id } }))).toBe(1);
  });

  it('retries failed jobs and then parks them', async () => {
    const inv = await call(solo.agent, 'post', '/finance/invoices', {
      clientId: soloIds.clientId,
      lines: [{ description: 'Work', quantity: '1', unitPrice: '10' }],
    });
    await call(solo.agent, 'post', `/finance/invoices/${inv.id}/issue`);
    await runDueJobs(jobs(solo, []), 50);
    await call(solo.agent, 'post', `/billing/invoices/${inv.id}/remind`);
    const failing = { mailer: () => Promise.reject(new Error('email_provider_500')) };
    let at = Date.now() + 1000;
    for (let i = 0; i < 5; i += 1) {
      const now = new Date(at);
      const r = await runDueJobs(jobs(solo, [], { ...failing, now: () => now }));
      expect(i < 4 ? r.retried : r.dead).toBe(1);
      at += 2 * 3_600_000;
    }
    const list = await call(solo.agent, 'get', '/billing/jobs');
    const dead = list.items.find((j: { status: string }) => j.status === 'dead_letter');
    await call(solo.agent, 'post', `/billing/jobs/${dead.id}/retry`);
    expect((await runDueJobs(jobs(solo, []))).completed).toBe(1);
  });

  it('reports entitlements and applies limits and switches outside the route guard', async () => {
    const organizationId = solo.organizationId;
    const { entitlements } = await call(solo.agent, 'get', '/organizations/current/entitlements');
    expect(entitlements.length).toBeGreaterThan(0);
    const override = (key: string, enabled: boolean, limitValue: number | null = null) =>
      owner(async (tx) => {
        const feature = await tx.feature.findUniqueOrThrow({ where: { key } });
        await tx.organizationFeatureEntitlement.deleteMany({
          where: { organizationId, featureId: feature.id },
        });
        await tx.organizationFeatureEntitlement.create({
          data: { organizationId, featureId: feature.id, enabled, limitValue, source: 'override' },
        });
      });

    await override('ai.text_copilot', true);
    await override('limit.ai_requests_monthly', true, 2);
    await override('finance.invoicing', false);
    const ask = { content: 'Show overdue invoices' };
    expect((await call(solo.agent, 'post', '/ai/ask', ask)).toolStatus).toBe('denied');
    await override('finance.invoicing', true);
    expect((await call(solo.agent, 'post', '/ai/ask', ask)).toolStatus).toBe('executed');
    expect((await solo.agent.post('/api/v1/ai/ask').send(ask)).status).toBe(403);

    const key = randomBytes(16).toString('hex');
    await owner((tx) =>
      tx.careerPortalKey.create({
        data: {
          organizationId,
          name: 'Test',
          keyPrefix: 'test',
          keyHash: createHash('sha256').update(key).digest('hex'),
        },
      }),
    );
    const portal = () => request(t.app.getHttpServer()).get(`/api/v1/public/careers/${key}/jobs`);
    expect((await portal()).status).toBe(404);
    await override('hr.full_suite', true);
    expect((await portal()).status).toBe(200);
    await owner((tx) =>
      tx.organization.update({ where: { id: organizationId }, data: { status: 'suspended' } }),
    );
    expect((await portal()).status).toBe(404);
  });
});
