import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module.js';
import { DriverIncidentsController } from './driver-incidents.controller.js';
import { IncidentRateLimiter } from './incident-rate-limiter.js';
import { IncidentsService } from './incidents.service.js';
import { StaffIncidentsController } from './staff-incidents.controller.js';

@Module({
  imports: [FilesModule],
  controllers: [DriverIncidentsController, StaffIncidentsController],
  providers: [IncidentsService, { provide: IncidentRateLimiter, useFactory: () => new IncidentRateLimiter() }],
  exports: [IncidentsService],
})
export class IncidentsModule {}
