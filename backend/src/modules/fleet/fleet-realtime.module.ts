import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module.js';
import { FleetEventsModule } from './fleet-events.module.js';
import { FleetGateway } from './fleet.gateway.js';
import { FleetTicketsService } from './fleet-tickets.service.js';

@Module({
  imports: [AuthModule, ConfigModule, FleetEventsModule],
  providers: [FleetTicketsService, FleetGateway],
  exports: [FleetEventsModule, FleetTicketsService],
})
export class FleetRealtimeModule {}
