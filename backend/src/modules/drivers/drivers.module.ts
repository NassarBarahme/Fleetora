import { FleetEventsModule } from '../fleet/fleet-events.module.js';
import { VehiclesModule } from '../vehicles/vehicles.module.js';
import { Module } from '@nestjs/common';
import { DriversController } from './drivers.controller.js';
import { DriversService } from './drivers.service.js';
import { DriversRepository } from './drivers.repository.js';

@Module({
  imports: [VehiclesModule, FleetEventsModule],
  controllers: [DriversController],
  providers: [DriversService, DriversRepository],
})
export class DriversModule {}
