import { Module } from '@nestjs/common';
import { OnboardingController } from './onboarding.controller.js';
import { OnboardingRepository } from './onboarding.repository.js';

@Module({
  controllers: [OnboardingController],
  providers: [OnboardingRepository],
})
export class OnboardingModule {}
