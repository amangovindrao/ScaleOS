import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, CurrentMeta, RequirePermissions, type AuthContext, type RequestMeta, RequireFeature } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ExpensesService } from './expenses.service';
import { FEATURES } from '@scaleos/types';

const paymentMethodEnum = z.enum(['bank_transfer', 'upi', 'cash', 'card', 'payment_gateway', 'other']);

const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional().nullable(),
  sortOrder: z.coerce.number().int().optional(),
});

const categoryUpdateSchema = categorySchema.partial().extend({ isActive: z.boolean().optional() });

const expenseCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).optional().nullable(),
  categoryId: z.string().uuid(),
  amount: z.union([z.string(), z.number()]),
  currency: z.string().trim().length(3).optional(),
  expenseDate: z.string().trim().optional(),
  paymentMethod: paymentMethodEnum,
  methodLabel: z.string().trim().max(80).optional().nullable(),
  vendorId: z.string().uuid().optional().nullable(),
  recipientName: z.string().trim().max(200).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  receiptFileId: z.string().uuid().optional().nullable(),
  isReimbursable: z.boolean().optional(),
  internalNotes: z.string().max(5000).optional().nullable(),
  submit: z.boolean().optional(),
});

const expenseUpdateSchema = expenseCreateSchema.partial();

const expenseListSchema = z.object({
  status: z.enum(['draft', 'submitted', 'info_requested', 'approved', 'rejected', 'reimbursed', 'cancelled']).optional(),
  categoryId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  submittedBy: z.string().uuid().optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

const expenseActionSchema = z.object({
  action: z.enum(['submit', 'info_request', 'approve', 'reject', 'reimburse', 'cancel']),
  comment: z.string().max(1000).optional(),
});

const reimbursementCreateSchema = z.object({
  expenseIds: z.array(z.string().uuid()).min(1),
  notes: z.string().max(5000).optional().nullable(),
});

const reimbursementActionSchema = z.object({
  action: z.enum(['approve', 'reject', 'pay']),
  method: paymentMethodEnum.optional(),
  methodLabel: z.string().trim().max(80).optional().nullable(),
  referenceNumber: z.string().trim().max(160).optional().nullable(),
});

const approvalPolicySchema = z.object({
  id: z.string().uuid().optional(),
  workflowType: z.enum(['expense', 'vendor_bill', 'refund', 'credit_note', 'invoice_cancel']),
  name: z.string().trim().min(1).max(160),
  levels: z.coerce.number().int().min(1).max(10),
  minAmount: z.union([z.string(), z.number()]).optional().nullable(),
  maxAmount: z.union([z.string(), z.number()]).optional().nullable(),
  requireIndependentApprover: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const vendorSchema = z.object({
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().max(160).optional().nullable(),
  email: z.string().trim().email().max(320).optional().nullable(),
  phone: z.string().trim().max(32).optional().nullable(),
  website: z.string().trim().max(300).optional().nullable(),
  addressLine1: z.string().trim().max(200).optional().nullable(),
  addressLine2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
  state: z.string().trim().max(120).optional().nullable(),
  postalCode: z.string().trim().max(20).optional().nullable(),
  country: z.string().trim().length(2).optional().nullable(),
  taxId: z.string().trim().max(40).optional().nullable(),
  category: z.string().trim().max(80).optional().nullable(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
  notes: z.string().max(5000).optional().nullable(),
  isActive: z.boolean().optional(),
});

const vendorUpdateSchema = vendorSchema.partial();

const billCreateSchema = z.object({
  vendorId: z.string().uuid(),
  vendorReference: z.string().trim().max(120).optional().nullable(),
  projectId: z.string().uuid().optional().nullable(),
  categoryId: z.string().uuid().optional().nullable(),
  currency: z.string().trim().length(3).optional(),
  issueDate: z.string().trim().optional(),
  dueDate: z.string().trim().optional(),
  subtotal: z.union([z.string(), z.number()]),
  taxTotal: z.union([z.string(), z.number()]).optional(),
  description: z.string().max(5000).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

const billPaymentSchema = z.object({
  amount: z.union([z.string(), z.number()]),
  paymentDate: z.string().trim().optional(),
  method: paymentMethodEnum,
  referenceNumber: z.string().trim().max(160).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

const billListSchema = z.object({
  vendorId: z.string().uuid().optional(),
  status: z.enum(['draft', 'pending_approval', 'approved', 'partially_paid', 'paid', 'overdue', 'cancelled', 'void']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

@RequireFeature(FEATURES.financeExpenses)
@Controller('finance')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get('expense-categories')
  @RequirePermissions('finance.expenses.read')
  listCategories(@CurrentAuth() auth: AuthContext) {
    return this.expenses.listCategories(auth);
  }

  @Post('expense-categories')
  @RequirePermissions('finance.expenses.create')
  createCategory(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(categorySchema)) body: z.infer<typeof categorySchema>,
  ) {
    return this.expenses.createCategory(auth, meta, body);
  }

  @Patch('expense-categories/:id')
  @RequirePermissions('finance.expenses.update')
  updateCategory(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(categoryUpdateSchema)) body: z.infer<typeof categoryUpdateSchema>,
  ) {
    return this.expenses.updateCategory(auth, meta, id, body);
  }

  @Get('expenses')
  @RequirePermissions('finance.expenses.read')
  listExpenses(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(expenseListSchema)) query: z.infer<typeof expenseListSchema>,
  ) {
    return this.expenses.listExpenses(auth, query);
  }

  @Post('expenses')
  @RequirePermissions('finance.expenses.create')
  createExpense(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(expenseCreateSchema)) body: z.infer<typeof expenseCreateSchema>,
  ) {
    return this.expenses.createExpense(auth, meta, body);
  }

  @Get('expenses/:id')
  @RequirePermissions('finance.expenses.read')
  getExpense(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.expenses.getExpense(auth, id);
  }

  @Patch('expenses/:id')
  @RequirePermissions('finance.expenses.update')
  updateExpense(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(expenseUpdateSchema)) body: z.infer<typeof expenseUpdateSchema>,
  ) {
    return this.expenses.updateExpense(auth, meta, id, body);
  }

  @Delete('expenses/:id')
  @RequirePermissions('finance.expenses.delete')
  deleteExpense(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.expenses.deleteExpense(auth, meta, id);
  }

  @Post('expenses/:id/actions')
  @RequirePermissions('finance.expenses.update')
  actOnExpense(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(expenseActionSchema)) body: z.infer<typeof expenseActionSchema>,
  ) {
    return this.expenses.actOnExpense(auth, meta, id, body.action, body.comment);
  }

  @Get('reimbursements')
  @RequirePermissions('finance.reimbursements.read')
  listReimbursements(@CurrentAuth() auth: AuthContext, @Query('status') status?: string) {
    return this.expenses.listReimbursements(auth, status);
  }

  @Post('reimbursements')
  @RequirePermissions('finance.reimbursements.create')
  createReimbursement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(reimbursementCreateSchema)) body: z.infer<typeof reimbursementCreateSchema>,
  ) {
    return this.expenses.createReimbursement(auth, meta, body);
  }

  @Post('reimbursements/:id/actions')
  @RequirePermissions('finance.reimbursements.approve')
  decideReimbursement(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reimbursementActionSchema)) body: z.infer<typeof reimbursementActionSchema>,
  ) {
    return this.expenses.decideReimbursement(auth, meta, id, body.action, body);
  }

  @RequireFeature(FEATURES.financeApprovalPolicies)
  @Get('approval-policies')
  @RequirePermissions('finance.settings.read')
  listPolicies(@CurrentAuth() auth: AuthContext) {
    return this.expenses.listApprovalPolicies(auth);
  }

  @RequireFeature(FEATURES.financeApprovalPolicies)
  @Post('approval-policies')
  @RequirePermissions('finance.settings.manage')
  savePolicy(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(approvalPolicySchema)) body: z.infer<typeof approvalPolicySchema>,
  ) {
    return this.expenses.saveApprovalPolicy(auth, meta, body);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Get('vendors')
  @RequirePermissions('finance.vendors.read')
  listVendors(@CurrentAuth() auth: AuthContext, @Query('search') search?: string) {
    return this.expenses.listVendors(auth, search);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendors')
  @RequirePermissions('finance.vendors.create')
  createVendor(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(vendorSchema)) body: z.infer<typeof vendorSchema>,
  ) {
    return this.expenses.createVendor(auth, meta, body);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Patch('vendors/:id')
  @RequirePermissions('finance.vendors.update')
  updateVendor(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(vendorUpdateSchema)) body: z.infer<typeof vendorUpdateSchema>,
  ) {
    return this.expenses.updateVendor(auth, meta, id, body);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Get('vendor-bills')
  @RequirePermissions('finance.vendor_bills.read')
  listVendorBills(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(billListSchema)) query: z.infer<typeof billListSchema>,
  ) {
    return this.expenses.listVendorBills(auth, query);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendor-bills')
  @RequirePermissions('finance.vendor_bills.create')
  createVendorBill(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Body(new ZodValidationPipe(billCreateSchema)) body: z.infer<typeof billCreateSchema>,
  ) {
    return this.expenses.createVendorBill(auth, meta, body);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendor-bills/:id/submit')
  @RequirePermissions('finance.vendor_bills.update')
  submitVendorBill(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.expenses.submitVendorBill(auth, meta, id);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendor-bills/:id/approve')
  @RequirePermissions('finance.vendor_bills.approve')
  approveVendorBill(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.expenses.approveVendorBill(auth, meta, id);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendor-bills/:id/payments')
  @RequirePermissions('finance.vendor_bills.update')
  recordVendorBillPayment(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(billPaymentSchema)) body: z.infer<typeof billPaymentSchema>,
  ) {
    return this.expenses.recordVendorBillPayment(auth, meta, id, body);
  }

  @RequireFeature(FEATURES.financeVendorsPo)
  @Post('vendor-bills/:id/cancel')
  @RequirePermissions('finance.vendor_bills.update')
  cancelVendorBill(
    @CurrentAuth() auth: AuthContext,
    @CurrentMeta() meta: RequestMeta | undefined,
    @Param('id') id: string,
  ) {
    return this.expenses.cancelVendorBill(auth, meta, id);
  }
}
