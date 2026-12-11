import { Module } from '@nestjs/common';
import { ProofsService } from './proofs.service.js';

/** OD-235: proof-of-delivery policy, storage, staff reads and retention. */
@Module({
  providers: [ProofsService],
  exports: [ProofsService],
})
export class ProofsModule {}
