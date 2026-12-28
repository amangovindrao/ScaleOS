import { Module } from '@nestjs/common';
import {
  OrganizationSubscriptionController,
  PlatformSubscriptionController,
} from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Module({
  controllers: [OrganizationSubscriptionController, PlatformSubscriptionController],
  providers: [SubscriptionsService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
