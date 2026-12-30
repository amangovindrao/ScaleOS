import { Inject, Injectable } from '@nestjs/common';
import type { AiSessionMode, DatabaseClient, Prisma } from '@scaleos/database';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '@scaleos/shared';
import { FEATURES, LIMITS } from '@scaleos/types';
import { FeatureService } from '../features/feature.service';
import { nextSequence } from '../finance/tax-store';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { recordAudit } from '../crm/crm-shared';
import { withFinanceTenant } from '../finance/finance-shared';
import { AnalyticsService } from '../analytics/analytics.service';
import type { PeriodInput } from '../analytics/analytics-logic';
import {
  AI_TOOLS,
  authorizeTool,
  buildDeterministicAnswer,
  detectLanguage,
  matchIntent,
} from './ai-logic';

/** A tool stays off while the module it reads from is switched off. */
const TOOL_FEATURES: Record<string, string> = {
  finance_overview: FEATURES.financeInvoicing,
  outstanding_invoices: FEATURES.financeInvoicing,
  revenue_forecast: FEATURES.financeInvoicing,
  expense_summary: FEATURES.financeExpenses,
  sales_pipeline: FEATURES.crmBasic,
  client_summary: FEATURES.crmBasic,
  project_status: FEATURES.deliveryProjects,
  team_summary: FEATURES.hrFullSuite,
};

interface AskInput {
  content: string;
  period?: PeriodInput;
}

interface AssistantAnswer {
  answer: string;
  provider: 'rule-based' | 'llm';
  language: string;
  tool: string | null;
  toolStatus: 'executed' | 'denied' | 'not_matched' | 'failed';
  toolResult: Record<string, unknown> | null;
}

@Injectable()
export class AssistantService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
  ) {}

  /** Counts one request per calendar month (UTC). The counter survives deleted sessions. */
  private async meter(auth: AuthContext) {
    await withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const used = await nextSequence(tx, orgId, 'ai_usage', new Date().toISOString().slice(0, 7));
      await this.features.assertWithinLimit(orgId, LIMITS.aiRequestsMonthly, used - 1);
    });
  }

  async askMetered(auth: AuthContext, input: AskInput): Promise<AssistantAnswer> {
    await this.meter(auth);
    return this.ask(auth, input);
  }

  listTools() {
    return AI_TOOLS;
  }

  async listSessions(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.aiSession.findMany({
        where: { organizationId: orgId, userId: auth.user.id },
        orderBy: { startedAt: 'desc' },
        take: 100,
      }),
    );
  }

  async createSession(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: { mode?: AiSessionMode; title?: string | null; language?: string },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const created = await tx.aiSession.create({
        data: {
          organizationId: orgId,
          userId: auth.user.id,
          title: input.title ?? null,
          mode: input.mode ?? 'text',
          language: input.language ?? 'en-IN',
          status: 'active',
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'ai.session.create',
        resourceType: 'ai_session',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async getSession(auth: AuthContext, sessionId: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const session = await tx.aiSession.findFirst({
        where: { id: sessionId, organizationId: orgId, userId: auth.user.id },
        include: {
          messages: { orderBy: { createdAt: 'asc' }, take: 200 },
          toolExecutions: { orderBy: { createdAt: 'desc' }, take: 100 },
        },
      });
      if (!session) throw new NotFoundError('AI session not found');
      return session;
    });
  }

  async endSession(auth: AuthContext, meta: RequestMeta | undefined, sessionId: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const session = await tx.aiSession.findFirst({
        where: { id: sessionId, organizationId: orgId, userId: auth.user.id },
      });
      if (!session) throw new NotFoundError('AI session not found');
      if (session.status === 'ended') throw new ConflictError('Session already ended');
      const updated = await tx.aiSession.update({
        where: { id: sessionId },
        data: { status: 'ended', endedAt: new Date() },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'ai.session.end',
        resourceType: 'ai_session',
        resourceId: sessionId,
        beforeState: session,
        afterState: updated,
      });
      return updated;
    });
  }

  async deleteSession(auth: AuthContext, meta: RequestMeta | undefined, sessionId: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const session = await tx.aiSession.findFirst({
        where: { id: sessionId, organizationId: orgId, userId: auth.user.id },
      });
      if (!session) throw new NotFoundError('AI session not found');
      await tx.aiSession.delete({ where: { id: sessionId } });
      await recordAudit(this.audit, tx, auth, meta, {
        action: 'ai.session.delete',
        resourceType: 'ai_session',
        resourceId: sessionId,
      });
      return { deleted: true };
    });
  }

  /** Stateless ask: routes the question, checks permissions, runs the tool and answers. */
  async ask(auth: AuthContext, input: AskInput): Promise<AssistantAnswer> {
    const language = detectLanguage(input.content);
    const intent = matchIntent(input.content);
    if (!intent) {
      return {
        answer: `I can answer questions about finance, invoices, expenses, leads, clients, projects and the team. Try: "What is our revenue this month?" or "Show overdue invoices".`,
        provider: 'rule-based',
        language,
        tool: null,
        toolStatus: 'not_matched',
        toolResult: null,
      };
    }
    const authorization = authorizeTool(intent.toolName, auth.permissions);
    const feature = TOOL_FEATURES[intent.toolName];
    if (
      authorization.allowed &&
      feature &&
      auth.organizationId &&
      !(await this.features.resolve(auth.organizationId, feature)).enabled
    ) {
      return {
        answer: 'That part of ScaleOs is not available in this workspace.',
        provider: 'rule-based',
        language,
        tool: intent.toolName,
        toolStatus: 'denied',
        toolResult: null,
      };
    }
    if (!authorization.allowed || !authorization.tool) {
      return {
        answer: 'You do not have permission to access that information.',
        provider: 'rule-based',
        language,
        tool: intent.toolName,
        toolStatus: 'denied',
        toolResult: null,
      };
    }
    const period = input.period ?? intent.period;
    try {
      const result = await this.runTool(auth, intent.toolName, period);
      const deterministic = buildDeterministicAnswer(intent.toolName, result);
      const llmAnswer = await this.polishWithProvider(input.content, intent.toolName, result);
      return {
        answer: llmAnswer ?? deterministic,
        provider: llmAnswer ? 'llm' : 'rule-based',
        language,
        tool: intent.toolName,
        toolStatus: 'executed',
        toolResult: result,
      };
    } catch (error) {
      return {
        answer: `I could not run that query: ${error instanceof AppError ? error.message : 'please try again'}`,
        provider: 'rule-based',
        language,
        tool: intent.toolName,
        toolStatus: 'failed',
        toolResult: null,
      };
    }
  }

  async sendMessage(auth: AuthContext, meta: RequestMeta | undefined, sessionId: string, input: AskInput) {
    const session = await withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const found = await tx.aiSession.findFirst({
        where: { id: sessionId, organizationId: orgId, userId: auth.user.id },
      });
      if (!found) throw new NotFoundError('AI session not found');
      if (found.status !== 'active') throw new ConflictError('AI session has ended');
      return found;
    });
    await this.meter(auth);
    const language = detectLanguage(input.content);
    const startedAt = Date.now();
    const intent = matchIntent(input.content);
    const period = input.period ?? intent?.period ?? { preset: 'month' };
    const answer = await this.ask(auth, { content: input.content, period });

    const result = await withFinanceTenant(this.db, auth, async (tx, orgId) => {
      await tx.aiMessage.create({
        data: { organizationId: orgId, sessionId, role: 'user', content: input.content },
      });
      if (intent) {
        const authorization = authorizeTool(intent.toolName, auth.permissions);
        await tx.aiToolExecution.create({
          data: {
            organizationId: orgId,
            sessionId,
            userId: auth.user.id,
            toolName: intent.toolName,
            riskLevel: authorization.tool?.riskLevel ?? 'read',
            inputArguments: { period } as unknown as Prisma.InputJsonValue,
            resultSummary: (answer.toolResult ?? {}) as unknown as Prisma.InputJsonValue,
            status: answer.toolStatus === 'executed' ? 'executed' : 'rejected',
            permissionDecision: authorization.allowed ? 'allowed' : 'denied',
            requiresConfirmation: authorization.tool?.requiresConfirmation ?? false,
            confirmedBy: null,
            errorCode: answer.toolStatus === 'failed' ? 'TOOL_FAILED' : null,
            durationMs: Date.now() - startedAt,
            startedAt: new Date(startedAt),
            finishedAt: new Date(),
          },
        });
      }
      const assistantMessage = await tx.aiMessage.create({
        data: { organizationId: orgId, sessionId, role: 'assistant', content: answer.answer },
      });
      await tx.aiSession.update({
        where: { id: sessionId },
        data: {
          language: session.language === 'en-IN' && language !== 'en-IN' ? language : undefined,
          title: session.title ?? input.content.slice(0, 80),
        },
      });
      return assistantMessage;
    });
    return { message: result, ...answer };
  }

  async createVoiceSession(auth: AuthContext, meta: RequestMeta | undefined, input: { language?: string }) {
    return this.createSession(auth, meta, {
      mode: 'voice',
      language: input.language ?? 'en-IN',
      title: 'Voice session',
    });
  }

  async listToolExecutions(auth: AuthContext, sessionId?: string) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.aiToolExecution.findMany({
        where: {
          organizationId: orgId,
          userId: auth.user.id,
          ...(sessionId ? { sessionId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  /** Approves or rejects a pending tool execution that required confirmation. */
  async decideToolExecution(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    executionId: string,
    decision: 'approved' | 'rejected',
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const execution = await tx.aiToolExecution.findFirst({
        where: { id: executionId, organizationId: orgId, userId: auth.user.id },
      });
      if (!execution) throw new NotFoundError('Tool execution not found');
      if (execution.status !== 'awaiting_confirmation' && execution.status !== 'pending') {
        throw new ConflictError(`Tool execution is ${execution.status}`);
      }
      const authorization = authorizeTool(execution.toolName, auth.permissions);
      if (!authorization.allowed) throw new ForbiddenError('You do not have permission to confirm this tool');
      const updated = await tx.aiToolExecution.update({
        where: { id: executionId },
        data: {
          status: decision,
          confirmedBy: auth.user.id,
          permissionDecision: 'allowed',
        },
      });
      await recordAudit(this.audit, tx, auth, meta, {
        action: `ai.tool.${decision}`,
        resourceType: 'ai_tool_execution',
        resourceId: executionId,
        beforeState: execution,
        afterState: updated,
      });
      return updated;
    });
  }

  providerStatus() {
    const configured = Boolean(
      process.env.AI_ASSISTANT_API_URL && process.env.AI_ASSISTANT_API_KEY && process.env.AI_ASSISTANT_MODEL,
    );
    return {
      configured,
      provider: configured ? 'openai-compatible' : 'rule-based',
      voice: {
        speechToTextConfigured: Boolean(process.env.AI_VOICE_STT_API_URL),
        textToSpeechConfigured: Boolean(process.env.AI_VOICE_TTS_API_URL),
      },
    };
  }

  private async runTool(auth: AuthContext, toolName: string, period: PeriodInput): Promise<Record<string, unknown>> {
    switch (toolName) {
      case 'finance_overview':
        return this.wrap(await this.analytics.financeOverview(auth, period));
      case 'outstanding_invoices':
        return this.wrap(await this.analytics.outstandingInvoices(auth));
      case 'expense_summary':
        return this.wrap(await this.analytics.expenseSummary(auth, period));
      case 'revenue_forecast':
        return this.wrap(await this.analytics.revenueForecast(auth));
      case 'sales_pipeline':
        return this.wrap(await this.analytics.salesPipeline(auth, period));
      case 'client_summary':
        return this.wrap(await this.analytics.clientSummary(auth, period));
      case 'project_status':
        return this.wrap(await this.analytics.projectStatus(auth));
      case 'team_summary':
        return this.wrap(await this.analytics.teamSummary(auth));
      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  }

  private wrap(result: object): Record<string, unknown> {
    return JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
  }

  private async polishWithProvider(question: string, toolName: string, result: Record<string, unknown>): Promise<string | null> {
    const url = process.env.AI_ASSISTANT_API_URL;
    const key = process.env.AI_ASSISTANT_API_KEY;
    const model = process.env.AI_ASSISTANT_MODEL;
    if (!url || !key || !model) return null;
    try {
      const response = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                'You are the ScaleOs assistant. Answer the question using ONLY the provided tool result data. Be concise and quote numbers exactly.',
            },
            { role: 'user', content: `Question: ${question}\nTool: ${toolName}\nResult: ${JSON.stringify(result)}` },
          ],
          temperature: 0.2,
        }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content?.trim();
      return content ? content : null;
    } catch {
      return null;
    }
  }

}
