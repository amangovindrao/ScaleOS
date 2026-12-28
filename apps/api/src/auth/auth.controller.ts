import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { csrfTokenFor, hashToken } from './crypto';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { getAuthConfig } from './auth-config';
import type { AuthContext, RequestMeta } from './auth.types';
import { CurrentAuth, CurrentMeta, OrganizationOptional, Public } from './auth.types';
import { AuthService } from './auth.service';

const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address');

const passwordSchema = z.string().min(1).max(128);

const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  firstName: z.string().trim().min(1, 'First name is required').max(120),
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  phone: z.string().trim().max(32).optional().nullable(),
});

const loginSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

const forgotPasswordSchema = z.object({ email: emailSchema });

const resetPasswordSchema = z.object({
  token: z.string().min(10).max(500),
  password: passwordSchema,
});

const changePasswordSchema = z.object({
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
});

const switchOrganizationSchema = z.object({
  organizationId: z.string().uuid(),
});

function setSessionCookie(response: Response, token: string, expiresAt: string): void {
  if (!token) {
    return;
  }
  const config = getAuthConfig();
  response.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    domain: config.cookieDomain,
    path: '/',
    expires: new Date(expiresAt),
  });
}

function clearSessionCookie(response: Response): void {
  const config = getAuthConfig();
  response.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    domain: config.cookieDomain,
    path: '/',
  });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  async register(
    @Body(new ZodValidationPipe(registerSchema)) body: z.infer<typeof registerSchema>,
    @CurrentMeta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.register(body, meta);
    setSessionCookie(response, result.sessionToken, result.sessionExpiresAt);
    return {
      user: result.user,
      activeOrganizationId: result.activeOrganizationId,
      csrfToken: result.sessionToken ? csrfTokenFor(hashToken(result.sessionToken)) : null,
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @CurrentMeta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(body, meta);
    setSessionCookie(response, result.sessionToken, result.sessionExpiresAt);
    return {
      user: result.user,
      activeOrganizationId: result.activeOrganizationId,
      csrfToken: result.sessionToken ? csrfTokenFor(hashToken(result.sessionToken)) : null,
    };
  }

  @OrganizationOptional()
  @HttpCode(200)
  @Post('logout')
  async logout(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.authService.logout(auth, meta);
    clearSessionCookie(response);
    return { message: 'You have been signed out.' };
  }

  @OrganizationOptional()
  @HttpCode(200)
  @Post('logout-all')
  async logoutAll(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.logoutAll(auth, meta);
    clearSessionCookie(response);
    return { message: 'All sessions have been signed out.', revoked: result.revoked };
  }

  @OrganizationOptional()
  @Get('me')
  async me(@CurrentAuth() auth: AuthContext) {
    return this.authService.getMe(auth);
  }

  @OrganizationOptional()
  @Get('sessions')
  async sessions(@CurrentAuth() auth: AuthContext) {
    const items = await this.authService.listSessions(auth);
    return { items };
  }

  @OrganizationOptional()
  @Delete('sessions/:id')
  async revokeSession(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.authService.revokeSession(auth, id, meta);
    if (id === auth.sessionId) {
      clearSessionCookie(response);
    }
    return { message: 'Session revoked.' };
  }

  @OrganizationOptional()
  @HttpCode(200)
  @Post('change-password')
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(changePasswordSchema))
    body: z.infer<typeof changePasswordSchema>,
  ) {
    return this.authService.changePassword(auth, body.currentPassword, body.newPassword, meta);
  }

  @OrganizationOptional()
  @HttpCode(200)
  @Post('switch-organization')
  async switchOrganization(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(switchOrganizationSchema))
    body: z.infer<typeof switchOrganizationSchema>,
  ) {
    return this.authService.switchOrganization(auth, body.organizationId, meta);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('forgot-password')
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordSchema))
    body: z.infer<typeof forgotPasswordSchema>,
    @CurrentMeta() meta: RequestMeta,
  ) {
    return this.authService.forgotPassword(body.email, meta);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('reset-password')
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema))
    body: z.infer<typeof resetPasswordSchema>,
    @CurrentMeta() meta: RequestMeta,
  ) {
    return this.authService.resetPassword(body.token, body.password, meta);
  }
}


