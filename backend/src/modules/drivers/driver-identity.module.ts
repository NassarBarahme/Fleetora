import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ParcelsModule } from '../parcels/parcels.module.js';
import { FleetModule } from '../fleet/fleet.module.js';
import { FleetEventsModule } from '../fleet/fleet-events.module.js';
import { DriverAuthController } from './driver-auth.controller.js';
import { DriverAccessController } from './driver-access.controller.js';
import { DriverIdentityRepository } from './driver-identity.repository.js';
import { DriverIdentityService } from './driver-identity.service.js';
import { DriverAuthService } from './driver-auth.service.js';
import { DriverTasksController } from './driver-tasks.controller.js';
import { DriverTasksRepository } from './driver-tasks.repository.js';
import { DriverTasksService } from './driver-tasks.service.js';
import { DriverParcelService } from './driver-parcel.service.js';
import { DriverCustodyService } from './driver-custody.service.js';
import { DriverProofService } from './driver-proof.service.js';
import { ProofsModule } from '../proofs/proofs.module.js';
import { DriverLocationController } from './driver-location.controller.js';
import { DriverAppConfigController } from './driver-app-config.controller.js';
import { DriverAppConfigService } from './driver-app-config.js';
import { DriverAccountService } from './driver-account.service.js';
import { DRIVER_RECOVERY_CHANNEL, EmailRecoveryChannel } from './driver-recovery-channel.js';
import { ResetAttemptLimiter } from './reset-attempt-limiter.js';
import { DriverStaffIdentityModule } from './driver-staff-identity.module.js';
@Module({
  imports: [AuthModule, ParcelsModule, FleetModule, FleetEventsModule, ProofsModule, DriverStaffIdentityModule],
  controllers: [
    DriverAuthController,
    DriverAccessController,
    DriverTasksController,
    DriverLocationController,
    DriverAppConfigController,
  ],
  providers: [
    DriverIdentityRepository,
    DriverIdentityService,
    DriverAuthService,
    DriverTasksRepository,
    DriverTasksService,
    DriverParcelService,
    DriverCustodyService,
    DriverProofService,
    DriverAppConfigService,
    DriverAccountService,
    { provide: ResetAttemptLimiter, useFactory: () => new ResetAttemptLimiter() },
    { provide: DRIVER_RECOVERY_CHANNEL, useClass: EmailRecoveryChannel },
  ],
})
export class DriverIdentityModule {}
