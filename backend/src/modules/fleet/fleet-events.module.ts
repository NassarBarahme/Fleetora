import { Module } from '@nestjs/common';
import { FleetEvents } from './fleet-events.js';

/** The single in-process fleet event bus, for publishers that need no realtime transport. */
@Module({ providers: [FleetEvents], exports: [FleetEvents] })
export class FleetEventsModule {}
