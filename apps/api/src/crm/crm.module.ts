import { Module } from '@nestjs/common';
import { CustomFieldsService } from './custom-fields.service';
import { CustomFieldsController } from './custom-fields.controller';
import { FollowUpsService } from './followups.service';
import { FollowUpsController } from './followups.controller';
import { LeadImportService } from './lead-import';
import { LeadsService } from './leads.service';
import { LeadsController } from './leads.controller';
import { PipelineService } from './pipeline.service';
import { PipelineController } from './pipeline.controller';

@Module({
  controllers: [
    LeadsController,
    PipelineController,
    FollowUpsController,
    CustomFieldsController,
  ],
  providers: [LeadsService, PipelineService, FollowUpsService, CustomFieldsService, LeadImportService],
  exports: [LeadsService, PipelineService, FollowUpsService, CustomFieldsService],
})
export class CrmModule {}
