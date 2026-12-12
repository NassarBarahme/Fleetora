import { Module } from '@nestjs/common';
import { DriverInboxController } from './driver-inbox.controller.js';
import { DriverInboxService } from './driver-inbox.service.js';

@Module({
  controllers: [DriverInboxController],
  providers: [DriverInboxService],
  exports: [DriverInboxService],
})
export class DriverInboxModule {}
