import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveFeature } from '../src/features/feature.service';
import { AuthGuard } from '../src/auth/auth.guard';
import { MemberAccess, Public } from '../src/auth/auth.types';
import { PermissionService } from '../src/auth/permission.service';
import { AllExceptionsFilter } from '../src/common/http-exception.filter';
import { APP_LOGGER } from '../src/common/logger';
import { DB_CLIENT, PLATFORM_DB_CLIENT } from '../src/database/database.service';

/** Runtime proof that the real AuthGuard refuses routes that forgot their policy. */
@Controller('probe')
class ProbeController {
  @Get('forgotten')
  forgotten() {
    return { reached: true };
  }

  @MemberAccess()
  @Get('member-without-feature')
  memberWithoutFeature() {
    return { reached: true };
  }

  @Public()
  @Get('public')
  open() {
    return { reached: true };
  }
}

@Module({
  controllers: [ProbeController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: DB_CLIENT, useValue: {} },
    { provide: PLATFORM_DB_CLIENT, useValue: {} },
    { provide: PermissionService, useValue: {} },
    {
      provide: APP_LOGGER,
      useValue: { error: () => undefined, warn: () => undefined, info: () => undefined },
    },
  ],
})
class ProbeModule {}

describe('deny by default (runtime)', () => {
  let server: Parameters<typeof request>[0];
  let close: () => Promise<void>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new AllExceptionsFilter(app.get(APP_LOGGER)));
    await app.init();
    server = app.getHttpServer();
    close = () => app.close();
  });

  afterAll(async () => {
    await close?.();
  });

  it('a route with no access policy is refused before anything runs', async () => {
    const response = await request(server).get('/probe/forgotten');
    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe('This route has no access policy');
  });

  it('a workspace route with no feature policy is refused', async () => {
    const response = await request(server).get('/probe/member-without-feature');
    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe('This route has no feature policy');
  });

  it('a declared public route still works', async () => {
    const response = await request(server).get('/probe/public');
    expect(response.status).toBe(200);
  });
});

describe('feature resolution order', () => {
  const now = new Date('2027-01-01T00:00:00Z');
  const feature = {
    id: 'f',
    key: 'crm.basic',
    kind: 'flag',
    defaultEnabled: false,
    globalEnabled: true,
  };
  const planOn = { enabled: true, limitValue: null };
  const planOff = { enabled: false, limitValue: null };

  it('global off beats everything', () => {
    expect(
      resolveFeature(
        { ...feature, globalEnabled: false },
        planOn,
        { enabled: true, limitValue: null, expiresAt: null },
        now,
      ),
    ).toMatchObject({
      enabled: false,
      source: 'global_off',
    });
  });

  it('a live workspace override beats the plan', () => {
    expect(
      resolveFeature(feature, planOff, { enabled: true, limitValue: null, expiresAt: null }, now),
    ).toMatchObject({ enabled: true, source: 'workspace' });
    expect(
      resolveFeature(feature, planOn, { enabled: false, limitValue: null, expiresAt: null }, now),
    ).toMatchObject({ enabled: false, source: 'workspace' });
  });

  it('an expired override is ignored', () => {
    const expired = {
      enabled: true,
      limitValue: null,
      expiresAt: new Date('2026-12-31T00:00:00Z'),
    };
    expect(resolveFeature(feature, planOff, expired, now)).toMatchObject({
      enabled: false,
      source: 'plan',
    });
  });

  it('the plan beats the default, and the default applies last', () => {
    expect(resolveFeature(feature, planOn, undefined, now)).toMatchObject({
      enabled: true,
      source: 'plan',
    });
    expect(
      resolveFeature({ ...feature, defaultEnabled: true }, undefined, undefined, now),
    ).toMatchObject({ enabled: true, source: 'default' });
  });

  it('a globally disabled limit allows nothing', () => {
    expect(
      resolveFeature(
        { ...feature, kind: 'limit', globalEnabled: false },
        { enabled: true, limitValue: 10 },
        undefined,
        now,
      ),
    ).toMatchObject({
      limit: 0,
    });
  });
});
