import { Module } from '@nestjs/common';
import { BillingService } from './billing.service';
import { ExpensesService } from './expenses.service';
import { FinanceReportsService } from './reports.service';
import { GatewaysService } from './gateways.service';
import { FinanceController } from './finance.controller';
import { ExpensesController } from './expenses.controller';

@Module({
  controllers: [FinanceController, ExpensesController],
  providers: [BillingService, ExpensesService, FinanceReportsService, GatewaysService],
  exports: [BillingService, ExpensesService, FinanceReportsService, GatewaysService],
})
export class FinanceModule {}
