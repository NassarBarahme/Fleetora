import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { MerchantPricingService } from '../merchant-pricing/merchant-pricing.service.js';
import { MerchantPricingVersions } from '../merchant-pricing/merchant-pricing-versions.js';
import type { MerchantContext } from '../merchant-access/merchant-access.types.js';
import { MerchantPortalStore } from './merchant-portal.store.js';
import type { RespondPricingVersionDto } from './merchant-portal.dto.js';

/**
 * Phase 4 PR-3: the merchant OWNER reviews its own pricing versions and accepts or rejects
 * company proposals (OD-100, OD-101). Employees cannot answer. The merchant and company come
 * from the persisted membership, never from the request.
 */
@Injectable()
export class MerchantPricingResponsesService {
  constructor(
    @Inject(MerchantPortalStore) private readonly store: MerchantPortalStore,
    @Inject(MerchantPricingService) private readonly pricing: MerchantPricingService,
    @Inject(MerchantPricingVersions) private readonly versions: MerchantPricingVersions,
  ) {}
  private owner(context: MerchantContext) {
    if (!context.owner) throw new ForbiddenException('Only the merchant owner can review pricing');
  }
  list(actor: TokenPayload) {
    return this.store.write(actor, undefined, 'read', async (tx, context) => {
      this.owner(context);
      const history = await this.pricing.versionHistory(tx, context.companyId, context.merchantId);
      return { merchantId: history.merchantId, currency: history.currency, current: history.current, open: history.open, history: history.history };
    });
  }
  async respond(actor: TokenPayload, id: string, input: RespondPricingVersionDto) {
    // Expiry is recorded in its own transaction, so it persists even though answering an
    // expired proposal is then refused (OD-101: EXPIRED status, audited).
    await this.store.write(actor, undefined, 'pricing.expire', (tx, context) =>
      this.versions.expireDue(tx, context.companyId, context.merchantId),
    );
    return this.store.write(actor, undefined, 'pricing.respond', async (tx, context) => {
      this.owner(context);
      const version = await this.versions.respond(
        tx,
        context.companyId,
        context.merchantId,
        id,
        input.revision,
        context.userId,
        input.decision,
        input.reason ?? null,
      );
      const merchant = await tx.orm.public.Merchant.where({ companyId: context.companyId, id: context.merchantId }).select('currency').first();
      if (!merchant) throw new ForbiddenException('Active merchant membership required');
      return { version: await this.pricing.versionView(tx, version, merchant.currency) };
    });
  }
}
