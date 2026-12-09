import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PlatformModule } from '../platform/platform.module.js';
import { PlatformPlansController } from './platform-plans.controller.js';
import { PlatformPlansRepository } from './platform-plans.repository.js';
import { CompanySubscriptionController } from './company-subscription.controller.js';
import { CompanySubscriptionRepository } from './company-subscription.repository.js';
import { CompanyUsageController } from './company-usage.controller.js';
import { CompanyUsageRepository } from './company-usage.repository.js';
import { CompanyAttentionController } from './company-attention.controller.js';
import { CompanyAttentionRepository } from './company-attention.repository.js';
import { PlatformSettingsController } from './platform-settings.controller.js';
import { PlatformSettingsRepository } from './platform-settings.repository.js';

@Module({
  imports: [AuthModule, PlatformModule],
  controllers: [PlatformPlansController, CompanySubscriptionController, CompanyUsageController, CompanyAttentionController, PlatformSettingsController],
  providers: [PlatformPlansRepository, CompanySubscriptionRepository, CompanyUsageRepository, CompanyAttentionRepository, PlatformSettingsRepository],
})
export class PlatformPlansModule {}
