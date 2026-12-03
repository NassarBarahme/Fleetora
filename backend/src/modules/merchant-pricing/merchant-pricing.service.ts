import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';
import { MerchantPricingVersions, versionTermsWire, type VersionTerms } from './merchant-pricing-versions.js';
import type { MerchantVersion } from './merchant-pricing.repository.js';
import { localityByName } from '../localities/locality-search.js';
import { createHash } from 'node:crypto';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { amount, assertRevision, money } from '../parcels/parcel-domain.js';
import { companyCurrency } from '../parcels/company-currency.js';
import type { ParcelTransaction } from '../parcels/parcel-store.js';
import type {
  AssignMerchantPlanDto,
  DefaultPlanDto,
  MerchantVersionEditDto,
  MerchantVersionInputDto,
  PlanVersionProposalDto,
  VersionRevisionDto,
  PlanEditDto,
  PlanInputDto,
  PricingPageDto,
  PricingPreviewDto,
  TariffInputDto,
  ZoneEditDto,
  ZoneInputDto,
} from './merchant-pricing.dto.js';
import {
  MerchantPricingRepository,
  type PricingPlan,
  type PricingTariff,
  type PricingZone,
  type VersionRow,
  type VersionSource,
} from './merchant-pricing.repository.js';
import { calculateFinalInclusive } from './pricing-engine.js';

export type QuoteOptions = {
  /** OD-107: re-price an existing parcel with the version it was originally priced with. */
  original?: { merchantPricingVersionId: string | null; createdAt: Temporal.Instant };
};
export interface PricingSnapshot {
  pricingMode: 'FINAL_INCLUSIVE';
  deliveryZoneId: string;
  pricingPlanId: string;
  pricingPlanVersion: string;
  baseDeliveryFeeMinor: bigint;
  discountMinor: bigint;
  promotionDiscountMinor: bigint;
  deliveryFeeMinor: bigint;
  codMinor: bigint;
  currency: string;
  feePayer: 'MERCHANT';
  serviceFeeMinor: bigint;
  merchantPricingVersionId: string;
  pricingPlanVersionId: string;
  returnFeeMinor: bigint;
  returnFeePolicy: string;
}

export interface PricingQuote {
  snapshot: Readonly<PricingSnapshot>;
  preview: {
    deliveryZoneId: string;
    zoneName: string;
    city: string;
    pricingPlanId: string;
    planName: string;
    pricingVersion: string;
    currency: string;
    finalCustomerAmount: string;
    baseDeliveryFee: string;
    discount: string;
    promotionDiscount: string;
    promotionLabel: string | null;
    deliveryFee: string;
    expectedMerchantProceeds: string;
    feePayer: 'MERCHANT';
  };
}

function configuredPrice(input: Parameters<typeof calculateFinalInclusive>[0]) {
  try {
    return calculateFinalInclusive(input);
  } catch (error: unknown) {
    if (error instanceof RangeError)
      throw new BadRequestException(error.message);
    throw error;
  }
}
function zoneWire(row: PricingZone) {
  const { baseFeeMinor, ...rest } = row;
  return { ...rest, baseFee: amount(baseFeeMinor, row.currency) };
}
/** A plan version row that charges the zone base fee (no plan discount or promotion). */
function zoneBaseRow(zone: Pick<PricingZone, 'id' | 'baseFeeMinor'>): VersionRow {
  return {
    zoneId: zone.id,
    feeSource: 'ZONE_BASE',
    feeMinor: zone.baseFeeMinor,
    discountMinor: 0n,
    promotionDiscountMinor: 0n,
    promotionLabel: null,
  };
}
function tariffWire(row: PricingTariff, currency: string) {
  const { feeMinor, discountMinor, promotionDiscountMinor, ...rest } = row;
  return {
    ...rest,
    fee: amount(feeMinor, currency),
    discount: amount(discountMinor, currency),
    promotionDiscount: amount(promotionDiscountMinor, currency),
  };
}
function pricingPage<T>(companyId: string, rows: T[], query: PricingPageDto) {
  return {
    companyId,
    items: rows.slice(0, query.pageSize),
    page: query.page,
    pageSize: query.pageSize,
    hasNext: rows.length > query.pageSize,
  };
}

@Injectable()
export class MerchantPricingService {
  private readonly versions: MerchantPricingVersions;
  constructor(
    @Inject(MerchantPricingRepository)
    private readonly repository: MerchantPricingRepository,
    @Optional() @Inject(MerchantPricingVersions) versions?: MerchantPricingVersions,
  ) {
    this.versions = versions ?? new MerchantPricingVersions(repository);
  }

  private admin(actor: TokenPayload) {
    if (!actor?.sub) throw new UnauthorizedException();
    if (actor.role !== 'COMPANY_ADMIN' || !actor.orgId?.trim())
      throw new ForbiddenException('Company administrator access required');
  }
  private async zone(tx: ParcelTransaction, companyId: string, id: string) {
    const zone = await this.repository.zone(tx, companyId, id);
    if (!zone || zone.companyId !== companyId)
      throw new NotFoundException('Delivery zone not found');
    return zone;
  }
  private async plan(tx: ParcelTransaction, companyId: string, id: string) {
    const plan = await this.repository.plan(tx, companyId, id);
    if (!plan || plan.companyId !== companyId)
      throw new NotFoundException('Merchant plan not found');
    return plan;
  }
  private async merchant(tx: ParcelTransaction, companyId: string, id: string) {
    const merchant = await this.repository.merchant(tx, companyId, id);
    if (!merchant || merchant.companyId !== companyId)
      throw new NotFoundException('Merchant not found');
    return merchant;
  }
  private async termsFor(
    tx: ParcelTransaction,
    companyId: string,
    merchantId: string,
    original: QuoteOptions['original'],
  ) {
    if (!original) return this.versions.inForce(tx, companyId, merchantId);
    if (original.merchantPricingVersionId) {
      const version = await tx.orm.public.MerchantPricingVersion.where({
        companyId,
        merchantId,
        id: original.merchantPricingVersionId,
      }).first();
      if (!version) throw new ConflictException('The original parcel pricing is unavailable');
      return version;
    }
    // Parcels priced before Phase 4 PR-3 carry no version id.
    return this.versions.inForceAt(tx, companyId, merchantId, original.createdAt);
  }
  /** The fee rows of the plan's latest published version (Phase 4 PR-2). */
  private async currentRows(
    tx: ParcelTransaction,
    companyId: string,
    planId: string,
  ): Promise<VersionRow[]> {
    const version = await this.repository.currentPlanVersion(tx, companyId, planId);
    if (!version)
      throw new ConflictException('The pricing plan has no published version');
    return (await this.repository.versionTariffs(tx, companyId, version.id)).map(
      ({ zoneId, feeSource, feeMinor, discountMinor, promotionDiscountMinor, promotionLabel }) => ({
        zoneId,
        feeSource,
        feeMinor,
        discountMinor,
        promotionDiscountMinor,
        promotionLabel,
      }),
    );
  }
  /** Publishes the next version of a plan with one zone row replaced or added. */
  private async publishWith(
    tx: ParcelTransaction,
    companyId: string,
    plan: Pick<PricingPlan, 'id' | 'currency'>,
    source: VersionSource,
    actorId: string,
    row: VersionRow,
  ) {
    const rows = (await this.currentRows(tx, companyId, plan.id)).filter(
      (current) => current.zoneId !== row.zoneId,
    );
    await this.repository.publishPlanVersion(tx, companyId, plan, source, actorId, [...rows, row]);
  }

  /** Internal boundary: companyId and merchantId must come from authorized server context.
   * Pass the parcel transaction to hold the pricing lock through snapshot persistence.
   * Phase 4 PR-3: prices with the merchant version in force now (a due SCHEDULED version is
   * activated first, under the company lock), or with a parcel's original version (OD-107).
   */
  async quote(
    companyId: string,
    merchantId: string,
    zoneId: string,
    finalCustomerAmount: string,
    tx?: ParcelTransaction,
    options: QuoteOptions = {},
  ): Promise<PricingQuote> {
    if (!companyId?.trim())
      throw new ForbiddenException('Trusted company context required');
    if (!tx)
      return this.repository.readQuote((transaction) =>
        this.quote(
          companyId,
          merchantId,
          zoneId,
          finalCustomerAmount,
          transaction,
          options,
        ),
      );
    await this.repository.lockCompany(tx, companyId);
    const merchant = await this.merchant(tx, companyId, merchantId);
    const terms = merchant.active
      ? await this.termsFor(tx, companyId, merchant.id, options.original)
      : null;
    if (!merchant.active || !terms)
      throw new BadRequestException(
        'An active merchant with a commercial plan is required',
      );
    const zone = await this.zone(tx, companyId, zoneId);
    const plan = await this.plan(tx, companyId, terms.planId);
    if (!zone.active || !plan.active)
      throw new BadRequestException(
        'An active delivery zone and commercial plan are required',
      );
    if (zone.currency !== plan.currency || merchant.currency !== plan.currency)
      throw new BadRequestException(
        'Merchant, plan and delivery zone currencies must match',
      );
    if (!terms.planVersionId || terms.returnFeeMinor === null || terms.returnFeePolicy === null)
      throw new ConflictException('The merchant pricing version is incomplete');
    const tariff = await this.repository.versionTariff(tx, companyId, terms.planVersionId, zone.id);
    if (!tariff || tariff.companyId !== companyId || tariff.zoneId !== zone.id)
      throw new BadRequestException(
        "The merchant's approved prices do not cover this delivery zone",
      );
    const baseFeeMinor = tariff.feeMinor;
    const discountMinor = tariff.discountMinor + terms.discountMinor;
    const promotionDiscountMinor = tariff.promotionDiscountMinor;
    const priced = configuredPrice({
      finalCustomerAmountMinor: money(finalCustomerAmount, plan.currency),
      baseFeeMinor,
      discountMinor,
      promotionDiscountMinor,
    });
    const pricingPlanVersion = createHash('sha256')
      .update(
        JSON.stringify({
          companyId,
          merchantId,
          zoneId,
          planId: plan.id,
          merchantPricingVersionId: terms.id,
          planVersionId: terms.planVersionId,
          merchantRevision: merchant.revision,
          zoneRevision: zone.revision,
          planRevision: plan.revision,
          currency: plan.currency,
          baseFee: baseFeeMinor.toString(),
          discount: discountMinor.toString(),
          promotionDiscount: promotionDiscountMinor.toString(),
          promotionLabel: tariff.promotionLabel ?? null,
          finalCustomerAmount: priced.finalCustomerAmountMinor.toString(),
        }),
      )
      .digest('hex');
    const snapshot: Readonly<PricingSnapshot> = Object.freeze({
      pricingMode: 'FINAL_INCLUSIVE',
      deliveryZoneId: zone.id,
      pricingPlanId: plan.id,
      pricingPlanVersion,
      baseDeliveryFeeMinor: baseFeeMinor,
      discountMinor,
      promotionDiscountMinor,
      deliveryFeeMinor: priced.deliveryFeeMinor,
      codMinor: priced.finalCustomerAmountMinor,
      currency: plan.currency,
      feePayer: 'MERCHANT',
      serviceFeeMinor: 0n,
      merchantPricingVersionId: terms.id,
      pricingPlanVersionId: terms.planVersionId,
      // OD-106: return terms come from the merchant's pricing version, not flat fees.
      returnFeeMinor: terms.returnFeeMinor,
      returnFeePolicy: terms.returnFeePolicy,
    });
    return {
      snapshot,
      preview: {
        deliveryZoneId: zone.id,
        zoneName: zone.name,
        city: zone.city,
        pricingPlanId: plan.id,
        planName: plan.name,
        pricingVersion: pricingPlanVersion,
        currency: plan.currency,
        finalCustomerAmount: amount(
          priced.finalCustomerAmountMinor,
          plan.currency,
        ),
        baseDeliveryFee: amount(baseFeeMinor, plan.currency),
        discount: amount(discountMinor, plan.currency),
        promotionDiscount: amount(promotionDiscountMinor, plan.currency),
        promotionLabel: tariff.promotionLabel ?? null,
        deliveryFee: amount(priced.deliveryFeeMinor, plan.currency),
        expectedMerchantProceeds: amount(
          priced.expectedMerchantProceedsMinor,
          plan.currency,
        ),
        feePayer: 'MERCHANT' as const,
      },
    };
  }

  /**
   * OD-105: the delivery zone of a destination. A listed locality (by id, or a stored label
   * that names one) determines the zone; a locality outside every company zone is refused,
   * and a zone that disagrees with the locality is refused. Without a listed locality the
   * given zone is used (clients that do not send a locality yet).
   */
  async resolveZone(
    tx: ParcelTransaction,
    companyId: string,
    destination: { zoneId?: string | null; localityId?: string | null; locality?: string | null },
  ) {
    let localityId: string | null = null;
    if (destination.localityId) {
      const listed = await tx.orm.public.Locality.where({ id: destination.localityId, active: true }).first();
      if (!listed) throw new BadRequestException('Unknown destination locality');
      localityId = listed.id;
    } else if (destination.locality?.trim()) {
      const rows = await tx.orm.public.Locality.where({ active: true })
        .select('id', 'nameAr', 'nameEn', 'governorate', 'region', 'latitude', 'longitude')
        .all();
      localityId = localityByName(rows, destination.locality)?.id ?? null;
    }
    if (localityId) {
      const link = await tx.orm.public.DeliveryZoneLocality.where({ companyId, localityId }).first();
      if (!link) throw new BadRequestException('OUTSIDE_DELIVERY_AREA: the destination is outside the delivery area');
      if (destination.zoneId && destination.zoneId !== link.zoneId)
        throw new BadRequestException('The destination town belongs to another delivery zone');
      return link.zoneId;
    }
    if (!destination.zoneId) throw new BadRequestException('A delivery zone or a listed destination town is required');
    return destination.zoneId;
  }
  /** A quote for a destination given by zone or by locality (OD-105). */
  quoteDestination(
    companyId: string,
    merchantId: string,
    destination: { zoneId?: string | null; localityId?: string | null },
    finalCustomerAmount: string,
  ) {
    if (!companyId?.trim()) throw new ForbiddenException('Trusted company context required');
    return this.repository.readQuote(async (tx) => {
      await this.repository.lockCompany(tx, companyId);
      const zoneId = await this.resolveZone(tx, companyId, destination);
      return this.quote(companyId, merchantId, zoneId, finalCustomerAmount, tx);
    });
  }
  preview(actor: TokenPayload, input: PricingPreviewDto) {
    this.admin(actor);
    return this.repository.write(actor, 'read', (tx, companyId) =>
      this.quote(
        companyId,
        input.merchantId,
        input.zoneId,
        input.finalCustomerAmount,
        tx,
      ).then((result) => result.preview),
    );
  }
  zones(actor: TokenPayload, query: PricingPageDto) {
    this.admin(actor);
    return this.repository.write(actor, 'read', async (tx, companyId) => {
      const zones = await this.repository.zones(tx, companyId, query);
      const links = await this.repository.zoneLocalities(
        tx,
        companyId,
        zones.slice(0, query.pageSize).map((zone) => zone.id),
      );
      return pricingPage(
        companyId,
        zones.map((zone) => ({
          ...zoneWire(zone),
          localities: links
            .filter((link) => link.zoneId === zone.id)
            .map(({ id, nameAr, nameEn }) => ({ id, nameAr, nameEn })),
        })),
        query,
      );
    });
  }
  private async zoneLocalityResult(
    tx: ParcelTransaction,
    companyId: string,
    zoneId: string,
  ) {
    const links = await this.repository.zoneLocalities(tx, companyId, [zoneId]);
    return {
      companyId,
      zoneId,
      localities: links.map(({ id, nameAr, nameEn }) => ({
        id,
        nameAr,
        nameEn,
      })),
    };
  }
  /** OD-105: a locality belongs to at most one zone per company. */
  linkLocality(actor: TokenPayload, zoneId: string, localityId: string) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      await this.zone(tx, companyId, zoneId);
      const locality = await this.repository.locality(tx, localityId);
      if (!locality) throw new NotFoundException('Locality not found');
      const existing = await this.repository.localityLink(
        tx,
        companyId,
        localityId,
      );
      if (existing && existing.zoneId !== zoneId)
        throw new ConflictException(
          'This locality already belongs to another delivery zone',
        );
      if (!existing)
        await this.repository.linkLocality(
          tx,
          companyId,
          zoneId,
          localityId,
          actor.sub,
        );
      return this.zoneLocalityResult(tx, companyId, zoneId);
    });
  }
  unlinkLocality(actor: TokenPayload, zoneId: string, localityId: string) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      await this.zone(tx, companyId, zoneId);
      if (
        !(await this.repository.unlinkLocality(
          tx,
          companyId,
          zoneId,
          localityId,
        ))
      )
        throw new NotFoundException('Locality is not linked to this zone');
      return this.zoneLocalityResult(tx, companyId, zoneId);
    });
  }
  plans(actor: TokenPayload, query: PricingPageDto) {
    this.admin(actor);
    return this.repository.write(actor, 'read', async (tx, companyId) =>
      pricingPage(
        companyId,
        await this.repository.plans(tx, companyId, query),
        query,
      ),
    );
  }
  planDetails(actor: TokenPayload, id: string) {
    this.admin(actor);
    return this.repository.write(actor, 'read', async (tx, companyId) => {
      const plan = await this.plan(tx, companyId, id);
      return {
        companyId,
        plan,
        tariffs: (await this.repository.tariffs(tx, companyId, id)).map(
          (row) => ({
            ...tariffWire(row, plan.currency),
            zoneName: row.zone?.name ?? null,
            city: row.zone?.city ?? null,
          }),
        ),
      };
    });
  }
  saveZone(
    actor: TokenPayload,
    input: ZoneInputDto | ZoneEditDto,
    id?: string,
  ) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const currency = await companyCurrency(tx, companyId, input.currency);
      const data = {
        name: input.name,
        city: input.city,
        currency,
        active: input.active ?? true,
        baseFeeMinor: money(input.baseFee, currency),
      };
      if (!id) {
        const zone = await this.repository.createZone(tx, companyId, data);
        // Every plan in the zone currency prices the new zone at its base fee.
        for (const plan of await this.repository.companyPlans(tx, companyId))
          if (plan.currency === zone.currency)
            await this.publishWith(tx, companyId, plan, 'ZONE_CREATED', actor.sub, zoneBaseRow(zone));
        return { companyId, zone: zoneWire(zone) };
      }
      const old = await this.zone(tx, companyId, id);
      if (!('revision' in input))
        throw new BadRequestException('Revision required');
      assertRevision(old.revision, input.revision);
      if (old.currency !== data.currency)
        throw new BadRequestException(
          'Create a new zone to use a different currency',
        );
      const updated = await this.repository.updateZone(
        tx,
        companyId,
        id,
        old.revision,
        data,
      );
      if (!updated) throw new NotFoundException('Delivery zone not found');
      if (updated.baseFeeMinor !== old.baseFeeMinor)
        for (const plan of await this.repository.companyPlans(tx, companyId)) {
          if (plan.currency !== updated.currency) continue;
          const row = (await this.currentRows(tx, companyId, plan.id)).find(
            (current) => current.zoneId === updated.id,
          );
          if (!row)
            throw new ConflictException('The pricing plan version is missing this zone');
          // Plans with an explicit tariff for the zone keep it; base-fee rows follow the zone.
          if (row.feeSource === 'ZONE_BASE')
            await this.publishWith(tx, companyId, plan, 'ZONE_FEE_CHANGED', actor.sub, zoneBaseRow(updated));
        }
      return { companyId, zone: zoneWire(updated) };
    });
  }
  savePlan(
    actor: TokenPayload,
    input: PlanInputDto | PlanEditDto,
    id?: string,
  ) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const data = {
        name: input.name,
        currency: await companyCurrency(tx, companyId, input.currency),
        active: input.active ?? true,
      };
      if (!id) {
        const plan = await this.repository.createPlan(tx, companyId, data);
        // v1 prices every company zone of the plan currency at its base fee.
        const zones = await this.repository.companyZones(tx, companyId, plan.currency);
        await this.repository.publishPlanVersion(tx, companyId, plan, 'PLAN_CREATED', actor.sub, zones.map(zoneBaseRow));
        return { companyId, plan };
      }
      const old = await this.plan(tx, companyId, id);
      if (!('revision' in input))
        throw new BadRequestException('Revision required');
      assertRevision(old.revision, input.revision);
      if (old.currency !== data.currency)
        throw new BadRequestException(
          'Create a new plan to use a different currency',
        );
      return {
        companyId,
        plan: await this.repository.updatePlan(
          tx,
          companyId,
          id,
          old.revision,
          data,
        ),
      };
    });
  }
  saveTariff(
    actor: TokenPayload,
    planId: string,
    zoneId: string,
    input: TariffInputDto,
  ) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const plan = await this.plan(tx, companyId, planId);
      const zone = await this.zone(tx, companyId, zoneId);
      assertRevision(plan.revision, input.revision);
      if (plan.currency !== zone.currency)
        throw new BadRequestException(
          'Plan and delivery zone currencies must match',
        );
      const data = {
        feeMinor: money(input.fee, plan.currency),
        discountMinor: money(input.discount, plan.currency),
        promotionDiscountMinor: money(input.promotionDiscount, plan.currency),
        promotionLabel: input.promotionLabel ?? null,
      };
      configuredPrice({
        finalCustomerAmountMinor: 0n,
        baseFeeMinor: data.feeMinor,
        discountMinor: data.discountMinor,
        promotionDiscountMinor: data.promotionDiscountMinor,
      });
      if (data.promotionDiscountMinor > 0n && !data.promotionLabel?.trim())
        throw new BadRequestException(
          'A configured promotion label is required',
        );
      const existing = await this.repository.tariff(
        tx,
        companyId,
        planId,
        zoneId,
      );
      const tariff = await this.repository.saveTariff(
        tx,
        companyId,
        planId,
        zoneId,
        data,
        !!existing,
        plan.revision,
      );
      if (!tariff) throw new NotFoundException('Zone tariff not found');
      await this.publishWith(tx, companyId, plan, 'TARIFF_SAVED', actor.sub, {
        zoneId,
        feeSource: 'TARIFF',
        ...data,
      });
      return {
        companyId,
        planId,
        revision: plan.revision + 1,
        tariff: tariffWire(tariff, plan.currency),
      };
    });
  }
  /**
   * Plan assignment (kept for existing clients). Phase 4 PR-3: it no longer takes effect
   * immediately. A PENDING merchant receives the initial version accepted with its agreement
   * (OD-104); an ACTIVE merchant receives a proposal effective today that it must accept
   * (OD-100, OD-101). Return and failure fees carry over from the version in force, or the
   * merchant's current flat return terms when it has none (OD-106).
   */
  assignPlan(
    actor: TokenPayload,
    merchantId: string,
    input: AssignMerchantPlanDto,
  ) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const merchant = await this.merchant(tx, companyId, merchantId);
      const plan = await this.plan(tx, companyId, input.planId);
      assertRevision(merchant.revision, input.revision);
      if (!plan.active)
        throw new BadRequestException('An active commercial plan is required');
      if (plan.currency !== merchant.currency)
        throw new BadRequestException(
          'Merchant and plan currencies must match',
        );
      const discountMinor = money(input.discountAmount, plan.currency);
      const planVersion = await this.planVersion(tx, companyId, plan.id);
      const current = await this.versions.inForce(tx, companyId, merchant.id);
      const terms: VersionTerms = {
        planId: plan.id,
        planVersionId: planVersion.id,
        discountMinor,
        returnFeeMinor: current?.returnFeeMinor ?? merchant.returnFeeMinor,
        returnFeePolicy: current?.returnFeePolicy ?? merchant.returnFeePolicy,
        failureFeeMinor: current?.failureFeeMinor ?? 0n,
        effectiveOn: null,
        note: null,
      };
      const version =
        merchant.activationStatus === 'PENDING'
          ? await this.initialFor(tx, merchant, terms, actor.sub)
          : await this.versions.propose(tx, companyId, merchant.id, { ...terms, effectiveOn: this.versions.today() }, actor.sub, true);
      const updated = await this.merchant(tx, companyId, merchant.id);
      return {
        companyId,
        merchantId,
        planId: plan.id,
        discountAmount: amount(discountMinor, plan.currency),
        revision: updated.revision,
        status: version.status,
        versionId: version.id,
      };
    });
  }

  private async planVersion(tx: ParcelTransaction, companyId: string, planId: string, number?: number) {
    const version = number
      ? await tx.orm.public.PricingPlanVersion.where({ companyId, planId, version: number }).first()
      : await this.repository.currentPlanVersion(tx, companyId, planId);
    if (!version) throw new NotFoundException('Published plan version not found');
    return version;
  }
  /** OD-104: (re)places a PENDING merchant's initial terms; the agreement revision moves on. */
  private async initialFor(
    tx: ParcelTransaction,
    merchant: { id: string; companyId: string; revision: number },
    terms: VersionTerms,
    actorId: string,
  ) {
    const version = await this.versions.proposeInitial(tx, merchant.companyId, merchant.id, terms, actorId);
    await this.bumpMerchant(tx, merchant);
    return version;
  }
  private async bumpMerchant(tx: ParcelTransaction, merchant: { id: string; companyId: string; revision: number }) {
    const bumped = await tx.orm.public.Merchant.where({
      companyId: merchant.companyId,
      id: merchant.id,
      revision: merchant.revision,
    }).update({ revision: merchant.revision + 1 });
    if (!bumped) throw new ConflictException('Record changed. Reload before retrying');
  }
  /** OD-104: a new merchant starts with the company default plan, accepted with its agreement. */
  async initialFromDefault(
    tx: ParcelTransaction,
    companyId: string,
    merchant: { id: string; currency: string; returnFeeMinor: bigint; returnFeePolicy: string },
    actorId: string,
  ) {
    const plan = await tx.orm.public.MerchantPlan.where({ companyId, isDefault: true, active: true }).first();
    if (!plan || plan.currency !== merchant.currency) return null;
    const planVersion = await this.planVersion(tx, companyId, plan.id);
    return this.versions.proposeInitial(tx, companyId, merchant.id, {
      planId: plan.id,
      planVersionId: planVersion.id,
      discountMinor: 0n,
      returnFeeMinor: merchant.returnFeeMinor,
      returnFeePolicy: merchant.returnFeePolicy,
      failureFeeMinor: 0n,
      effectiveOn: null,
      note: null,
    }, actorId);
  }

  private async termsFrom(
    tx: ParcelTransaction,
    companyId: string,
    currency: string,
    input: MerchantVersionInputDto | MerchantVersionEditDto,
  ) {
    const plan = await this.plan(tx, companyId, input.planId);
    if (!plan.active) throw new BadRequestException('An active commercial plan is required');
    if (plan.currency !== currency) throw new BadRequestException('Merchant and plan currencies must match');
    const planVersion = await this.planVersion(tx, companyId, plan.id, input.planVersion);
    return {
      planId: plan.id,
      planVersionId: planVersion.id,
      discountMinor: money(input.discountAmount, currency),
      returnFeeMinor: money(input.returnFee, currency),
      returnFeePolicy: input.returnFeePolicy,
      failureFeeMinor: money(input.failureFee, currency),
      effectiveOn: input.effectiveOn,
      note: input.note ?? null,
    };
  }
  private async companyVersion(tx: ParcelTransaction, companyId: string, id: string) {
    const version = await tx.orm.public.MerchantPricingVersion.where({ companyId, id }).first();
    if (!version) throw new NotFoundException('Merchant pricing version not found');
    return version;
  }
  /** Wire form with plan name, plan version number and the pinned fee rows. */
  async versionView(tx: ParcelTransaction, version: MerchantVersion, currency: string) {
    const plan = await tx.orm.public.MerchantPlan.where({ companyId: version.companyId, id: version.planId }).select('name').first();
    const planVersion = version.planVersionId
      ? await tx.orm.public.PricingPlanVersion.where({ companyId: version.companyId, id: version.planVersionId }).select('version').first()
      : null;
    const rows = version.planVersionId ? await this.repository.versionTariffs(tx, version.companyId, version.planVersionId) : [];
    const zones = rows.length
      ? await tx.orm.public.DeliveryZone.where({ companyId: version.companyId }).where((zone) => zone.id.in(rows.map((row) => row.zoneId))).select('id', 'name', 'city').all()
      : [];
    return {
      ...versionTermsWire(version, currency),
      planName: plan?.name ?? null,
      planVersion: planVersion?.version ?? null,
      tariffs: rows.map((row) => {
        const zone = zones.find((item) => item.id === row.zoneId);
        return {
          zoneId: row.zoneId,
          zoneName: zone?.name ?? null,
          city: zone?.city ?? null,
          fee: amount(row.feeMinor, currency),
          discount: amount(row.discountMinor, currency),
          promotionDiscount: amount(row.promotionDiscountMinor, currency),
          promotionLabel: row.promotionLabel,
        };
      }),
    };
  }
  /** Current, open and past pricing versions of one merchant (company or merchant view). */
  async versionHistory(tx: ParcelTransaction, companyId: string, merchantId: string) {
    const merchant = await this.merchant(tx, companyId, merchantId);
    await this.versions.expireDue(tx, companyId, merchantId);
    await this.versions.activateDue(tx, companyId, merchantId);
    const rows = await tx.orm.public.MerchantPricingVersion.where({ companyId, merchantId })
      .orderBy((row) => row.sequence.desc())
      .limit(50)
      .all();
    const current = rows.find((row) => row.status === 'ACTIVE') ?? null;
    const open = rows.find((row) => ['DRAFT', 'PENDING_MERCHANT', 'SCHEDULED'].includes(row.status)) ?? null;
    return {
      companyId,
      merchantId,
      currency: merchant.currency,
      current: current ? await this.versionView(tx, current, merchant.currency) : null,
      open: open ? await this.versionView(tx, open, merchant.currency) : null,
      history: rows.map((row) => versionTermsWire(row, merchant.currency)),
    };
  }
  merchantVersions(actor: TokenPayload, merchantId: string) {
    this.admin(actor);
    return this.repository.write(actor, 'read', (tx, companyId) => this.versionHistory(tx, companyId, merchantId));
  }
  /** Records due expiries in their own transaction so a refused request cannot undo them. */
  private expire(actor: TokenPayload) {
    return this.repository.write(actor, 'pricing.expire', (tx, companyId) => this.versions.expireDue(tx, companyId));
  }
  async createVersion(actor: TokenPayload, merchantId: string, input: MerchantVersionInputDto) {
    this.admin(actor);
    await this.expire(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const merchant = await this.merchant(tx, companyId, merchantId);
      const terms = await this.termsFrom(tx, companyId, merchant.currency, input);
      const version =
        merchant.activationStatus === 'PENDING'
          ? await this.initialFor(tx, merchant, { ...terms, effectiveOn: null }, actor.sub)
          : await this.versions.propose(tx, companyId, merchant.id, terms, actor.sub, input.submit === true);
      return { companyId, version: await this.versionView(tx, version, merchant.currency) };
    });
  }
  editVersion(actor: TokenPayload, versionId: string, input: MerchantVersionEditDto) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const version = await this.companyVersion(tx, companyId, versionId);
      const merchant = await this.merchant(tx, companyId, version.merchantId);
      const terms = await this.termsFrom(tx, companyId, merchant.currency, input);
      const updated = await this.versions.editDraft(tx, version, input.revision, terms, actor.sub);
      return { companyId, version: await this.versionView(tx, updated, merchant.currency) };
    });
  }
  async submitVersion(actor: TokenPayload, versionId: string, input: VersionRevisionDto) {
    this.admin(actor);
    await this.expire(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const version = await this.companyVersion(tx, companyId, versionId);
      const merchant = await this.merchant(tx, companyId, version.merchantId);
      const updated = await this.versions.submit(tx, version, input.revision, actor.sub);
      return { companyId, version: await this.versionView(tx, updated, merchant.currency) };
    });
  }
  async withdrawVersion(actor: TokenPayload, versionId: string, input: VersionRevisionDto) {
    this.admin(actor);
    await this.expire(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const version = await this.companyVersion(tx, companyId, versionId);
      const merchant = await this.merchant(tx, companyId, version.merchantId);
      const updated = await this.versions.withdraw(tx, version, input.revision, actor.sub);
      if (version.initial) await this.bumpMerchant(tx, merchant);
      return { companyId, version: await this.versionView(tx, updated, merchant.currency) };
    });
  }
  /** OD-108: one proposal per merchant whose terms are on an older version of the plan. */
  async proposePlanVersion(actor: TokenPayload, planId: string, input: PlanVersionProposalDto) {
    this.admin(actor);
    await this.expire(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const plan = await this.plan(tx, companyId, planId);
      if (!plan.active) throw new BadRequestException('An active commercial plan is required');
      const planVersion = await this.planVersion(tx, companyId, plan.id, input.version);
      return {
        companyId,
        planId: plan.id,
        planVersion: planVersion.version,
        ...(await this.versions.proposeForPlanVersion(tx, companyId, plan.id, planVersion.id, input.effectiveOn, input.note ?? null, actor.sub)),
      };
    });
  }
  planVersions(actor: TokenPayload, planId: string) {
    this.admin(actor);
    return this.repository.write(actor, 'read', async (tx, companyId) => {
      const plan = await this.plan(tx, companyId, planId);
      const rows = await tx.orm.public.PricingPlanVersion.where({ companyId, planId: plan.id })
        .orderBy((row) => row.version.desc())
        .limit(100)
        .all();
      return {
        companyId,
        planId: plan.id,
        items: rows.map((row) => ({ id: row.id, version: row.version, source: row.source, publishedAt: row.publishedAt.toString() })),
      };
    });
  }
  /** OD-104: at most one default plan per company; it must be active. */
  setDefaultPlan(actor: TokenPayload, planId: string, input: DefaultPlanDto) {
    this.admin(actor);
    return this.repository.write(actor, 'pricing.configure', async (tx, companyId) => {
      const plan = await this.plan(tx, companyId, planId);
      if (input.isDefault && !plan.active)
        throw new BadRequestException('An active commercial plan is required');
      if (input.isDefault)
        await tx.orm.public.MerchantPlan.where({ companyId, isDefault: true }).updateAll({ isDefault: false });
      await tx.orm.public.MerchantPlan.where({ companyId, id: plan.id }).update({ isDefault: input.isDefault });
      return { companyId, planId: plan.id, isDefault: input.isDefault };
    });
  }
}
