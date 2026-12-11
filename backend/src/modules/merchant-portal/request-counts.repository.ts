import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { capabilities, company } from '../parcels/parcel-domain.js';
import { pendingTotal } from './company-request-list.js';

export type RequestCounts = {
  companyId: string;
  /** Merchant parcel change and cancellation requests; null when the role cannot open that queue. */
  parcelChanges: number | null;
  /** Merchant settlement requests; null when the role cannot open that queue. */
  settlements: number | null;
  total: number;
};

/**
 * OD-220: requests waiting for company review are the rows still in status REQUESTED, the same
 * rows and the same capability as each queue's list (parcel changes: manageParcels; settlements:
 * viewFinance). Counts only what the role could open, so the badge never exceeds its page.
 */
@Injectable()
export class RequestCountsRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async counts(actor: TokenPayload): Promise<RequestCounts> {
    const caps = capabilities(actor.role);
    const companyId = company(actor, caps.manageParcels ? 'manageParcels' : 'viewFinance');
    const [parcelChanges, settlements] = await Promise.all([
      caps.manageParcels ? pendingTotal(this.prisma, 'merchant_parcel_requests', companyId) : null,
      caps.viewFinance ? pendingTotal(this.prisma, 'merchant_settlement_requests', companyId) : null,
    ]);
    return { companyId, parcelChanges, settlements, total: (parcelChanges ?? 0) + (settlements ?? 0) };
  }
}
