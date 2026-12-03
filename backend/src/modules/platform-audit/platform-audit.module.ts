import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PlatformModule } from '../platform/platform.module.js';
import { PlatformAuditController } from './platform-audit.controller.js';
import { PlatformAuditRepository } from './platform-audit.repository.js';

@Module({
  imports: [AuthModule, PlatformModule],
  controllers: [PlatformAuditController],
  providers: [PlatformAuditRepository],
})
export class PlatformAuditModule {}
