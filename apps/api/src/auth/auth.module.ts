import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { MfaSecurityService } from './mfa-security.service';
import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';
import { PasskeyController } from './passkey.controller';
import { PasskeyService } from './passkey.service';

@Module({
  controllers: [AuthController, MfaController, PasskeyController],
  providers: [AuthService, MfaSecurityService, MfaService, PasskeyService],
  exports: [AuthService],
})
export class AuthModule {}
