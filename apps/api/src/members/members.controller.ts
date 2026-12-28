import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { getAuthConfig } from '../auth/auth-config';
import { AuthService } from '../auth/auth.service';
import type { AuthContext, AuthenticatedRequest, RequestMeta } from '../auth/auth.types';
import { CurrentAuth, CurrentMeta, Public, RequirePermissions, CoreFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MembersService } from './members.service';
import { Throttle } from '@nestjs/throttler';

const listQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'suspended', 'invited', 'removed']).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3)
    .max(320)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address'),
  roleId: z.string().uuid(),
  departmentId: z.string().uuid().optional().nullable(),
  message: z.string().trim().max(500).optional().nullable(),
});

const updateMemberSchema = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  roleId: z.string().uuid().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamIds: z.array(z.string().uuid()).max(50).optional(),
  jobTitle: z.string().trim().max(120).optional().nullable(),
});

const invitationQuerySchema = z.object({
  status: z.enum(['pending', 'accepted', 'revoked', 'expired']).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const acceptInvitationSchema = z.object({
  firstName: z.string().trim().min(1).max(120).optional(),
  lastName: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(1).max(128).optional(),
});

@CoreFeature()
@Controller('organizations/current')
export class MembersController {
  constructor(private readonly membersService: MembersService) {}

  @RequirePermissions('platform.members.read')
  @Get('members')
  async listMembers(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listQuerySchema)) query: z.infer<typeof listQuerySchema>,
  ) {
    return this.membersService.listMembers(auth, query);
  }

  @RequirePermissions('platform.members.read')
  @Get('members/:id')
  async getMember(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    const member = await this.membersService.getMember(auth, id);
    return { member };
  }

  @RequirePermissions('platform.members.update')
  @Patch('members/:id')
  async updateMember(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateMemberSchema))
    body: z.infer<typeof updateMemberSchema>,
  ) {
    return this.membersService.updateMember(auth, id, body, meta);
  }

  @RequirePermissions('platform.members.delete')
  @Delete('members/:id')
  async removeMember(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.membersService.removeMember(auth, id, meta);
  }

  @RequirePermissions('platform.members.read')
  @Get('invitations')
  async listInvitations(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(invitationQuerySchema))
    query: z.infer<typeof invitationQuerySchema>,
  ) {
    return this.membersService.listInvitations(auth, query);
  }

  @RequirePermissions('platform.members.create')
  @Post('invitations')
  async inviteMember(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Body(new ZodValidationPipe(inviteSchema)) body: z.infer<typeof inviteSchema>,
  ) {
    return this.membersService.inviteMember(auth, body, meta);
  }

  @RequirePermissions('platform.members.create')
  @Post('invitations/:id/resend')
  async resendInvitation(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.membersService.resendInvitation(auth, id, meta);
  }

  @RequirePermissions('platform.members.create')
  @Delete('invitations/:id')
  async revokeInvitation(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta,
    @Param('id') id: string,
  ) {
    return this.membersService.revokeInvitation(auth, id, meta);
  }
}

@Controller('invitations')
export class InvitationsController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':token')
  async preview(@Param('token') token: string) {
    const invitation = await this.authService.previewInvitation(token);
    return { invitation };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':token/accept')
  async accept(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(acceptInvitationSchema))
    body: z.infer<typeof acceptInvitationSchema>,
    @CurrentMeta() meta: RequestMeta,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.acceptInvitation(
      token,
      body,
      request.auth ?? null,
      meta,
    );
    if (result.sessionToken) {
      const config = getAuthConfig();
      response.cookie(config.cookieName, result.sessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.cookieSecure,
        domain: config.cookieDomain,
        path: '/',
        expires: new Date(result.sessionExpiresAt),
      });
    }
    return {
      accepted: true,
      organizationId: result.organizationId,
      organizationName: result.organizationName,
      createdAccount: result.createdAccount,
      user: result.user,
    };
  }
}
