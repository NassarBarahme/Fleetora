import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PlatformRepository } from './platform.repository.js';
import { PlatformService } from './platform.service.js';
import { PlatformController } from './platform.controller.js';
import { PlatformAnalyticsRepository } from './platform-analytics.repository.js';
@Module({
  imports: [AuthModule],
  controllers: [PlatformController],
  providers: [PlatformRepository, PlatformService, PlatformAnalyticsRepository],
  exports: [PlatformService, PlatformRepository],
})
export class PlatformModule {}
