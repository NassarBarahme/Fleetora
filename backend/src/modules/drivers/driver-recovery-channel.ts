import { Inject, Injectable } from '@nestjs/common';
import { MailService } from '../mail/mail.service.js';

/**
 * OD-243: how a password reset code reaches a driver. Email is the only
 * channel built; an SMS vendor implements this interface later (open owner
 * decision) and is chosen where the driver has no verified email.
 */
export interface DriverRecoveryChannel {
  readonly name: 'EMAIL' | 'SMS';
  /** Delivers the code; must never log the code or the destination. */
  deliver(destination: string, code: string, minutes: number): Promise<void>;
}

export const DRIVER_RECOVERY_CHANNEL = Symbol('DRIVER_RECOVERY_CHANNEL');

@Injectable()
export class EmailRecoveryChannel implements DriverRecoveryChannel {
  readonly name = 'EMAIL' as const;
  constructor(@Inject(MailService) private readonly mail: MailService) {}
  deliver(destination: string, code: string, minutes: number) {
    return this.mail.sendDriverResetCode(destination, code, minutes);
  }
}
