import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, Public, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature, SkipFeatureCheck } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { BillingService } from './billing.service';
import { FinanceReportsService } from './reports.service';
import { GatewaysService } from './gateways.service';
import { FEATURES } from '@scaleos/types';
import { Throttle } from '@nestjs/throttler';

/** Money stays a decimal string. JSON numbers from older clients are converted once, here. */
const decimal = (max: number, positive = false) =>
  z
    .union([z.string().trim(), z.number().finite()])
    .transform((value) => String(value))
    .refine((value) => /^\d{1,12}(\.\d{1,4})?$/.test(value), 'Enter a valid amount')
    .refine((value) => Number(value) <= max && (!positive || /[1-9]/.test(value)), 'Amount is out of range');

const lineSchema = z.object({
  serviceId: z.string().uuid().optional().nullable(),
  description: z.string().trim().min(1).max(500),
  quantity: decimal(1000000, true),
  unitPrice: decimal(10000000000),
  discountPercent: decimal(100).optional(),
  taxRatePercent: decimal(100).optional(),
  taxRuleKey: z.string().trim().max(40).optional().nullable(),
  sacCode: z.string().regex(/^\d{4,8}$/).optional().nullable(),
  taxName: z.string().trim().max(60).optional().nullable(),
  taxInclusive: z.boolean().optional(),
  sortOrder: z.coerce.number().int().optional(),
});

const invoiceCreateSchema = z.object({
  clientId: z.string().uuid(),
  projectId: z.string().uuid().optional().nullable(),
  dealId: z.string().uuid().optional().nullable(),
  proposalId: z.string().uuid().optional().nullable(),
  contractId: z.string().uuid().optional().nullable(),
  milestoneId: z.string().uuid().optional().nullable(),
  currency: z.string().trim().length(3).optional(),
  exchangeRate: z.union([z.string().trim(), z.number().finite()]).transform(String).pipe(z.string().regex(/^\d{1,9}(\.\d{1,8})?$/)).optional(),
  issueDate: z.string().trim().optional(),
  dueDate: z.string().trim().optional(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  notes: z.string().max(5000).optional().nullable(),
  terms: z.string().max(5000).optional().nullable(),
  internalNotes: z.string().max(5000).optional().nullable(),
  taxRegime: z.enum(['gst', 'non_gst']).optional(),
  lines: z.array(lineSchema).min(1).max(200),
});

const invoiceUpdateSchema = invoiceCreateSchema.partial().extend({
  reason: z.string().max(500).optional(),
  lines: z.array(lineSchema).min(1).optional(),
});

const reasonSchema = z.object({ reason: z.string().trim().min(1).max(1000) });

const invoiceListSchema = z.object({
  status: z
    .enum(['draft', 'pending_approval', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled', 'void'])
    .optional(),
  clientId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  search: z.string().trim().max(120).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  overdueOnly: z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1').optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const paymentMethodEnum = z.enum(['bank_transfer', 'upi', 'cash', 'card', 'payment_gateway', 'other']);

const paymentCreateSchema = z.object({
  invoiceId: z.string().uuid().optional().nullable(),
  clientId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  amount: decimal(10000000000),
  currency: z.string().trim().length(3).optional(),
  method: paymentMethodEnum,
  methodLabel: z.string().trim().max(80).optional().nullable(),
  referenceNumber: z.string().trim().max(160).optional().nullable(),
  paymentDate: z.string().trim().optional(),
  notes: z.string().max(5000).optional().nullable(),
  tds: z.object({ ruleKey: z.string().trim().min(1).max(40), amount: decimal(10000000000, true) }).optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(100).optional(),
});

const paymentListSchema = z.object({
  invoiceId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(),
  status: z.enum(['recorded', 'pending_verification', 'failed', 'refunded', 'partially_refunded', 'reversed']).optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const refundCreateSchema = z.object({
  amount: decimal(10000000000),
  reason: z.string().trim().min(1).max(1000),
  notes: z.string().max(5000).optional().nullable(),
});

const refundDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'processed']),
  comment: z.string().max(1000).optional(),
});

const creditNoteCreateSchema = z.object({
  invoiceId: z.string().uuid(),
  reason: z.string().trim().min(1).max(1000),
  notes: z.string().max(5000).optional().nullable(),
  lines: z.array(lineSchema).min(1),
});

const taxRateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  ratePercent: decimal(100),
  isInclusive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  description: z.string().max(1000).optional().nullable(),
});

const taxRateUpdateSchema = taxRateSchema.partial();

const settingsSchema = z
  .object({
    baseCurrency: z.string().trim().length(3).optional(),
    taxInclusiveDefault: z.boolean().optional(),
    defaultPaymentTerms: z.coerce.number().int().min(0).max(365).optional(),
    invoicePrefix: z.string().trim().min(1).max(20).optional(),
    invoiceNumberFormat: z.string().trim().min(1).max(80).optional(),
    financialYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
    gstEnabled: z.boolean().optional(),
    gstin: z.string().trim().max(20).optional(),
    legalName: z.string().trim().max(200).optional(),
    taxRegistrationNumber: z.string().trim().max(40).optional(),
    invoiceNotes: z.string().max(5000).optional(),
    invoiceTerms: z.string().max(5000).optional(),
    invoiceBrandColor: z.string().trim().max(9).optional(),
    agingPeriods: z.array(z.object({
      key: z.string().min(1).max(40),
      label: z.string().min(1).max(80),
      minDays: z.number().int(),
      maxDays: z.number().int().nullable(),
    })).optional(),
  })
  .strict();

const recurringCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  clientId: z.string().uuid(),
  projectId: z.string().uuid().optional().nullable(),
  frequency: z.enum(['weekly', 'monthly', 'quarterly', 'semi_annual', 'annual', 'custom']),
  customIntervalDays: z.coerce.number().int().min(1).max(3650).optional().nullable(),
  startDate: z.string().trim(),
  endDate: z.string().trim().optional().nullable(),
  currency: z.string().trim().length(3).optional(),
  template: z.object({
    lines: z.array(lineSchema).min(1),
    notes: z.string().max(5000).optional().nullable(),
    terms: z.string().max(5000).optional().nullable(),
    paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  }),
  autoIssue: z.boolean().optional(),
  reminderDaysBefore: z.coerce.number().int().min(0).max(60).optional(),
});

const gatewayCreateSchema = z.object({
  provider: z.enum(['razorpay', 'stripe', 'payu', 'phonepe', 'generic']),
  displayName: z.string().trim().min(1).max(120),
  mode: z.enum(['test', 'live']).optional(),
  credentials: z.record(z.string(), z.unknown()),
  config: z.record(z.string(), z.unknown()).optional(),
  isEnabled: z.boolean().optional(),
});

const gatewayUpdateSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  mode: z.enum(['test', 'live']).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  isEnabled: z.boolean().optional(),
});

@RequireFeature(FEATURES.financeInvoicing)
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly billing: BillingService,
    private readonly reports: FinanceReportsService,
    private readonly gateways: GatewaysService,
  ) {}

  @Get('settings')
  @RequirePermissions('finance.settings.read')
  getSettings(@CurrentAuth() auth: AuthContext) {
    return this.billing.getSettings(auth);
  }

  @Patch('settings')
  @RequirePermissions('finance.settings.manage')
  updateSettings(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(settingsSchema)) body: z.infer<typeof settingsSchema>,
  ) {
    return this.billing.updateSettings(auth, meta, body);
  }

  @Get('tax-rates')
  @RequirePermissions('finance.settings.read')
  listTaxRates(@CurrentAuth() auth: AuthContext) {
    return this.billing.listTaxRates(auth);
  }

  @Post('tax-rates')
  @RequirePermissions('finance.settings.manage')
  createTaxRate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(taxRateSchema)) body: z.infer<typeof taxRateSchema>,
  ) {
    return this.billing.createTaxRate(auth, meta, body);
  }

  @Patch('tax-rates/:id')
  @RequirePermissions('finance.settings.manage')
  updateTaxRate(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(taxRateUpdateSchema)) body: z.infer<typeof taxRateUpdateSchema>,
  ) {
    return this.billing.updateTaxRate(auth, meta, id, body);
  }

  @Get('invoices')
  @RequirePermissions('finance.invoices.read')
  listInvoices(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(invoiceListSchema)) query: z.infer<typeof invoiceListSchema>,
  ) {
    return this.billing.listInvoices(auth, query);
  }

  @Post('invoices')
  @RequirePermissions('finance.invoices.create')
  createInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(invoiceCreateSchema)) body: z.infer<typeof invoiceCreateSchema>,
  ) {
    return this.billing.createInvoice(auth, meta, body);
  }

  @Get('invoices/:id')
  @RequirePermissions('finance.invoices.read')
  getInvoice(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.billing.getInvoice(auth, id);
  }

  @Patch('invoices/:id')
  @RequirePermissions('finance.invoices.update')
  updateInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(invoiceUpdateSchema)) body: z.infer<typeof invoiceUpdateSchema>,
  ) {
    return this.billing.updateInvoice(auth, meta, id, body);
  }

  @Delete('invoices/:id')
  @RequirePermissions('finance.invoices.delete')
  deleteInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.billing.deleteInvoice(auth, meta, id);
  }

  @Post('invoices/:id/submit')
  @RequirePermissions('finance.invoices.update')
  submitInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.billing.submitInvoiceForApproval(auth, meta, id);
  }

  @Post('invoices/:id/issue')
  @RequirePermissions('finance.invoices.update')
  issueInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.billing.issueInvoice(auth, meta, id);
  }

  @Post('invoices/:id/approve-and-issue')
  @RequirePermissions('finance.invoices.approve')
  approveInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.billing.issueInvoice(auth, meta, id);
  }

  @Post('invoices/:id/cancel')
  @RequirePermissions('finance.invoices.update')
  cancelInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reasonSchema)) body: z.infer<typeof reasonSchema>,
  ) {
    return this.billing.cancelInvoice(auth, meta, id, body.reason);
  }

  @Post('invoices/:id/void')
  @RequirePermissions('finance.invoices.approve')
  voidInvoice(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reasonSchema)) body: z.infer<typeof reasonSchema>,
  ) {
    return this.billing.voidInvoice(auth, meta, id, body.reason);
  }

  @Get('payments')
  @RequirePermissions('finance.payments.read')
  listPayments(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(paymentListSchema)) query: {
      invoiceId?: string;
      clientId?: string;
      status?: string;
      from?: string;
      to?: string;
      page: number;
      pageSize: number;
    },
  ) {
    return this.billing.listPayments(auth, query);
  }

  @Post('payments')
  @RequirePermissions('finance.payments.create')
  recordPayment(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(paymentCreateSchema)) body: z.infer<typeof paymentCreateSchema>,
  ) {
    return this.billing.recordPayment(auth, meta, body);
  }

  @Post('payments/:id/refunds')
  @RequirePermissions('finance.refunds.create')
  requestRefund(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(refundCreateSchema)) body: z.infer<typeof refundCreateSchema>,
  ) {
    return this.billing.requestRefund(auth, meta, id, body);
  }

  @Patch('refunds/:id')
  @RequirePermissions('finance.refunds.approve')
  decideRefund(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(refundDecisionSchema)) body: z.infer<typeof refundDecisionSchema>,
  ) {
    return this.billing.decideRefund(auth, meta, id, body.decision, body.comment);
  }

  @Get('credit-notes')
  @RequirePermissions('finance.credit_notes.read')
  listCreditNotes(@CurrentAuth() auth: AuthContext, @Query('invoiceId') invoiceId?: string) {
    return this.billing.listCreditNotes(auth, invoiceId);
  }

  @Post('credit-notes')
  @RequirePermissions('finance.credit_notes.create')
  createCreditNote(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(creditNoteCreateSchema)) body: z.infer<typeof creditNoteCreateSchema>,
  ) {
    return this.billing.createCreditNote(auth, meta, body);
  }

  @Post('credit-notes/:id/issue')
  @RequirePermissions('finance.credit_notes.approve')
  issueCreditNote(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.billing.issueCreditNote(auth, meta, id);
  }

  @Post('credit-notes/:id/void')
  @RequirePermissions('finance.credit_notes.void')
  voidCreditNote(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reasonSchema)) body: z.infer<typeof reasonSchema>,
  ) {
    return this.billing.voidCreditNote(auth, meta, id, body.reason);
  }

  @Get('recurring-invoices')
  @RequirePermissions('finance.recurring_invoices.read')
  listRecurring(@CurrentAuth() auth: AuthContext) {
    return this.reports.listRecurringInvoices(auth);
  }

  @Post('recurring-invoices')
  @RequirePermissions('finance.recurring_invoices.create')
  createRecurring(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(recurringCreateSchema)) body: z.infer<typeof recurringCreateSchema>,
  ) {
    return this.reports.createRecurringInvoice(auth, meta, body);
  }

  @Post('recurring-invoices/:id/status')
  @RequirePermissions('finance.recurring_invoices.update')
  updateRecurringStatus(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ status: z.enum(['active', 'paused', 'cancelled', 'completed']) })))
    body: { status: 'active' | 'paused' | 'cancelled' | 'completed' },
  ) {
    return this.reports.updateRecurringStatus(auth, meta, id, body.status);
  }

  @Post('recurring-invoices/generate-due')
  @RequirePermissions('finance.invoices.create')
  generateDue(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(z.object({ asOf: z.string().trim().optional() }))) body: { asOf?: string },
  ) {
    return this.reports.generateDueRecurring(auth, meta, body.asOf);
  }

  @Get('dashboard')
  @RequirePermissions('finance.reports.read')
  dashboard(@CurrentAuth() auth: AuthContext, @Query('asOf') asOf?: string) {
    return this.reports.dashboard(auth, asOf);
  }

  @Get('reports/aging')
  @RequirePermissions('finance.reports.read')
  aging(@CurrentAuth() auth: AuthContext, @Query('asOf') asOf?: string) {
    return this.reports.agingReport(auth, asOf);
  }

  @Get('reports/monthly-revenue')
  @RequirePermissions('finance.reports.read')
  monthlyRevenue(@CurrentAuth() auth: AuthContext, @Query('year') year?: string) {
    return this.reports.monthlyRevenue(auth, year ? Number(year) : undefined);
  }

  @Get('reports/clients/:clientId/statement')
  @RequirePermissions('finance.reports.read')
  clientStatement(@CurrentAuth() auth: AuthContext, @Param('clientId') clientId: string) {
    return this.reports.clientStatement(auth, clientId);
  }

  @Get('reports/projects/profitability')
  @RequirePermissions('finance.reports.read')
  projectProfitability(@CurrentAuth() auth: AuthContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.projectProfitability(auth, from, to);
  }

  @Get('reports/expenses/summary')
  @RequirePermissions('finance.reports.read')
  expenseSummary(@CurrentAuth() auth: AuthContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.expenseSummary(auth, from, to);
  }

  @Get('reports/tax-summary')
  @RequirePermissions('finance.reports.read')
  taxSummary(@CurrentAuth() auth: AuthContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.taxSummary(auth, from, to);
  }

  @Get('gateways')
  @RequirePermissions('finance.gateways.read')
  listGateways(@CurrentAuth() auth: AuthContext) {
    return this.gateways.listConnections(auth);
  }

  @Post('gateways')
  @RequirePermissions('finance.gateways.manage')
  createGateway(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(gatewayCreateSchema)) body: z.infer<typeof gatewayCreateSchema>,
  ) {
    return this.gateways.createConnection(auth, meta, body);
  }

  @Patch('gateways/:id')
  @RequirePermissions('finance.gateways.manage')
  updateGateway(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(gatewayUpdateSchema)) body: z.infer<typeof gatewayUpdateSchema>,
  ) {
    return this.gateways.updateConnection(auth, meta, id, body);
  }

  @Delete('gateways/:id')
  @RequirePermissions('finance.gateways.manage')
  deleteGateway(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.gateways.deleteConnection(auth, meta, id);
  }

  @Post('gateways/:id/verify')
  @RequirePermissions('finance.gateways.manage')
  verifyGateway(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.gateways.verifyConnection(auth, meta, id);
  }

  @Post('gateways/:id/payment-orders')
  @RequirePermissions('finance.payments.create')
  createPaymentOrder(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ invoiceId: z.string().uuid() }))) body: { invoiceId: string },
  ) {
    return this.gateways.createPaymentOrder(auth, meta, id, body.invoiceId);
  }

  @Get('transactions')
  @RequirePermissions('finance.payments.read')
  listTransactions(@CurrentAuth() auth: AuthContext, @Query('connectionId') connectionId?: string) {
    return this.gateways.listTransactions(auth, connectionId);
  }

  @Get('webhook-events')
  @RequirePermissions('finance.gateways.read')
  listWebhookEvents(@CurrentAuth() auth: AuthContext, @Query('connectionId') connectionId?: string) {
    return this.gateways.listWebhookEvents(auth, connectionId);
  }

  @Public()
  @SkipFeatureCheck()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('webhooks/:connectionId')
  processWebhook(
    @Param('connectionId') connectionId: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: { rawBody?: Buffer; body?: unknown },
    @Body() body: unknown,
  ) {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
    return this.gateways.processWebhook(connectionId, headers, rawBody, body);
  }
}
