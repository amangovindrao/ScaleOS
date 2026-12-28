import { Body, Controller, Delete, Get, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, OrganizationOptional } from '../auth/auth.types';

import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { UsersService } from './users.service';

const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(120).optional(),
  lastName: z.string().trim().min(1).max(120).optional(),
  phone: z
    .string()
    .trim()
    .max(32)
    .regex(/^[0-9+()\-\s]*$/, 'Enter a valid phone number')
    .nullable()
    .optional(),
  jobTitle: z.string().trim().max(120).nullable().optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z_]+\/[A-Za-z0-9_+-]+$/, 'Use an IANA time zone such as Asia/Kolkata')
    .optional(),
  locale: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[a-z]{2}(-[A-Za-z0-9]{2,8})?$/, 'Use a language tag such as en-IN')
    .optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
});

const avatarSchema = z.object({
  dataUrl: z.string().min(32).max(3_500_000),
});

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @OrganizationOptional()
  @Get('me')
  async getMe(@CurrentAuth() auth: AuthContext) {
    return { profile: await this.users.getProfile(auth) };
  }

  @OrganizationOptional()
  @Patch('me')
  async updateMe(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: z.infer<typeof updateProfileSchema>,
  ) {
    return this.users.updateProfile(auth, body, meta);
  }

  @OrganizationOptional()
  @Post('me/avatar')
  async uploadAvatar(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(avatarSchema)) body: z.infer<typeof avatarSchema>,
  ) {
    return this.users.saveAvatar(auth, body.dataUrl, meta);
  }

  @OrganizationOptional()
  @Get('me/avatar')
  async getAvatar(@CurrentAuth() auth: AuthContext, @Res() res: Response) {
    const avatar = await this.users.readAvatar(auth);
    res.setHeader('Content-Type', avatar.contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(avatar.buffer);
  }

  @OrganizationOptional()
  @Delete('me/avatar')
  async deleteAvatar(@CurrentAuth() auth: AuthContext, @CurrentMeta() meta: RequestMeta) {
    return this.users.removeAvatar(auth, meta);
  }
}
