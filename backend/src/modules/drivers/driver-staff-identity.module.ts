import { Global, Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { DriverStaffIdentityController } from './driver-staff-identity.controller.js';
import { DriverStaffIdentityService } from './driver-staff-identity.service.js';

/**
 * OD-240..OD-243: driver identity documents, ID reveal, staff password reset
 * and email confirmation. Global so DriversService can run the after-commit
 * steps without DriversModule depending on storage.
 */
@Global()
@Module({
  imports: [FilesModule],
  controllers: [DriverStaffIdentityController],
  providers: [DriverStaffIdentityService],
  exports: [DriverStaffIdentityService, FilesModule],
})
export class DriverStaffIdentityModule {}
