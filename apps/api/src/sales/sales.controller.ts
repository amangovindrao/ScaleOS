import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { renderPdf, type PrintableDocument } from '@scaleos/database';
import { FEATURES } from '@scaleos/types';
import {
  CurrentAuth,
  CurrentMeta,
  IgnoreSession,
  MemberAccess,
  Public,
  RequireFeature,
  RequirePermissions,
  type AuthContext,
  type RequestMeta,
} from '../auth/auth.types';
import { FinanceModule } from '../finance/finance.module';
import {
  ClientsService,
  clientSchema,
  clientUpdateSchema,
  serviceSchema,
  serviceUpdateSchema,
} from './clients.service';
import * as flow from './flow.service';
import { LinksService, linkListSchema, sendSchema, type SendInput } from './links.service';
import {
  ProposalsService,
  contractSchema,
  contractUpdateSchema,
  proposalSchema,
  proposalUpdateSchema,
} from './proposals.service';
import { PublicLinkService, declineSchema, signSchema } from './public-link.service';
import { IdPipe, body, id, listQuery, text, type ListQuery } from './sales-shared';

const Auth = () => CurrentAuth();
const Meta = () => CurrentMeta();
const Id = () => Param('id', IdPipe);
const In = <T>(schema: z.ZodType<T>) => Body(body(schema));
const List = () => Query(body(listQuery));
const Send = () => Body(body(z.preprocess((v) => v ?? {}, sendSchema)));

function pdf(doc: PrintableDocument) {
  return new StreamableFile(renderPdf(doc), {
    type: 'application/pdf',
    disposition: `attachment; filename="${doc.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`,
  });
}

const reasonSchema = z.object({ reason: text(300) });

@RequireFeature(FEATURES.crmBasic)
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermissions('crm.companies.read')
  list(@Auth() a: AuthContext, @List() q: ListQuery) {
    return this.clients.list(a, q);
  }

  @Post()
  @RequirePermissions('crm.companies.create')
  create(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(clientSchema) b: z.infer<typeof clientSchema>,
  ) {
    return this.clients.create(a, m, b);
  }

  @Post('from-lead/:id')
  @RequirePermissions('crm.companies.create', 'crm.leads.read')
  fromLead(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.clients.fromLead(a, m, i);
  }

  @Get('export')
  @RequirePermissions('crm.companies.read')
  exportClients(@Auth() a: AuthContext) {
    return this.clients.exportRows(a);
  }

  @Post('import')
  @RequirePermissions('crm.companies.create')
  importClients(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Body()
    body: { fileName: string; content?: string; contentBase64?: string },
  ) {
    return this.clients.importRows(a, m, body);
  }

  @Get(':id')
  @RequirePermissions('crm.companies.read')
  get(@Auth() a: AuthContext, @Id() i: string) {
    return this.clients.get(a, i);
  }

  @Patch(':id')
  @RequirePermissions('crm.companies.update')
  update(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(clientUpdateSchema) b: z.infer<typeof clientUpdateSchema>,
  ) {
    return this.clients.update(a, m, i, b);
  }

  @Post(':id/archive')
  @RequirePermissions('crm.companies.delete')
  archive(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.clients.setArchived(a, m, i, true);
  }

  @Post(':id/restore')
  @RequirePermissions('crm.companies.delete')
  restore(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.clients.setArchived(a, m, i, false);
  }
}

@RequireFeature(FEATURES.salesServiceCatalog)
@Controller('services')
export class ServicesController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermissions('crm.services.read')
  list(@Auth() a: AuthContext, @List() q: ListQuery) {
    return this.clients.listServices(a, q);
  }

  @Post()
  @RequirePermissions('crm.services.create')
  create(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(serviceSchema) b: z.infer<typeof serviceSchema>,
  ) {
    return this.clients.createService(a, m, b);
  }

  @Get(':id')
  @RequirePermissions('crm.services.read')
  get(@Auth() a: AuthContext, @Id() i: string) {
    return this.clients.getService(a, i);
  }

  @Patch(':id')
  @RequirePermissions('crm.services.update')
  update(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(serviceUpdateSchema) b: z.infer<typeof serviceUpdateSchema>,
  ) {
    return this.clients.updateService(a, m, i, b);
  }

  @Delete(':id')
  @RequirePermissions('crm.services.delete')
  remove(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.clients.deleteService(a, m, i);
  }
}

@RequireFeature(FEATURES.salesProposalsContracts)
@Controller('proposals')
export class ProposalsController {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly flows: flow.FlowService,
  ) {}

  @Get()
  @RequirePermissions('crm.quotations.read')
  list(@Auth() a: AuthContext, @List() q: ListQuery) {
    return this.proposals.list(a, q);
  }

  @Post()
  @RequirePermissions('crm.quotations.create')
  create(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(proposalSchema) b: z.infer<typeof proposalSchema>,
  ) {
    return this.proposals.create(a, m, b);
  }

  @Get(':id')
  @RequirePermissions('crm.quotations.read')
  get(@Auth() a: AuthContext, @Id() i: string) {
    return this.proposals.get(a, i);
  }

  @Get(':id/pdf')
  @RequirePermissions('crm.quotations.read')
  async pdf(@Auth() a: AuthContext, @Id() i: string) {
    return pdf(await this.proposals.document(a, i));
  }

  @Patch(':id')
  @RequirePermissions('crm.quotations.update')
  update(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(proposalUpdateSchema) b: z.infer<typeof proposalUpdateSchema>,
  ) {
    return this.proposals.update(a, m, i, b);
  }

  @Post(':id/send')
  @RequirePermissions('crm.quotations.share')
  @RequireFeature(FEATURES.salesProposalsContracts, FEATURES.portalClientHub)
  send(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string, @Send() b: SendInput) {
    return this.proposals.send(a, m, i, b);
  }

  @Post(':id/revise')
  @RequirePermissions('crm.quotations.update')
  revise(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.proposals.revise(a, m, i);
  }

  @Post(':id/withdraw')
  @RequirePermissions('crm.quotations.update')
  withdraw(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.proposals.withdraw(a, m, i);
  }

  @Post(':id/start-project')
  @RequirePermissions('delivery.projects.create', 'delivery.tasks.create')
  @RequireFeature(FEATURES.salesProposalsContracts, FEATURES.deliveryProjects)
  start(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(flow.kickoffSchema) b: z.infer<typeof flow.kickoffSchema>,
  ) {
    return this.flows.startProject(a, m, i, b);
  }
}

@RequireFeature(FEATURES.salesProposalsContracts)
@Controller('contracts')
export class ContractsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Get()
  @RequirePermissions('crm.contracts.read')
  list(@Auth() a: AuthContext, @List() q: ListQuery) {
    return this.proposals.listContracts(a, q);
  }

  @Post()
  @RequirePermissions('crm.contracts.create')
  create(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(contractSchema) b: z.infer<typeof contractSchema>,
  ) {
    return this.proposals.createContract(a, m, b);
  }

  @Get(':id')
  @RequirePermissions('crm.contracts.read')
  get(@Auth() a: AuthContext, @Id() i: string) {
    return this.proposals.getContract(a, i);
  }

  @Get(':id/pdf')
  @RequirePermissions('crm.contracts.read')
  async pdf(@Auth() a: AuthContext, @Id() i: string) {
    return pdf(await this.proposals.contractDoc(a, i));
  }

  @Patch(':id')
  @RequirePermissions('crm.contracts.update')
  update(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(contractUpdateSchema) b: z.infer<typeof contractUpdateSchema>,
  ) {
    return this.proposals.updateContract(a, m, i, b);
  }

  @Post(':id/send')
  @RequirePermissions('crm.contracts.update')
  @RequireFeature(FEATURES.salesProposalsContracts, FEATURES.portalClientHub)
  send(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string, @Send() b: SendInput) {
    return this.proposals.sendContract(a, m, i, b);
  }

  @Post(':id/revise')
  @RequirePermissions('crm.contracts.update')
  revise(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.proposals.reviseContract(a, m, i);
  }

  @Post(':id/end')
  @RequirePermissions('crm.contracts.update')
  end(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(reasonSchema) b: z.infer<typeof reasonSchema>,
  ) {
    return this.proposals.endContract(a, m, i, b.reason);
  }
}

@RequireFeature(FEATURES.deliveryChangeOrders)
@Controller('change-orders')
export class ChangeOrdersController {
  constructor(private readonly flows: flow.FlowService) {}

  @Get()
  @RequirePermissions('delivery.projects.update')
  list(@Auth() a: AuthContext, @List() q: ListQuery) {
    return this.flows.listChangeOrders(a, q);
  }

  @Post()
  @RequirePermissions('delivery.projects.update')
  create(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(flow.changeOrderSchema) b: z.infer<typeof flow.changeOrderSchema>,
  ) {
    return this.flows.createChangeOrder(a, m, b);
  }

  @Get(':id')
  @RequirePermissions('delivery.projects.update')
  get(@Auth() a: AuthContext, @Id() i: string) {
    return this.flows.getChangeOrder(a, i);
  }

  @Patch(':id')
  @RequirePermissions('delivery.projects.update')
  update(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(flow.changeOrderUpdateSchema) b: z.infer<typeof flow.changeOrderUpdateSchema>,
  ) {
    return this.flows.updateChangeOrder(a, m, i, b);
  }

  @Post(':id/send')
  @RequirePermissions('delivery.projects.update')
  @RequireFeature(FEATURES.deliveryChangeOrders, FEATURES.portalClientHub)
  send(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string, @Send() b: SendInput) {
    return this.flows.sendChangeOrder(a, m, i, b);
  }

  @Post(':id/cancel')
  @RequirePermissions('delivery.projects.update')
  cancel(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.flows.cancelChangeOrder(a, m, i);
  }
}

const reminderQuery = z.object({ invoiceId: id.optional() });

@RequireFeature(FEATURES.financeInvoicing)
@Controller('billing')
export class BillingFlowController {
  constructor(private readonly flows: flow.FlowService) {}

  @Post('deposits/:id/payment')
  @RequirePermissions('finance.payments.create')
  deposit(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(flow.depositPaymentSchema) b: z.infer<typeof flow.depositPaymentSchema>,
  ) {
    return this.flows.recordDeposit(a, m, i, b);
  }

  @Get('receipt-vouchers/:id/pdf')
  @RequirePermissions('finance.payments.read')
  async voucher(@Auth() a: AuthContext, @Id() i: string) {
    return pdf(await this.flows.voucher(a, i));
  }

  @Get('projects/:id')
  @RequirePermissions('finance.invoices.read')
  summary(@Auth() a: AuthContext, @Id() i: string) {
    return this.flows.billingSummary(a, i);
  }

  @Post('projects/:id/invoice')
  @RequirePermissions('finance.invoices.create')
  invoice(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(flow.projectInvoiceSchema) b: z.infer<typeof flow.projectInvoiceSchema>,
  ) {
    return this.flows.createProjectInvoice(a, m, i, b);
  }

  @Get('invoices/:id/pdf')
  @RequirePermissions('finance.invoices.read')
  async invoicePdf(@Auth() a: AuthContext, @Id() i: string) {
    return pdf(await this.flows.invoiceDocument(a, i));
  }

  @Post('invoices/:id/send')
  @RequirePermissions('finance.invoices.send')
  @RequireFeature(FEATURES.financeInvoicing, FEATURES.portalClientHub)
  send(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string, @Send() b: SendInput) {
    return this.flows.sendInvoice(a, m, i, b);
  }

  @Post('invoices/:id/remind')
  @RequirePermissions('finance.invoices.send')
  remind(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.flows.remind(a, m, i);
  }

  @Get('reminders')
  @RequirePermissions('finance.invoices.read')
  reminders(@Auth() a: AuthContext, @Query(body(reminderQuery)) q: z.infer<typeof reminderQuery>) {
    return this.flows.listReminders(a, q.invoiceId);
  }

  @Get('settings')
  @RequirePermissions('finance.invoices.read')
  settings(@Auth() a: AuthContext) {
    return this.flows.getSettings(a);
  }

  @Patch('settings/reminders')
  @RequirePermissions('finance.settings.manage')
  reminderSettings(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(flow.reminderSettingsSchema) b: z.infer<typeof flow.reminderSettingsSchema>,
  ) {
    return this.flows.updateReminderSettings(a, m, b);
  }

  @Patch('settings/tax')
  @RequirePermissions('finance.settings.manage')
  @RequireFeature(FEATURES.financeInvoicing, FEATURES.financeGstTds)
  taxSettings(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(flow.taxSettingsSchema) b: z.infer<typeof flow.taxSettingsSchema>,
  ) {
    return this.flows.updateTaxSettings(a, m, b);
  }

  @Get('tax-rules')
  @RequirePermissions('finance.invoices.read')
  @RequireFeature(FEATURES.financeInvoicing, FEATURES.financeGstTds)
  rules(@Auth() a: AuthContext) {
    return this.flows.listRules(a);
  }

  @Post('tax-rules')
  @RequirePermissions('finance.settings.manage')
  @RequireFeature(FEATURES.financeInvoicing, FEATURES.financeGstTds)
  createRule(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @In(flow.taxRuleSchema) b: z.infer<typeof flow.taxRuleSchema>,
  ) {
    return this.flows.createRule(a, m, b);
  }

  @Post('tax-rules/:id/close')
  @RequirePermissions('finance.settings.manage')
  @RequireFeature(FEATURES.financeInvoicing, FEATURES.financeGstTds)
  closeRule(
    @Auth() a: AuthContext,
    @Meta() m: RequestMeta,
    @Id() i: string,
    @In(flow.closeRuleSchema) b: z.infer<typeof flow.closeRuleSchema>,
  ) {
    return this.flows.closeRule(a, m, i, b.effectiveTo);
  }

  @Get('jobs')
  @RequirePermissions('finance.settings.read')
  jobs(@Auth() a: AuthContext) {
    return this.flows.listJobs(a);
  }

  @Post('jobs/:id/retry')
  @RequirePermissions('finance.settings.manage')
  retry(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.flows.retryJob(a, m, i);
  }
}

/** Per-document permissions are checked in LinksService. */
@RequireFeature(FEATURES.portalClientHub)
@Controller('client-links')
export class ClientLinksController {
  constructor(private readonly links: LinksService) {}

  @Get()
  @MemberAccess()
  list(@Auth() a: AuthContext, @Query(body(linkListSchema)) q: z.infer<typeof linkListSchema>) {
    return this.links.list(a, q);
  }

  @Post(':id/revoke')
  @MemberAccess()
  revoke(@Auth() a: AuthContext, @Meta() m: RequestMeta, @Id() i: string) {
    return this.links.revoke(a, m, i);
  }
}

/** The token travels in a header so it never appears in URLs or access logs. */
@Public()
@IgnoreSession()
@Controller('public/client-link')
export class PublicLinkController {
  constructor(private readonly links: PublicLinkService) {}

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  view(@Headers('x-client-link') t: string | undefined, @Meta() m: RequestMeta) {
    return this.links.view(t, m);
  }

  @Post('otp')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  otp(@Headers('x-client-link') t: string | undefined) {
    return this.links.requestOtp(t);
  }

  @Post('sign')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  sign(
    @Headers('x-client-link') t: string | undefined,
    @Meta() m: RequestMeta,
    @In(signSchema) b: z.infer<typeof signSchema>,
  ) {
    return this.links.sign(t, b, m);
  }

  @Post('decline')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  decline(
    @Headers('x-client-link') t: string | undefined,
    @Meta() m: RequestMeta,
    @In(declineSchema) b: z.infer<typeof declineSchema>,
  ) {
    return this.links.decline(t, b.reason, m);
  }

  @Post('pay')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  pay(@Headers('x-client-link') t: string | undefined, @Meta() m: RequestMeta) {
    return this.links.pay(t, m);
  }
}

@Module({
  imports: [FinanceModule],
  controllers: [
    ClientsController,
    ServicesController,
    ProposalsController,
    ContractsController,
    ChangeOrdersController,
    BillingFlowController,
    ClientLinksController,
    PublicLinkController,
  ],
  providers: [ClientsService, ProposalsService, LinksService, flow.FlowService, PublicLinkService],
  exports: [ClientsService],
})
export class SalesModule {}
