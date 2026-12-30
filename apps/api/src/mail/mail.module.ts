import { Module } from '@nestjs/common';
import { MailboxController } from './mail.controller';
import { MailboxService } from './mail.service';

@Module({
  controllers: [MailboxController],
  providers: [MailboxService],
  exports: [MailboxService],
})
export class MailboxModule {}
