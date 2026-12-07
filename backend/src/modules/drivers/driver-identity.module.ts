import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DriverAuthController } from './driver-auth.controller.js';
import { DriverAccessController } from './driver-access.controller.js';
import { DriverIdentityRepository } from './driver-identity.repository.js';
import { DriverIdentityService } from './driver-identity.service.js';
import { DriverAuthService } from './driver-auth.service.js';
import { DriverTasksController } from './driver-tasks.controller.js';
import { DriverTasksRepository } from './driver-tasks.repository.js';
import { DriverTasksService } from './driver-tasks.service.js';
@Module({
  imports: [AuthModule],
  controllers: [
    DriverAuthController,
    DriverAccessController,
    DriverTasksController,
  ],
  providers: [
    DriverIdentityRepository,
    DriverIdentityService,
    DriverAuthService,
    DriverTasksRepository,
    DriverTasksService,
  ],
})
export class DriverIdentityModule {}
