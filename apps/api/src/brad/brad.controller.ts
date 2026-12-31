import { Body, Controller, Delete, Get, Header, Param, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { FEATURES } from '@scaleos/types';
import {
  CurrentAuth,
  CurrentMeta,
  MemberAccess,
  RequireFeature,
  type AuthContext,
  type RequestMeta,
} from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { getTinyAsrModelPath, streamTinyAsrModel } from './brad-asr';
import { speak } from './brad-voice';
import { BradService } from './brad.service';

const keyBody = z.object({
  key: z
    .string()
    .trim()
    .min(20)
    .max(200)
    .regex(/^[A-Za-z0-9_\-.]+$/, 'Paste the key exactly as Google shows it'),
});
const chatBody = z.object({
  message: z.string().trim().min(1).max(2000),
  spoken: z.boolean().default(false),
});
const speakBody = z.object({ text: z.string().trim().min(1).max(600) });
const uuid = z.string().uuid();

@RequireFeature(FEATURES.bradAssistant)
@Controller('brad')
export class BradController {
  constructor(private readonly brad: BradService) {}

  @Get('reminders')
  @MemberAccess()
  reminders(@CurrentAuth() auth: AuthContext) {
    return this.brad.reminders(auth);
  }

  @Get('status')
  @MemberAccess()
  status(@CurrentAuth() auth: AuthContext) {
    return this.brad.status(auth);
  }

  @Post('key')
  @MemberAccess()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  saveKey(
    @CurrentAuth() a: AuthContext,
    @CurrentMeta() m: RequestMeta,
    @Body(new ZodValidationPipe(keyBody)) b: z.infer<typeof keyBody>,
  ) {
    return this.brad.saveKey(a, m, b.key);
  }

  @Delete('key')
  @MemberAccess()
  deleteKey(@CurrentAuth() a: AuthContext, @CurrentMeta() m: RequestMeta) {
    return this.brad.deleteKey(a, m);
  }

  @Post('chat')
  @MemberAccess()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  chat(
    @CurrentAuth() a: AuthContext,
    @Body(new ZodValidationPipe(chatBody)) b: z.infer<typeof chatBody>,
  ) {
    return this.brad.chat(a, b.message, b.spoken);
  }

  @Post('actions/:id/confirm')
  @MemberAccess()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  confirm(@CurrentAuth() a: AuthContext, @CurrentMeta() m: RequestMeta, @Param('id') id: string) {
    return this.brad.decide(a, m, uuid.parse(id), true);
  }

  @Post('actions/:id/decline')
  @MemberAccess()
  decline(@CurrentAuth() a: AuthContext, @CurrentMeta() m: RequestMeta, @Param('id') id: string) {
    return this.brad.decide(a, m, uuid.parse(id), false);
  }

  @Get('history')
  @MemberAccess()
  history(@CurrentAuth() a: AuthContext) {
    return this.brad.history(a);
  }

  @Delete('history')
  @MemberAccess()
  clearHistory(@CurrentAuth() a: AuthContext) {
    return this.brad.clearHistory(a);
  }

  @Get('inbox')
  @MemberAccess()
  inbox(@CurrentAuth() a: AuthContext) {
    return this.brad.inbox(a);
  }

  @Post('inbox/:id/spoken')
  @MemberAccess()
  spoken(@CurrentAuth() a: AuthContext, @Param('id') id: string) {
    return this.brad.markSpoken(a, uuid.parse(id));
  }

  @Get('memories')
  @MemberAccess()
  memories(@CurrentAuth() a: AuthContext) {
    return this.brad.memories(a);
  }

  @Delete('memories/:id')
  @MemberAccess()
  forget(@CurrentAuth() a: AuthContext, @Param('id') id: string) {
    return this.brad.forget(a, uuid.parse(id));
  }

  @Post('speak')
  @MemberAccess()
  @RequireFeature(FEATURES.bradAssistant, FEATURES.bradSpokenReplies)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async speak(
    @Body(new ZodValidationPipe(speakBody)) b: z.infer<typeof speakBody>,
    @Res() res: Response,
  ) {
    const audio = await speak(b.text);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(audio);
  }

  @Get('asr/models/:file')
  @MemberAccess()
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  async asrModel(@Param('file') file: string, @Res() res: Response) {
    const modelPath = await getTinyAsrModelPath(file);
    res.setHeader('Content-Type', 'application/gzip');
    streamTinyAsrModel(modelPath).pipe(res);
  }
}
