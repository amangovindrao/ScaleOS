import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AssistantService } from './assistant.service';
import { FEATURES } from '@scaleos/types';

const periodSchema = z.object({
  preset: z.enum(['today', '7d', '30d', 'month', 'quarter', 'year', 'custom']).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

const askSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  period: periodSchema.optional(),
});

const sessionCreateSchema = z.object({
  mode: z.enum(['text', 'voice']).optional(),
  title: z.string().trim().max(200).optional().nullable(),
  language: z.string().trim().max(35).optional(),
});

const voiceSessionSchema = z.object({ language: z.string().trim().max(35).optional() });

const toolDecisionSchema = z.object({ decision: z.enum(['approved', 'rejected']) });

@RequireFeature(FEATURES.aiTextCopilot)
@Controller('ai')
export class AiController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('tools')
  @RequirePermissions('ai.assistant.read')
  listTools() {
    return this.assistant.listTools();
  }

  @Get('settings')
  @RequirePermissions('ai.settings.read')
  settings() {
    return this.assistant.providerStatus();
  }

  @Post('ask')
  @RequirePermissions('ai.assistant.use')
  ask(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(askSchema)) body: z.infer<typeof askSchema>,
  ) {
    return this.assistant.askMetered(auth, body);
  }

  @Get('sessions')
  @RequirePermissions('ai.assistant.use')
  listSessions(@CurrentAuth() auth: AuthContext) {
    return this.assistant.listSessions(auth);
  }

  @Post('sessions')
  @RequirePermissions('ai.assistant.use')
  createSession(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(sessionCreateSchema)) body: z.infer<typeof sessionCreateSchema>,
  ) {
    return this.assistant.createSession(auth, meta, body);
  }

  @Get('sessions/:id')
  @RequirePermissions('ai.assistant.use')
  getSession(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.assistant.getSession(auth, id);
  }

  @Post('sessions/:id/messages')
  @RequirePermissions('ai.assistant.use')
  sendMessage(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(askSchema)) body: z.infer<typeof askSchema>,
  ) {
    return this.assistant.sendMessage(auth, meta, id, body);
  }

  @Patch('sessions/:id/end')
  @RequirePermissions('ai.assistant.use')
  endSession(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.assistant.endSession(auth, meta, id);
  }

  @Delete('sessions/:id')
  @RequirePermissions('ai.sessions.delete')
  deleteSession(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.assistant.deleteSession(auth, meta, id);
  }

  @RequireFeature(FEATURES.aiVoice)
  @Post('voice/sessions')
  @RequirePermissions('ai.voice.use')
  createVoiceSession(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(voiceSessionSchema)) body: z.infer<typeof voiceSessionSchema>,
  ) {
    return this.assistant.createVoiceSession(auth, meta, body);
  }

  @RequireFeature(FEATURES.aiVoice)
  @Post('voice/sessions/:id/transcript')
  @RequirePermissions('ai.voice.use')
  submitTranscript(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(askSchema)) body: z.infer<typeof askSchema>,
  ) {
    return this.assistant.sendMessage(auth, meta, id, body);
  }

  @Get('tool-executions')
  @RequirePermissions('ai.assistant.use')
  listExecutions(@CurrentAuth() auth: AuthContext, @Query('sessionId') sessionId?: string) {
    return this.assistant.listToolExecutions(auth, sessionId);
  }

  @Patch('tool-executions/:id')
  @RequirePermissions('ai.assistant.use')
  decideExecution(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(toolDecisionSchema)) body: z.infer<typeof toolDecisionSchema>,
  ) {
    return this.assistant.decideToolExecution(auth, meta, id, body.decision);
  }
}
