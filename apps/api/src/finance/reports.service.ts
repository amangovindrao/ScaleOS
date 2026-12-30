import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@scaleos/database';
import type { DatabaseClient } from '@scaleos/database';
import { ConflictError, NotFoundError, ValidationError } from '@scaleos/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../auth/auth.types';
import { DB_CLIENT } from '../database/database.service';
import {
  agingBucketKey,
  formatCents,
  nextRecurringDate,
  parseAgingBuckets,
  percentageOf,
  startOfUtcDay,
  toCents,
  type RecurringFrequency,
} from './finance-logic';
import {
  auditFinance,
  ensureFinanceSettings,
  parseDateOnly,
  withFinanceTenant,
} from './finance-shared';
import { BillingService, type InvoiceLineRequest } from './billing.service';

interface RecurringTemplate {
  lines: InvoiceLineRequest[];
  notes?: string | null;
  terms?: string | null;
  paymentTermsDays?: number;
  discountPercent?: number;
}

@Injectable()
export class FinanceReportsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
  ) {}

  async listRecurringInvoices(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeRecurringInvoice.findMany({
        where: { organizationId: orgId },
        orderBy: { nextBillingDate: 'asc' },
      }),
    );
  }

  async createRecurringInvoice(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    input: {
      name: string;
      clientId: string;
      projectId?: string | null;
      frequency: RecurringFrequency;
      customIntervalDays?: number | null;
      startDate: string;
      endDate?: string | null;
      currency?: string;
      template: RecurringTemplate;
      autoIssue?: boolean;
      reminderDaysBefore?: number;
    },
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const startDate = parseDateOnly(input.startDate, 'startDate');
      const endDate = input.endDate ? parseDateOnly(input.endDate, 'endDate') : null;
      if (endDate && endDate.getTime() < startDate.getTime()) {
        throw new ValidationError('End date cannot be before the start date');
      }
      nextRecurringDate(startDate, input.frequency, input.customIntervalDays);
      const created = await tx.financeRecurringInvoice.create({
        data: {
          organizationId: orgId,
          name: input.name,
          clientId: input.clientId,
          projectId: input.projectId ?? null,
          frequency: input.frequency,
          customIntervalDays: input.customIntervalDays ?? null,
          startDate,
          endDate,
          nextBillingDate: startDate,
          currency: (input.currency ?? settings.baseCurrency).toUpperCase(),
          template: input.template as unknown as Prisma.InputJsonValue,
          autoIssue: input.autoIssue ?? false,
          reminderDaysBefore: input.reminderDaysBefore ?? 3,
          createdBy: auth.user.id,
        },
      });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.recurring_invoice.create',
        resourceType: 'finance_recurring_invoice',
        resourceId: created.id,
        afterState: created,
      });
      return created;
    });
  }

  async updateRecurringStatus(
    auth: AuthContext,
    meta: RequestMeta | undefined,
    id: string,
    status: 'active' | 'paused' | 'cancelled' | 'completed',
  ) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const existing = await tx.financeRecurringInvoice.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Recurring invoice not found');
      if (existing.status === 'cancelled' || existing.status === 'completed') {
        throw new ConflictError('Completed or cancelled recurring schedules cannot be changed');
      }
      const updated = await tx.financeRecurringInvoice.update({ where: { id }, data: { status } });
      await auditFinance(this.audit, tx, auth, meta, {
        action: 'finance.recurring_invoice.status',
        resourceType: 'finance_recurring_invoice',
        resourceId: id,
        beforeState: existing,
        afterState: updated,
      });
      return updated;
    });
  }

  /** Generates invoices for every active recurring schedule due on or before `asOf`. */
  async generateDueRecurring(auth: AuthContext, meta: RequestMeta | undefined, asOfInput?: string) {
    const asOf = asOfInput ? parseDateOnly(asOfInput, 'asOf') : startOfUtcDay(new Date());
    const schedules = await withFinanceTenant(this.db, auth, (tx, orgId) =>
      tx.financeRecurringInvoice.findMany({
        where: { organizationId: orgId, status: 'active', nextBillingDate: { lte: asOf } },
        orderBy: { nextBillingDate: 'asc' },
      }),
    );
    const generated: { scheduleId: string; invoiceId: string; invoiceNumber: string }[] = [];
    for (const schedule of schedules) {
      const template = schedule.template as unknown as RecurringTemplate;
      if (!template || !Array.isArray(template.lines) || template.lines.length === 0) {
        throw new ValidationError(`Recurring schedule ${schedule.name} has an empty template`);
      }
      const issueDate = schedule.nextBillingDate;
      const invoice = await this.billing.createInvoice(auth, meta, {
        clientId: schedule.clientId,
        projectId: schedule.projectId,
        currency: schedule.currency,
        issueDate: issueDate.toISOString().slice(0, 10),
        paymentTermsDays: template.paymentTermsDays ?? 15,
        notes: template.notes ?? null,
        terms: template.terms ?? null,
        lines: template.lines,
      });
      let finalInvoice = invoice;
      if (schedule.autoIssue) {
        finalInvoice = (await this.billing.issueInvoice(auth, meta, invoice.id)) as typeof invoice;
      }
      const nextDate = nextRecurringDate(issueDate, schedule.frequency, schedule.customIntervalDays);
      const ended = schedule.endDate !== null && nextDate.getTime() > schedule.endDate.getTime();
      await withFinanceTenant(this.db, auth, async (tx, orgId) => {
        await tx.financeRecurringInvoice.update({
          where: { id: schedule.id },
          data: {
            nextBillingDate: nextDate,
            lastGeneratedAt: new Date(),
            lastInvoiceId: finalInvoice.id,
            generatedCount: { increment: 1 },
            status: ended ? 'completed' : undefined,
          },
        });
        await tx.financeInvoice.updateMany({
          where: { id: finalInvoice.id, organizationId: orgId },
          data: { recurringInvoiceId: schedule.id },
        });
      });
      generated.push({ scheduleId: schedule.id, invoiceId: finalInvoice.id, invoiceNumber: finalInvoice.invoiceNumber });
    }
    return { asOf: asOf.toISOString().slice(0, 10), generated };
  }

  async dashboard(auth: AuthContext, asOfInput?: string) {
    const asOf = asOfInput ? parseDateOnly(asOfInput, 'asOf') : new Date();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const buckets = parseAgingBuckets(settings.agingPeriods);
      const monthStart = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1));
      const yearStart = new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1));

      const today = startOfUtcDay(asOf).getTime();
      const nextYearStart = new Date(Date.UTC(asOf.getUTCFullYear() + 1, 0, 1));
      const [
        openInvoices,
        invoicedYearAgg,
        invoicedMonthAgg,
        collectedYearAgg,
        collectedMonthAgg,
        refundedYearAgg,
        expensesYearAgg,
        expensesMonthAgg,
        payablesAgg,
        refundedMonthAgg,
      ] = await Promise.all([
        tx.financeInvoice.findMany({
          where: { organizationId: orgId, status: { in: ['issued', 'partially_paid', 'overdue'] } },
          select: { balanceDue: true, dueDate: true },
        }),
        tx.financeInvoice.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: yearStart },
          },
          _sum: { total: true },
        }),
        tx.financeInvoice.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: monthStart },
          },
          _sum: { total: true },
        }),
        tx.financePayment.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['recorded', 'pending_verification', 'partially_refunded', 'refunded'] },
            paymentDate: { gte: yearStart },
          },
          _sum: { amount: true },
        }),
        tx.financePayment.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['recorded', 'pending_verification', 'partially_refunded', 'refunded'] },
            paymentDate: { gte: monthStart },
          },
          _sum: { amount: true },
        }),
        tx.financeRefund.aggregate({
          where: {
            organizationId: orgId,
            status: 'processed',
            processedAt: { gte: yearStart, lt: nextYearStart },
          },
          _sum: { amount: true },
        }),
        tx.financeExpense.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['approved', 'reimbursed'] },
            expenseDate: { gte: yearStart },
          },
          _sum: { amount: true },
        }),
        tx.financeExpense.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['approved', 'reimbursed'] },
            expenseDate: { gte: monthStart },
          },
          _sum: { amount: true },
        }),
        tx.financeVendorBill.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['approved', 'partially_paid', 'overdue', 'paid'] },
          },
          _sum: { balanceDue: true },
        }),
        tx.financeRefund.aggregate({
          where: { organizationId: orgId, status: 'processed', processedAt: { gte: monthStart } },
          _sum: { amount: true },
        }),
      ]);

      const sumCents = (value: { toString(): string } | null | undefined) =>
        value === null || value === undefined ? 0n : toCents(value);
      const aging: Record<string, string> = {};
      for (const bucket of buckets) aging[bucket.key] = '0.00';
      let outstandingTotal = 0n;
      let overdueTotal = 0n;
      for (const invoice of openInvoices) {
        const balance = toCents(invoice.balanceDue);
        outstandingTotal += balance;
        const key = agingBucketKey(invoice.dueDate, asOf, buckets);
        aging[key] = formatCents(toCents(aging[key] ?? '0') + balance);
        if (invoice.dueDate.getTime() < today) overdueTotal += balance;
      }
      const invoicedYear = sumCents(invoicedYearAgg._sum.total);
      const invoicedMonth = sumCents(invoicedMonthAgg._sum.total);
      const collectedYear = sumCents(collectedYearAgg._sum.amount);
      // Collections are gross; refunds are subtracted once, here and in netYear.
      const collectedMonth = sumCents(collectedMonthAgg._sum.amount) - sumCents(refundedMonthAgg._sum.amount);
      const refundedYear = sumCents(refundedYearAgg._sum.amount);
      const expensesYear = sumCents(expensesYearAgg._sum.amount);
      const expensesMonth = sumCents(expensesMonthAgg._sum.amount);
      const payablesOutstanding = sumCents(payablesAgg._sum.balanceDue);

      return {
        asOf: asOf.toISOString().slice(0, 10),
        currency: settings.baseCurrency,
        invoiced: { month: formatCents(invoicedMonth), year: formatCents(invoicedYear) },
        collected: {
          month: formatCents(collectedMonth),
          year: formatCents(collectedYear),
          netYear: formatCents(collectedYear - refundedYear),
        },
        outstanding: {
          total: formatCents(outstandingTotal),
          overdue: formatCents(overdueTotal),
          aging,
        },
        expenses: { month: formatCents(expensesMonth), year: formatCents(expensesYear) },
        payables: { outstanding: formatCents(payablesOutstanding) },
        netProfitYear: formatCents(invoicedYear - expensesYear),
      };
    });
  }

  async agingReport(auth: AuthContext, asOfInput?: string) {
    const asOf = asOfInput ? parseDateOnly(asOfInput, 'asOf') : new Date();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const settings = await ensureFinanceSettings(tx, orgId);
      const buckets = parseAgingBuckets(settings.agingPeriods);
      const invoices = await tx.financeInvoice.findMany({
        where: { organizationId: orgId, status: { in: ['issued', 'partially_paid', 'overdue'] } },
        orderBy: { dueDate: 'asc' },
        select: {
          id: true,
          invoiceNumber: true,
          clientId: true,
          dueDate: true,
          total: true,
          amountPaid: true,
          amountCredited: true,
          balanceDue: true,
          currency: true,
          status: true,
        },
      });
      const grouped = new Map<string, { bucket: string; label: string; total: string; invoices: typeof invoices }>();
      for (const bucket of buckets) {
        grouped.set(bucket.key, { bucket: bucket.key, label: bucket.label, total: '0.00', invoices: [] });
      }
      for (const invoice of invoices) {
        const key = agingBucketKey(invoice.dueDate, asOf, buckets);
        const entry = grouped.get(key);
        if (!entry) continue;
        entry.total = formatCents(toCents(entry.total) + toCents(invoice.balanceDue));
        entry.invoices.push(invoice);
      }
      return { asOf: asOf.toISOString().slice(0, 10), buckets: [...grouped.values()] };
    });
  }

  async monthlyRevenue(auth: AuthContext, yearInput?: number) {
    const year = yearInput ?? new Date().getUTCFullYear();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const start = new Date(Date.UTC(year, 0, 1));
      const end = new Date(Date.UTC(year + 1, 0, 1));
      const startDate = start.toISOString().slice(0, 10);
      const endDate = end.toISOString().slice(0, 10);
      type Numeric = { toString(): string } | null;
      const [invoiceRows, paymentRows, expenseRows] = await Promise.all([
        tx.$queryRaw<{ month: number; invoiced: Numeric; tax: Numeric }[]>`
          SELECT EXTRACT(MONTH FROM "issue_date")::int AS month,
                 SUM("total") AS invoiced,
                 SUM("tax_total") AS tax
          FROM "finance_invoices"
          WHERE "organization_id" = ${orgId}::uuid
            AND "status" IN ('issued', 'partially_paid', 'overdue', 'paid')
            AND "issue_date" >= ${startDate}::date
            AND "issue_date" < ${endDate}::date
          GROUP BY 1`,
        tx.$queryRaw<{ month: number; amount: Numeric }[]>`
          SELECT EXTRACT(MONTH FROM "payment_date")::int AS month,
                 SUM("amount" - COALESCE((SELECT SUM(r."amount") FROM "finance_refunds" r
                   WHERE r."payment_id" = "finance_payments"."id" AND r."status" = 'processed'), 0)) AS amount
          FROM "finance_payments"
          WHERE "organization_id" = ${orgId}::uuid
            AND "status" IN ('recorded', 'pending_verification', 'partially_refunded')
            AND "payment_date" >= ${startDate}::date
            AND "payment_date" < ${endDate}::date
          GROUP BY 1`,
        tx.$queryRaw<{ month: number; amount: Numeric }[]>`
          SELECT EXTRACT(MONTH FROM "expense_date")::int AS month, SUM("amount") AS amount
          FROM "finance_expenses"
          WHERE "organization_id" = ${orgId}::uuid
            AND "status" IN ('approved', 'reimbursed')
            AND "expense_date" >= ${startDate}::date
            AND "expense_date" < ${endDate}::date
          GROUP BY 1`,
      ]);
      const months = Array.from({ length: 12 }, (_unused, index) => ({
        month: `${year}-${String(index + 1).padStart(2, '0')}`,
        invoiced: 0n,
        taxCollected: 0n,
        collected: 0n,
        expenses: 0n,
      }));
      for (const row of invoiceRows) {
        const month = months[row.month - 1];
        if (month) {
          month.invoiced += toCents(row.invoiced ?? 0);
          month.taxCollected += toCents(row.tax ?? 0);
        }
      }
      for (const row of paymentRows) {
        const month = months[row.month - 1];
        if (month) month.collected += toCents(row.amount ?? 0);
      }
      for (const row of expenseRows) {
        const month = months[row.month - 1];
        if (month) month.expenses += toCents(row.amount ?? 0);
      }
      return {
        year,
        months: months.map((month) => ({
          month: month.month,
          invoiced: formatCents(month.invoiced),
          taxCollected: formatCents(month.taxCollected),
          collected: formatCents(month.collected),
          expenses: formatCents(month.expenses),
          profit: formatCents(month.invoiced - month.expenses),
        })),
      };
    });
  }

  async clientStatement(auth: AuthContext, clientId: string) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const [invoices, payments, creditNotes] = await Promise.all([
        tx.financeInvoice.findMany({
          where: { organizationId: orgId, clientId, status: { notIn: ['draft', 'cancelled', 'void'] } },
          orderBy: { issueDate: 'asc' },
        }),
        tx.financePayment.findMany({
          where: { organizationId: orgId, clientId, status: { in: ['recorded', 'pending_verification', 'partially_refunded'] } },
          include: { refunds: { where: { status: 'processed' }, select: { amount: true } } },
          orderBy: { paymentDate: 'asc' },
        }),
        tx.financeCreditNote.findMany({
          where: { organizationId: orgId, clientId, status: { in: ['issued', 'applied'] } },
          orderBy: { issueDate: 'asc' },
        }),
      ]);
      const tds = await tx.paymentTds.findMany({
        where: { organizationId: orgId, paymentId: { in: payments.map((p) => p.id) } },
      });
      const receipts = new Map(payments.map((p) => [p.id, p.receiptNumber]));
      type Entry = { date: Date; type: 'invoice' | 'payment' | 'tds' | 'credit_note'; reference: string; debit: string; credit: string };
      const entries: Entry[] = [
        ...invoices.map((invoice) => ({
          date: invoice.issueDate,
          type: 'invoice' as const,
          reference: invoice.invoiceNumber,
          debit: formatCents(toCents(invoice.total)),
          credit: '0.00',
        })),
        ...payments.map((payment) => ({
          date: payment.paymentDate,
          type: 'payment' as const,
          reference: payment.receiptNumber,
          debit: '0.00',
          credit: formatCents(payment.refunds.reduce((net, r) => net - toCents(r.amount), toCents(payment.amount))),
        })),
        ...tds.map((row) => ({
          date: row.deductedOn,
          type: 'tds' as const,
          reference: `TDS ${row.sectionCode} (${receipts.get(row.paymentId) ?? ''})`,
          debit: '0.00',
          credit: formatCents(toCents(row.amount)),
        })),
        ...creditNotes.map((note) => ({
          date: note.issueDate,
          type: 'credit_note' as const,
          reference: note.creditNoteNumber,
          debit: '0.00',
          credit: formatCents(toCents(note.total)),
        })),
      ].sort((a, b) => a.date.getTime() - b.date.getTime());
      let balance = 0n;
      const ledger = entries.map((entry) => {
        balance += toCents(entry.debit) - toCents(entry.credit);
        return { ...entry, date: entry.date.toISOString().slice(0, 10), runningBalance: formatCents(balance) };
      });
      return {
        clientId,
        closingBalance: formatCents(balance),
        ledger,
      };
    });
  }

  async projectProfitability(auth: AuthContext, fromInput?: string, toInput?: string) {
    const from = fromInput ? parseDateOnly(fromInput, 'from') : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const to = toInput ? parseDateOnly(toInput, 'to') : new Date();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const [invoiceGroups, expenseGroups] = await Promise.all([
        tx.financeInvoice.groupBy({
          by: ['projectId'],
          where: {
            organizationId: orgId,
            projectId: { not: null },
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: from, lte: to },
          },
          _sum: { total: true, taxTotal: true, amountCredited: true },
        }),
        tx.financeExpense.groupBy({
          by: ['projectId'],
          where: {
            organizationId: orgId,
            projectId: { not: null },
            status: { in: ['approved', 'reimbursed'] },
            expenseDate: { gte: from, lte: to },
          },
          _sum: { amount: true },
        }),
      ]);
      const ledger = new Map<string, { revenue: bigint; tax: bigint; credited: bigint; expenses: bigint }>();
      const entryFor = (projectId: string) => {
        let entry = ledger.get(projectId);
        if (!entry) {
          entry = { revenue: 0n, tax: 0n, credited: 0n, expenses: 0n };
          ledger.set(projectId, entry);
        }
        return entry;
      };
      for (const group of invoiceGroups) {
        if (!group.projectId) continue;
        const total = toCents(group._sum.total ?? 0);
        const tax = toCents(group._sum.taxTotal ?? 0);
        const entry = entryFor(group.projectId);
        entry.revenue += total - tax;
        entry.tax += tax;
        entry.credited += toCents(group._sum.amountCredited ?? 0);
      }
      for (const group of expenseGroups) {
        if (!group.projectId) continue;
        entryFor(group.projectId).expenses += toCents(group._sum.amount ?? 0);
      }
      return {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        projects: [...ledger.entries()].map(([projectId, entry]) => {
          const netRevenue = entry.revenue - entry.credited;
          const profit = netRevenue - entry.expenses;
          return {
            projectId,
            revenue: formatCents(netRevenue),
            taxCollected: formatCents(entry.tax),
            expenses: formatCents(entry.expenses),
            profit: formatCents(profit),
            marginPercent: percentageOf(formatCents(profit), formatCents(netRevenue)),
          };
        }),
      };
    });
  }

  async expenseSummary(auth: AuthContext, fromInput?: string, toInput?: string) {
    const from = fromInput ? parseDateOnly(fromInput, 'from') : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const to = toInput ? parseDateOnly(toInput, 'to') : new Date();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const rows = await tx.financeExpense.groupBy({
        by: ['categoryId'],
        where: {
          organizationId: orgId,
          status: { in: ['submitted', 'approved', 'reimbursed'] },
          expenseDate: { gte: from, lte: to },
        },
        _sum: { amount: true },
        _count: { _all: true },
      });
      const categories = await tx.financeExpenseCategory.findMany({
        where: { organizationId: orgId, id: { in: rows.map((row) => row.categoryId) } },
      });
      const byId = new Map(categories.map((category) => [category.id, category]));
      const total = rows.reduce((sum, row) => sum + toCents(row._sum.amount ?? 0), 0n);
      return {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        total: formatCents(total),
        categories: rows
          .map((row) => ({
            categoryId: row.categoryId,
            categoryName: byId.get(row.categoryId)?.name ?? 'Uncategorised',
            count: row._count._all,
            amount: formatCents(toCents(row._sum.amount ?? 0)),
          }))
          .sort((a, b) => {
            const diff = toCents(b.amount) - toCents(a.amount);
            return diff === 0n ? 0 : diff > 0n ? 1 : -1;
          }),
      };
    });
  }

  async taxSummary(auth: AuthContext, fromInput?: string, toInput?: string) {
    const from = fromInput ? parseDateOnly(fromInput, 'from') : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const to = toInput ? parseDateOnly(toInput, 'to') : new Date();
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const [invoices, bills] = await Promise.all([
        tx.financeInvoice.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: from, lte: to },
          },
          _sum: { taxTotal: true },
        }),
        tx.financeVendorBill.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['approved', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: from, lte: to },
          },
          _sum: { taxTotal: true },
        }),
      ]);
      const outputTax = toCents(invoices._sum.taxTotal ?? 0);
      const inputTax = toCents(bills._sum.taxTotal ?? 0);
      return {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        outputTax: formatCents(outputTax),
        inputTax: formatCents(inputTax),
        netTaxPayable: formatCents(outputTax - inputTax),
      };
    });
  }
}
