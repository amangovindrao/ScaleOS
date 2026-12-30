import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthContext, RequestMeta } from './auth.types';
import { CurrentAuth, CurrentMeta, OrganizationOptional, Public } from './auth.types';
import { respondWithSession } from './mfa-session';
import { factorCodeSchema, reauthPasswordSchema } from './mfa.controller';
import { PasskeyService } from './passkey.service';

const b64 = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/, 'Invalid passkey data');

const credentialBase = {
  id: b64(1400),
  rawId: b64(1400),
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  // Extension output is not used; drop whatever the client sent.
  clientExtensionResults: z.unknown().transform(() => ({})),
};

const optionsSchema = z.object({
  password: reauthPasswordSchema,
  code: factorCodeSchema.optional(),
});

const registerSchema = z.object({
  challengeId: z.uuid(),
  name: z.string().trim().max(80).optional(),
  response: z.object({
    ...credentialBase,
    response: z.object({
      clientDataJSON: b64(4096),
      attestationObject: b64(32_768),
      transports: z.array(z.string().max(20)).max(10).optional(),
    }),
  }),
});

const loginSchema = z.object({
  challengeId: z.uuid(),
  response: z.object({
    ...credentialBase,
    response: z.object({
      clientDataJSON: b64(4096),
      authenticatorData: b64(4096),
      signature: b64(2048),
      userHandle: b64(200).optional(),
    }),
  }),
});

const removeSchema = z.object({ password: reauthPasswordSchema });

const SENSITIVE = { default: { limit: 10, ttl: 60_000 } };
const PUBLIC_LIMIT = { default: { limit: 20, ttl: 60_000 } };

@Controller('auth/passkeys')
export class PasskeyController {
  constructor(private readonly passkeys: PasskeyService) {}

  @OrganizationOptional()
  @Get()
  async list(@CurrentAuth() auth: AuthContext) {
    return { items: await this.passkeys.list(auth) };
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @HttpCode(200)
  @Post('register/options')
  registrationOptions(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(optionsSchema)) body: z.infer<typeof optionsSchema>,
  ) {
    return this.passkeys.registrationOptions(auth, body, meta);
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @Post('register/verify')
  async register(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(registerSchema)) body: z.infer<typeof registerSchema>,
  ) {
    return { passkey: await this.passkeys.verifyRegistration(auth, body, meta) };
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @Delete(':id')
  async remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(removeSchema)) body: z.infer<typeof removeSchema>,
  ) {
    await this.passkeys.remove(auth, id, body.password, meta);
    return { message: 'Passkey removed.' };
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @HttpCode(200)
  @Post('login/options')
  loginOptions() {
    return this.passkeys.loginOptions();
  }

  @Public()
  @Throttle(PUBLIC_LIMIT)
  @HttpCode(200)
  @Post('login/verify')
  async login(
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    return respondWithSession(response, await this.passkeys.verifyLogin(body, meta));
  }
}
