import { Controller, Delete, Get, HttpCode, Inject, Post, Put, Res } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { z } from 'zod';
import { emailSchema, uuidSchema } from '@scaleos/validation';
import { getConsoleConfig } from './console-config';
import { ConsoleBradService } from './console-brad.service';
import { ConsoleControlsService } from './console-controls.service';
import {
  CurrentOwner,
  OwnerInput,
  OwnerMeta,
  OwnerPublic,
  RequireReverify,
  ValidBody,
  ValidParams,
  ValidQuery,
  type OwnerContext,
  type OwnerRequestMeta,
} from './console.types';
import { OwnerAuditService } from './owner-audit.service';
import { OwnerAuthService } from './owner-auth.service';

// ---------------------------------------------------------------- schemas

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !CONTROL_CHARS.test(value), 'Remove control characters');
const base64url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/, 'Must be base64url');

const email = z.string().trim().pipe(emailSchema);
const enrollmentToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid enrollment token');
const label = text(1, 80);
const reason = text(3, 300);
const featureKey = z
  .string()
  .max(120)
  .regex(/^[a-z0-9_.]+$/, 'Invalid feature key');

const credentialBase = {
  id: base64url(1400),
  rawId: base64url(1400),
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults: z.strictObject({}),
};
const registrationResponse = z.strictObject({
  ...credentialBase,
  response: z.strictObject({
    clientDataJSON: base64url(4096),
    attestationObject: base64url(32_768),
    transports: z.array(z.string().max(20)).max(8).optional(),
  }),
});
const assertionResponse = z.strictObject({
  ...credentialBase,
  response: z.strictObject({
    clientDataJSON: base64url(4096),
    authenticatorData: base64url(4096),
    signature: base64url(2048),
    userHandle: base64url(128).optional(),
  }),
});

const tokenBody = z.strictObject({ token: enrollmentToken });
const registrationBody = z.strictObject({
  challengeId: uuidSchema,
  label,
  response: registrationResponse,
});
const enrollmentBody = registrationBody.extend({ token: enrollmentToken });
const assertionBody = z.strictObject({ challengeId: uuidSchema, response: assertionResponse });
const loginBody = z.strictObject({ email });
const keyCodeBody = z.strictObject({ email, keyCode: text(4, 80) });
const reverifyKeyBody = z.strictObject({ keyCode: text(4, 80) });
const recoverBody = z.strictObject({ email, code: text(8, 40) });

const idParams = z.strictObject({ id: uuidSchema });
const keyParams = z.strictObject({ key: featureKey });
const idKeyParams = z.strictObject({ id: uuidSchema, key: featureKey });

const globalBody = z.strictObject({ enabled: z.boolean(), reason });
const settingBody = z.strictObject({
  enabled: z.boolean().optional(),
  limitValue: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  reason: reason.optional(),
});
const overrideBody = settingBody.extend({
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
});
const planBody = z.strictObject({ planId: uuidSchema, reason: reason.optional() });
const reasonBody = z.strictObject({ reason });

const accountQuery = z.strictObject({
  q: text(1, 100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const accountStatusBody = z.strictObject({
  status: z.enum(['active', 'suspended']),
  reason,
});

const workspaceQuery = z.strictObject({
  q: text(1, 100).optional(),
  status: z.enum(['pending', 'active', 'suspended', 'archived']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const auditQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z
    .string()
    .regex(/^[1-9]\d{0,17}$/)
    .optional(),
  action: z
    .string()
    .regex(/^[a-z0-9_.]{1,120}$/)
    .optional(),
});

type IdParams = z.infer<typeof idParams>;
type IdKeyParams = z.infer<typeof idKeyParams>;

function cookieOptions(): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure: getConsoleConfig().cookieSecure, path: '/' };
}

// ---------------------------------------------------------------- sign-in and security

@Controller('console')
export class ConsoleAuthController {
  constructor(@Inject(OwnerAuthService) private readonly auth: OwnerAuthService) {}

  @OwnerPublic()
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @OwnerPublic()
  @OwnerInput({ body: tokenBody })
  @HttpCode(200)
  @Post('auth/enrollment/options')
  enrollmentOptions(@ValidBody() body: z.infer<typeof tokenBody>) {
    return this.auth.enrollmentOptions(body.token);
  }

  @OwnerPublic()
  @OwnerInput({ body: enrollmentBody })
  @HttpCode(200)
  @Post('auth/enrollment/verify')
  enrollmentVerify(
    @ValidBody() body: z.infer<typeof enrollmentBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
  ) {
    return this.auth.enrollmentVerify(body.token, body, meta);
  }

  @OwnerPublic()
  @OwnerInput({ body: loginBody })
  @HttpCode(200)
  @Post('auth/login/options')
  loginOptions(@ValidBody() body: z.infer<typeof loginBody>) {
    return this.auth.loginOptions(body.email);
  }

  @OwnerPublic()
  @OwnerInput({ body: assertionBody })
  @HttpCode(200)
  @Post('auth/login/verify')
  async loginVerify(
    @ValidBody() body: z.infer<typeof assertionBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, ...session } = await this.auth.loginVerify(body, meta);
    response.cookie(getConsoleConfig().cookieName, token, {
      ...cookieOptions(),
      expires: session.expiresAt,
    });
    return session;
  }

  @OwnerPublic()
  @OwnerInput({ body: keyCodeBody })
  @HttpCode(200)
  @Post('auth/login/key')
  async loginKey(
    @ValidBody() body: z.infer<typeof keyCodeBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, ...session } = await this.auth.loginWithKeyCode(body, meta);
    response.cookie(getConsoleConfig().cookieName, token, {
      ...cookieOptions(),
      expires: session.expiresAt,
    });
    return session;
  }

  @OwnerPublic()
  @OwnerInput({ body: recoverBody })
  @HttpCode(200)
  @Post('auth/recover')
  recover(@ValidBody() body: z.infer<typeof recoverBody>, @OwnerMeta() meta: OwnerRequestMeta) {
    return this.auth.recover(body, meta);
  }

  @Get('auth/session')
  session(@CurrentOwner() owner: OwnerContext) {
    return {
      owner: { email: owner.email, displayName: owner.displayName },
      csrfToken: owner.csrfToken,
      expiresAt: owner.expiresAt,
      idleTimeoutMs: getConsoleConfig().sessionIdleMs,
      reverifiedUntil: this.auth.reverifiedUntil(owner),
    };
  }

  @HttpCode(200)
  @Post('auth/logout')
  async logout(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.auth.logout(owner, meta);
    response.clearCookie(getConsoleConfig().cookieName, cookieOptions());
    return { ok: true };
  }

  @HttpCode(200)
  @Post('auth/reverify/options')
  reverifyOptions(@CurrentOwner() owner: OwnerContext) {
    return this.auth.reverifyOptions(owner);
  }

  @OwnerInput({ body: reverifyKeyBody })
  @HttpCode(200)
  @Post('auth/reverify/key')
  reverifyKey(
    @CurrentOwner() owner: OwnerContext,
    @ValidBody() body: z.infer<typeof reverifyKeyBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
  ) {
    return this.auth.reverifyWithKeyCode(owner, body.keyCode, meta);
  }

  @OwnerInput({ body: assertionBody })
  @HttpCode(200)
  @Post('auth/reverify/verify')
  reverifyVerify(
    @CurrentOwner() owner: OwnerContext,
    @ValidBody() body: z.infer<typeof assertionBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
  ) {
    return this.auth.reverifyVerify(owner, body, meta);
  }

  @Get('security/keys')
  keys(@CurrentOwner() owner: OwnerContext) {
    return this.auth.listKeys(owner);
  }

  @RequireReverify()
  @HttpCode(200)
  @Post('security/keys/options')
  addKeyOptions(@CurrentOwner() owner: OwnerContext) {
    return this.auth.addKeyOptions(owner);
  }

  @RequireReverify()
  @OwnerInput({ body: registrationBody })
  @Post('security/keys/verify')
  addKeyVerify(
    @CurrentOwner() owner: OwnerContext,
    @ValidBody() body: z.infer<typeof registrationBody>,
    @OwnerMeta() meta: OwnerRequestMeta,
  ) {
    return this.auth.addKeyVerify(owner, body, meta);
  }

  @RequireReverify()
  @OwnerInput({ params: idParams })
  @Delete('security/keys/:id')
  revokeKey(
    @CurrentOwner() owner: OwnerContext,
    @ValidParams() params: IdParams,
    @OwnerMeta() meta: OwnerRequestMeta,
  ) {
    return this.auth.revokeKey(owner, params.id, meta);
  }

  @Get('security/recovery-codes')
  recoveryCodes(@CurrentOwner() owner: OwnerContext) {
    return this.auth.recoveryCodeStatus(owner);
  }

  @RequireReverify()
  @HttpCode(200)
  @Post('security/recovery-codes/regenerate')
  regenerate(@CurrentOwner() owner: OwnerContext, @OwnerMeta() meta: OwnerRequestMeta) {
    return this.auth.regenerateRecoveryCodes(owner, meta);
  }

  @Get('security/sessions')
  sessions(@CurrentOwner() owner: OwnerContext) {
    return this.auth.listSessions(owner);
  }

  @RequireReverify()
  @HttpCode(200)
  @Post('security/sessions/revoke-others')
  revokeOthers(@CurrentOwner() owner: OwnerContext, @OwnerMeta() meta: OwnerRequestMeta) {
    return this.auth.revokeOtherSessions(owner, meta);
  }
}

// ---------------------------------------------------------------- controls and audit

@Controller('console')
export class ConsoleControlsController {
  constructor(
    @Inject(ConsoleControlsService) private readonly controls: ConsoleControlsService,
    @Inject(OwnerAuditService) private readonly audit: OwnerAuditService,
    @Inject(ConsoleBradService) private readonly brad: ConsoleBradService,
  ) {}

  @Get('features')
  features() {
    return this.controls.listFeatures();
  }

  @RequireReverify()
  @OwnerInput({ params: keyParams, body: globalBody })
  @Put('features/:key/global')
  setGlobal(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: z.infer<typeof keyParams>,
    @ValidBody() body: z.infer<typeof globalBody>,
  ) {
    return this.controls.setGlobalFeature({ owner, meta }, params.key, body);
  }

  @Get('plans')
  plans() {
    return this.controls.listPlans();
  }

  @RequireReverify()
  @OwnerInput({ params: idKeyParams, body: settingBody })
  @Put('plans/:id/features/:key')
  setPlanFeature(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdKeyParams,
    @ValidBody() body: z.infer<typeof settingBody>,
  ) {
    return this.controls.setPlanFeature({ owner, meta }, params.id, params.key, body);
  }

  @Get('analytics')
  analytics() {
    return this.controls.analytics();
  }

  @OwnerInput({ query: accountQuery })
  @Get('accounts')
  accounts(@ValidQuery() query: z.infer<typeof accountQuery>) {
    return this.controls.listAccounts(query);
  }

  @RequireReverify()
  @OwnerInput({ params: idParams, body: accountStatusBody })
  @Put('accounts/:id/status')
  setAccountStatus(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdParams,
    @ValidBody() body: z.infer<typeof accountStatusBody>,
  ) {
    return this.controls.setAccountStatus({ owner, meta }, params.id, body.status, body.reason);
  }

  @OwnerInput({ query: workspaceQuery })
  @Get('workspaces')
  workspaces(@ValidQuery() query: z.infer<typeof workspaceQuery>) {
    return this.controls.listWorkspaces(query);
  }

  @OwnerInput({ params: idParams })
  @Get('workspaces/:id')
  workspace(@ValidParams() params: IdParams) {
    return this.controls.getWorkspace(params.id);
  }

  @RequireReverify()
  @OwnerInput({ params: idKeyParams, body: overrideBody })
  @Put('workspaces/:id/overrides/:key')
  setOverride(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdKeyParams,
    @ValidBody() body: z.infer<typeof overrideBody>,
  ) {
    return this.controls.setOverride({ owner, meta }, params.id, params.key, body);
  }

  @RequireReverify()
  @OwnerInput({ params: idKeyParams })
  @Delete('workspaces/:id/overrides/:key')
  removeOverride(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdKeyParams,
  ) {
    return this.controls.removeOverride({ owner, meta }, params.id, params.key);
  }

  @RequireReverify()
  @OwnerInput({ params: idParams, body: planBody })
  @Put('workspaces/:id/plan')
  assignPlan(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdParams,
    @ValidBody() body: z.infer<typeof planBody>,
  ) {
    return this.controls.assignPlan({ owner, meta }, params.id, body);
  }

  @RequireReverify()
  @OwnerInput({ params: idParams, body: reasonBody })
  @HttpCode(200)
  @Post('workspaces/:id/suspend')
  suspend(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdParams,
    @ValidBody() body: z.infer<typeof reasonBody>,
  ) {
    return this.controls.setSuspended({ owner, meta }, params.id, true, body.reason);
  }

  @RequireReverify()
  @OwnerInput({ params: idParams, body: reasonBody })
  @HttpCode(200)
  @Post('workspaces/:id/restore')
  restore(
    @CurrentOwner() owner: OwnerContext,
    @OwnerMeta() meta: OwnerRequestMeta,
    @ValidParams() params: IdParams,
    @ValidBody() body: z.infer<typeof reasonBody>,
  ) {
    return this.controls.setSuspended({ owner, meta }, params.id, false, body.reason);
  }

  @OwnerInput({ query: auditQuery })
  @Get('audit')
  auditList(@ValidQuery() query: z.infer<typeof auditQuery>) {
    return this.audit.list(query);
  }

  @Get('audit/verify')
  auditVerify() {
    return this.audit.verifyChain();
  }

  @Get('brad/status')
  bradStatus() {
    return this.brad.status();
  }

  @OwnerInput({ body: z.object({ key: z.string().trim().min(20).max(200) }) })
  @Post('brad/key')
  bradKey(@ValidBody() body: { key: string }) {
    return this.brad.saveKey(body.key);
  }

  @Post('brad/key/clear')
  bradClearKey() {
    return this.brad.clearKey();
  }

  @OwnerInput({ body: z.object({ message: z.string().trim().min(1).max(2000) }) })
  @Post('brad/chat')
  bradChat(@ValidBody() body: { message: string }) {
    return this.brad.chat(body.message);
  }
}
