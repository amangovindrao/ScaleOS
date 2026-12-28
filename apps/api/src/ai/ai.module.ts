import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AiController } from './ai.controller';
import { AssistantService } from './assistant.service';

@Module({
  imports: [AnalyticsModule],
  controllers: [AiController],
  providers: [AssistantService],
  exports: [AssistantService],
})
export class AiModule {}
