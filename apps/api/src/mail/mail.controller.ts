import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { CoreFeature, CurrentAuth, MemberAccess, type AuthContext } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MailboxService } from './mail.service';

const connectBody = z.object({
  provider: z.string().trim().min(2).max(40),
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
  username: z.string().trim().max(320).optional(),
  displayName: z.string().trim().max(160).optional(),
  imapHost: z.string().trim().max(200).optional(),
  imapPort: z.number().int().min(1).max(65535).optional(),
  smtpHost: z.string().trim().max(200).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
});
const sendBody = z.object({
  to: z.string().trim().email().max(320),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
});
const uuid = z.string().uuid();

@CoreFeature()
@Controller('mail')
export class MailboxController {
  constructor(private readonly mail: MailboxService) {}

  @Get('providers')
  @MemberAccess()
  providers() {
    return this.mail.providers();
  }

  @Get('accounts')
  @MemberAccess()
  accounts(@CurrentAuth() auth: AuthContext) {
    return this.mail.listAccounts(auth);
  }

  @Post('accounts')
  @MemberAccess()
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  connect(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(connectBody)) body: z.infer<typeof connectBody>,
  ) {
    return this.mail.connect(auth, body);
  }

  @Delete('accounts/:id')
  @MemberAccess()
  remove(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.mail.remove(auth, uuid.parse(id));
  }

  @Post('accounts/:id/sync')
  @MemberAccess()
  sync(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.mail.sync(auth, uuid.parse(id));
  }

  @Get('accounts/:id/messages')
  @MemberAccess()
  messages(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Query('q') q?: string,
    @Query('folder') folder?: string,
    @Query('category') category?: string,
  ) {
    return this.mail.messages(auth, uuid.parse(id), {
      search: q?.trim() || undefined,
      folder: folder?.trim() || 'inbox',
      category: category?.trim() || undefined,
    });
  }

  @Get('messages/:id')
  @MemberAccess()
  message(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.mail.message(auth, uuid.parse(id));
  }

  @Post('accounts/:id/send')
  @MemberAccess()
  send(
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(sendBody)) body: z.infer<typeof sendBody>,
  ) {
    return this.mail.send(auth, uuid.parse(id), body);
  }
}
