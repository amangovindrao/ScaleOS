import { Global, Module } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../auth/email.service';
import { PermissionService } from '../auth/permission.service';

@Global()
@Module({
  providers: [AuditService, PermissionService, EmailService],
  exports: [AuditService, PermissionService, EmailService],
})
export class CoreModule {}
