import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { FinanceModule } from '../finance/finance.module';
import { ProjectsModule } from '../projects/projects.module';
import { SalesModule } from '../sales/sales.controller';
import { MailboxModule } from '../mail/mail.module';
import { BradController } from './brad.controller';
import { BradService } from './brad.service';

@Module({
  imports: [CrmModule, FinanceModule, ProjectsModule, SalesModule, MailboxModule],
  controllers: [BradController],
  providers: [BradService],
})
export class BradModule {}
