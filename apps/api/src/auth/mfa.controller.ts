import { Body, Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthContext, RequestMeta } from './auth.types';
import { CurrentAuth, CurrentMeta, OrganizationOptional, Public } from './auth.types';
import { respondWithSession } from './mfa-session';
import { MfaService } from './mfa.service';

export const reauthPasswordSchema = z.string().min(1, 'Enter your password').max(128);
export const factorCodeSchema = z.string().trim().min(6, 'Enter your verification code').max(40);

const enrollSchema = z.object({ password: reauthPasswordSchema });
const enableSchema = z.object({ code: factorCodeSchema });
const confirmSchema = z.object({ password: reauthPasswordSchema, code: factorCodeSchema });
const verifySchema = z.object({ mfaToken: z.string().min(20).max(200), code: factorCodeSchema });

const SENSITIVE = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @OrganizationOptional()
  @Get()
  status(@CurrentAuth() auth: AuthContext) {
    return this.mfa.status(auth);
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('enroll')
  enroll(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(enrollSchema)) body: z.infer<typeof enrollSchema>,
  ) {
    return this.mfa.startEnrollment(auth, body.password, meta);
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('enable')
  enable(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(enableSchema)) body: z.infer<typeof enableSchema>,
  ) {
    return this.mfa.enable(auth, body.code, meta);
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @HttpCode(200)
  @Post('disable')
  disable(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(confirmSchema)) body: z.infer<typeof confirmSchema>,
  ) {
    return this.mfa.disable(auth, body, meta);
  }

  @OrganizationOptional()
  @Throttle(SENSITIVE)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Post('recovery-codes')
  regenerate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(confirmSchema)) body: z.infer<typeof confirmSchema>,
  ) {
    return this.mfa.regenerateRecoveryCodes(auth, body, meta);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('verify')
  async verify(
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(verifySchema)) body: z.infer<typeof verifySchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    return respondWithSession(response, await this.mfa.verifyLogin(body.mfaToken, body.code, meta));
  }
}
