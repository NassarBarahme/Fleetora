import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenPayload } from '../auth/token/token.payload.js';
import { MerchantPricingService } from './merchant-pricing.service.js';
import { MerchantPricingRepository } from './merchant-pricing.repository.js';
import { MerchantPricingVersions } from './merchant-pricing-versions.js';

describe('company pricing orchestration', () => {
  const actor: TokenPayload = {
    sub: 'actor',
    orgId: 'company-a',
    role: 'COMPANY_ADMIN',
    email: 'test@example.invalid',
  };
  const merchant = {
    id: 'merchant',
    companyId: 'company-a',
    planId: 'plan',
    currency: 'ILS',
    active: true,
    revision: 1,
    pricingDiscountMinor: 0n,
  };
  const zone = {
    id: 'zone',
    companyId: 'company-a',
    name: 'Configured neighborhood',
    city: 'Configured city',
    currency: 'ILS',
    baseFeeMinor: 1500n,
    active: true,
    revision: 1,
  };
  const plan = {
    id: 'plan',
    companyId: 'company-a',
    name: 'Configured contract',
    currency: 'ILS',
    active: true,
    revision: 1,
  };
  const repository = {
    write: vi.fn(
      async (
        _actor: unknown,
        _access: unknown,
        operation: (tx: object, company: string) => unknown,
      ) => operation({}, actor.orgId),
    ),
    readQuote: vi.fn(async (operation: (tx: object) => unknown) =>
      operation({}),
    ),
    lockCompany: vi.fn(async () => {}),
    merchant: vi.fn(async () => merchant),
    zone: vi.fn(async () => zone),
    plan: vi.fn(async () => plan),
    tariff: vi.fn(async () => null),
    assignPlan: vi.fn(),
    saveTariff: vi.fn(),
    // Phase 4: the fee row of the plan version the merchant version is pinned to.
    versionTariff: vi.fn(async (): Promise<VersionTariff | null> => zoneBase(1500n)),
  };
  // Phase 4 PR-3: the merchant version in force (resolved under the company lock).
  const versions = { inForce: vi.fn(async (): Promise<Terms | null> => terms), inForceAt: vi.fn() };
  type Terms = typeof terms & { planVersionId: string | null; returnFeeMinor: bigint | null; returnFeePolicy: string | null };
  type VersionTariff = Omit<ReturnType<typeof zoneBase>, 'promotionLabel'> & { promotionLabel: string | null };
  const terms = { id: 'terms', companyId: 'company-a', merchantId: 'merchant', planId: 'plan', status: 'ACTIVE', discountMinor: 0n, planVersionId: 'plan-v1' as string | null, returnFeeMinor: 1000n as bigint | null, returnFeePolicy: 'ON_MERCHANT_HANDOFF' as string | null, failureFeeMinor: 0n };
  function zoneBase(feeMinor: bigint) {
    return { companyId: 'company-a', versionId: 'plan-v1', zoneId: 'zone', feeSource: 'ZONE_BASE', feeMinor, discountMinor: 0n, promotionDiscountMinor: 0n, promotionLabel: null };
  }
  let service: MerchantPricingService;
  beforeEach(async () => {
    vi.clearAllMocks();
    repository.merchant.mockResolvedValue({ ...merchant });
    repository.zone.mockResolvedValue({ ...zone });
    repository.plan.mockResolvedValue({ ...plan });
    repository.tariff.mockResolvedValue(null);
    versions.inForce.mockResolvedValue({ ...terms });
    repository.versionTariff.mockResolvedValue(zoneBase(1500n));
    const module = await Test.createTestingModule({
      providers: [
        MerchantPricingService,
        { provide: MerchantPricingRepository, useValue: repository },
        { provide: MerchantPricingVersions, useValue: versions },
      ],
    }).compile();
    service = module.get(MerchantPricingService);
  });
  it('quotes final-inclusive amounts and preserves a typed immutable parcel snapshot', async () => {
    const result = await service.quote(actor.orgId, 'merchant', 'zone', '150');
    expect(result.preview).toMatchObject({
      finalCustomerAmount: '150.00',
      deliveryFee: '15.00',
      expectedMerchantProceeds: '135.00',
      currency: 'ILS',
    });
    expect(result.snapshot).toMatchObject({
      pricingMode: 'FINAL_INCLUSIVE',
      codMinor: 15000n,
      feePayer: 'MERCHANT',
      serviceFeeMinor: 0n,
      deliveryFeeMinor: 1500n,
    });
    expect(repository.lockCompany).toHaveBeenCalledWith(
      expect.anything(),
      'company-a',
    );
    expect(repository.merchant).toHaveBeenCalledWith(
      expect.anything(),
      'company-a',
      'merchant',
    );
    expect(repository.zone).toHaveBeenCalledWith(
      expect.anything(),
      'company-a',
      'zone',
    );
  });
  it('prices with the plan version the merchant version is pinned to and snapshots its return terms', async () => {
    versions.inForce.mockResolvedValue({ ...terms, discountMinor: 200n, planVersionId: 'plan-v7' });
    repository.versionTariff.mockResolvedValue({ ...zoneBase(2000n), feeSource: 'TARIFF', discountMinor: 300n, promotionDiscountMinor: 100n, promotionLabel: 'Launch' });
    const { preview, snapshot } = await service.quote(actor.orgId, 'merchant', 'zone', '150');
    expect(snapshot).toMatchObject({ baseDeliveryFeeMinor: 2000n, discountMinor: 500n, promotionDiscountMinor: 100n, deliveryFeeMinor: 1400n, merchantPricingVersionId: 'terms', pricingPlanVersionId: 'plan-v7', returnFeeMinor: 1000n, returnFeePolicy: 'ON_MERCHANT_HANDOFF' });
    expect(preview.promotionLabel).toBe('Launch');
    expect(repository.versionTariff).toHaveBeenCalledWith(expect.anything(), 'company-a', 'plan-v7', 'zone');
  });
  it('refuses to price without terms in force, with incomplete terms or outside the approved zones', async () => {
    versions.inForce.mockResolvedValueOnce(null);
    await expect(service.quote(actor.orgId, 'merchant', 'zone', '150')).rejects.toMatchObject({ status: 400 });
    versions.inForce.mockResolvedValueOnce({ ...terms, planVersionId: null });
    await expect(service.quote(actor.orgId, 'merchant', 'zone', '150')).rejects.toMatchObject({ status: 409 });
    repository.versionTariff.mockResolvedValueOnce(null);
    await expect(service.quote(actor.orgId, 'merchant', 'zone', '150')).rejects.toMatchObject({ status: 400, message: "The merchant's approved prices do not cover this delivery zone" });
  });
  it('represents a zero collection with a contractual merchant debt', async () => {
    expect(
      (await service.quote(actor.orgId, 'merchant', 'zone', '0')).preview
        .expectedMerchantProceeds,
    ).toBe('-15.00');
  });
  it.each(['PLATFORM_ADMIN', 'ACCOUNTANT', 'MERCHANT'] as const)(
    'rejects %s pricing management before persistence',
    async (role) => {
      expect(() =>
        service.preview(
          { ...actor, role },
          {
            merchantId: 'merchant',
            zoneId: 'zone',
            finalCustomerAmount: '150',
          },
        ),
      ).toThrow(expect.objectContaining({ status: 403 }));
      expect(repository.write).not.toHaveBeenCalled();
    },
  );
  it('rejects an absent trusted company context', async () => {
    await expect(
      service.quote('', 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('rejects a foreign merchant, zone or plan rather than using foreign pricing', async () => {
    repository.merchant.mockResolvedValueOnce({
      ...merchant,
      companyId: 'company-b',
    });
    await expect(
      service.quote(actor.orgId, 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 404 });
    repository.zone.mockResolvedValueOnce({ ...zone, companyId: 'company-b' });
    await expect(
      service.quote(actor.orgId, 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 404 });
    repository.plan.mockResolvedValueOnce({ ...plan, companyId: 'company-b' });
    await expect(
      service.quote(actor.orgId, 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 404 });
  });
  it('requires configured active commercial terms instead of a fake default price', async () => {
    repository.zone.mockResolvedValueOnce({ ...zone, active: false });
    await expect(
      service.quote(actor.orgId, 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 400 });
    repository.plan.mockResolvedValueOnce({ ...plan, active: false });
    await expect(
      service.quote(actor.orgId, 'merchant', 'zone', '150'),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('invalidates preview tokens after a fee revision and leaves the original snapshot intact', async () => {
    const before = await service.quote(actor.orgId, 'merchant', 'zone', '150');
    repository.zone.mockResolvedValue({
      ...zone,
      revision: 2,
      baseFeeMinor: 2000n,
    });
    // An accepted version pinned to the plan's next version with the new base fee.
    versions.inForce.mockResolvedValue({ ...terms, id: 'terms-2', planVersionId: 'plan-v2' });
    repository.versionTariff.mockResolvedValue({ ...zoneBase(2000n), versionId: 'plan-v2' });
    const after = await service.quote(actor.orgId, 'merchant', 'zone', '150');
    expect(before.preview.pricingVersion).not.toBe(
      after.preview.pricingVersion,
    );
    expect(before.snapshot.deliveryFeeMinor).toBe(1500n);
    expect(after.snapshot.deliveryFeeMinor).toBe(2000n);
    expect(
      (await service.quote(actor.orgId, 'merchant', 'zone', '0')).preview
        .pricingVersion,
    ).not.toBe(after.preview.pricingVersion);
  });
  it('rejects a cross-company plan assignment before an update', async () => {
    repository.plan.mockResolvedValueOnce({ ...plan, companyId: 'company-b' });
    await expect(
      service.assignPlan(actor, 'merchant', {
        planId: 'plan',
        revision: 1,
        discountAmount: '0',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(repository.assignPlan).not.toHaveBeenCalled();
  });
  it('rejects stale merchant assignment revisions', async () => {
    await expect(
      service.assignPlan(actor, 'merchant', {
        planId: 'plan',
        revision: 2,
        discountAmount: '0',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(repository.assignPlan).not.toHaveBeenCalled();
  });
  it('rejects an unlabeled promotion before a tariff write', async () => {
    await expect(
      service.saveTariff(actor, 'plan', 'zone', {
        revision: 1,
        fee: '15',
        discount: '0',
        promotionDiscount: '1',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(repository.saveTariff).not.toHaveBeenCalled();
  });
});
