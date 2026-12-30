import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@scaleos/database';
import { DB_CLIENT } from '../database/database.service';
import type { AuthContext } from '../auth/auth.types';
import { withFinanceTenant } from '../finance/finance-shared';
import { formatCents, startOfUtcDay, toCents } from '../finance/finance-logic';
import { FinanceReportsService } from '../finance/reports.service';
import {
  collectionRate,
  compareSeries,
  conversionRate,
  growthPercent,
  movingAverageForecast,
  previousPeriod,
  resolvePeriod,
  type PeriodInput,
} from './analytics-logic';

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DatabaseClient,
    private readonly financeReports: FinanceReportsService,
  ) {}

  async financeOverview(auth: AuthContext, periodInput: PeriodInput = {}) {
    const now = new Date();
    const period = resolvePeriod(periodInput, now);
    const previous = previousPeriod(period);
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const todayDate = startOfUtcDay(now).toISOString().slice(0, 10);
      const [invoicedAgg, previousAgg, collectedAgg, expensesAgg, [openAgg], refundAgg] = await Promise.all([
        tx.financeInvoice.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: period.from, lte: period.to },
          },
          _sum: { total: true },
        }),
        tx.financeInvoice.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['issued', 'partially_paid', 'overdue', 'paid'] },
            issueDate: { gte: previous.from, lte: previous.to },
          },
          _sum: { total: true },
        }),
        tx.financePayment.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['recorded', 'pending_verification', 'partially_refunded'] },
            paymentDate: { gte: period.from, lte: period.to },
          },
          _sum: { amount: true },
        }),
        tx.financeExpense.aggregate({
          where: {
            organizationId: orgId,
            status: { in: ['approved', 'reimbursed'] },
            expenseDate: { gte: period.from, lte: period.to },
          },
          _sum: { amount: true },
        }),
        tx.$queryRaw<{ outstanding: { toString(): string } | null; overdue: { toString(): string } | null }[]>`
          SELECT COALESCE(SUM("total" - "amount_paid" - "amount_credited"), 0) AS outstanding,
                 COALESCE(SUM("total" - "amount_paid" - "amount_credited") FILTER (WHERE "due_date" < ${todayDate}::date), 0) AS overdue
          FROM "finance_invoices"
          WHERE "organization_id" = ${orgId}::uuid
            AND "status" IN ('issued', 'partially_paid', 'overdue')`,
        tx.financeRefund.aggregate({
          where: {
            organizationId: orgId,
            status: 'processed',
            payment: { status: 'partially_refunded', paymentDate: { gte: period.from, lte: period.to } },
          },
          _sum: { amount: true },
        }),
      ]);
      const sumCents = (value: { toString(): string } | null | undefined) =>
        value === null || value === undefined ? 0n : toCents(value);
      const invoiced = formatCents(sumCents(invoicedAgg._sum.total));
      const previousInvoiced = formatCents(sumCents(previousAgg._sum.total));
      const collected = formatCents(sumCents(collectedAgg._sum.amount) - sumCents(refundAgg._sum.amount));
      const expensesTotal = formatCents(sumCents(expensesAgg._sum.amount));
      const outstanding = sumCents(openAgg?.outstanding);
      const overdue = sumCents(openAgg?.overdue);
      return {
        label: period.label,
        from: period.from.toISOString().slice(0, 10),
        to: period.to.toISOString().slice(0, 10),
        invoiced,
        previousInvoiced,
        collected,
        outstanding: formatCents(outstanding),
        overdue: formatCents(overdue),
        expenses: expensesTotal,
        netProfit: formatCents(toCents(invoiced) - toCents(expensesTotal)),
        collectionRate: collectionRate(invoiced, collected),
        growthPercent: growthPercent(invoiced, previousInvoiced),
      };
    });
  }

  async outstandingInvoices(auth: AuthContext) {
    const report = await this.financeReports.agingReport(auth);
    let total = 0n;
    let overdue = 0n;
    let invoiceCount = 0;
    for (const bucket of report.buckets) {
      total += toCents(bucket.total);
      invoiceCount += bucket.invoices.length;
      if (bucket.bucket !== 'current') overdue += toCents(bucket.total);
    }
    return {
      asOf: report.asOf,
      total: formatCents(total),
      overdue: formatCents(overdue),
      invoiceCount,
      buckets: report.buckets.map((bucket) => ({
        bucket: bucket.bucket,
        label: bucket.label,
        total: bucket.total,
        count: bucket.invoices.length,
      })),
    };
  }

  async expenseSummary(auth: AuthContext, periodInput: PeriodInput = {}) {
    const period = resolvePeriod(periodInput);
    const summary = await this.financeReports.expenseSummary(
      auth,
      period.from.toISOString().slice(0, 10),
      period.to.toISOString().slice(0, 10),
    );
    const largest = summary.categories[0];
    return {
      label: period.label,
      from: summary.from,
      to: summary.to,
      total: summary.total,
      categoryCount: summary.categories.length,
      largestCategory: largest?.categoryName ?? 'None',
      largestAmount: largest?.amount ?? '0.00',
      categories: summary.categories,
    };
  }

  async revenueForecast(auth: AuthContext, now = new Date()) {
    const year = now.getUTCFullYear();
    const monthly = await this.financeReports.monthlyRevenue(auth, year);
    const currentMonthKey = `${year}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const upToCurrent = monthly.months.filter((month) => month.month <= currentMonthKey).map((month) => month.invoiced);
    const forecast = movingAverageForecast(upToCurrent.length > 0 ? upToCurrent : monthly.months.map((m) => m.invoiced));
    const thisMonth = monthly.months.find((month) => month.month === currentMonthKey);
    const previousMonth = monthly.months.find(
      (month) => month.month === `${year}-${String(now.getUTCMonth()).padStart(2, '0')}`,
    );
    const comparison = compareSeries(thisMonth?.invoiced ?? '0.00', previousMonth?.invoiced ?? '0.00');
    return {
      year,
      months: monthly.months,
      forecast,
      trend: comparison.direction,
      changePercent: comparison.changePercent,
    };
  }

  async salesPipeline(auth: AuthContext, periodInput: PeriodInput = {}) {
    const period = resolvePeriod(periodInput);
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const [total, newLeads, qualified, converted] = await Promise.all([
        tx.lead.count({ where: { organizationId: orgId } }),
        tx.lead.count({ where: { organizationId: orgId, createdAt: { gte: period.from, lte: period.to } } }),
        tx.lead.count({ where: { organizationId: orgId, qualifiedAt: { gte: period.from, lte: period.to } } }),
        tx.lead.count({ where: { organizationId: orgId, convertedAt: { gte: period.from, lte: period.to } } }),
      ]);
      return {
        label: period.label,
        from: period.from.toISOString().slice(0, 10),
        to: period.to.toISOString().slice(0, 10),
        total,
        newLeads,
        qualified,
        converted,
        qualifyRate: conversionRate(qualified, Math.max(newLeads, 1)),
        convertRate: conversionRate(converted, Math.max(qualified, 1)),
      };
    });
  }

  async clientSummary(auth: AuthContext, periodInput: PeriodInput = {}) {
    const period = resolvePeriod(periodInput);
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const base = { organizationId: orgId, deletedAt: null };
      const [total, active, onboarding, churned, newClients, byStatus] = await Promise.all([
        tx.client.count({ where: base }),
        tx.client.count({ where: { ...base, status: 'active' } }),
        tx.client.count({ where: { ...base, status: 'onboarding' } }),
        tx.client.count({ where: { ...base, status: { in: ['inactive', 'archived'] } } }),
        tx.client.count({ where: { ...base, createdAt: { gte: period.from, lte: period.to } } }),
        tx.client.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      ]);
      return {
        label: period.label,
        total,
        active,
        onboarding,
        churned,
        newClients,
        byStatus: byStatus.map((row) => ({ status: row.status, count: row._count._all })),
      };
    });
  }

  async projectStatus(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const rows = await tx.project.groupBy({
        by: ['status'],
        where: { organizationId: orgId },
        _count: { _all: true },
      });
      const counts = new Map(rows.map((row) => [row.status as string, row._count._all]));
      const total = rows.reduce((sum, row) => sum + row._count._all, 0);
      return {
        total,
        active: counts.get('active') ?? 0,
        atRisk: counts.get('at_risk') ?? 0,
        completed: counts.get('completed') ?? 0,
        onHold: counts.get('on_hold') ?? 0,
        planning: counts.get('planning') ?? 0,
        byStatus: [...counts.entries()].map(([status, count]) => ({ status, count })),
      };
    });
  }

  async teamSummary(auth: AuthContext) {
    return withFinanceTenant(this.db, auth, async (tx, orgId) => {
      const rows = await tx.employee.groupBy({
        by: ['status'],
        where: { organizationId: orgId },
        _count: { _all: true },
      });
      const counts = new Map(rows.map((row) => [row.status as string, row._count._all]));
      const total = rows.reduce((sum, row) => sum + row._count._all, 0);
      return {
        total,
        active: counts.get('active') ?? 0,
        onboarding: counts.get('onboarding') ?? 0,
        onLeave: (counts.get('notice_period') ?? 0) + (counts.get('on_hold') ?? 0),
        offboarded: counts.get('offboarded') ?? 0,
        byStatus: [...counts.entries()].map(([status, count]) => ({ status, count })),
      };
    });
  }
}
