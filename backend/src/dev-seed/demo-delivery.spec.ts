import { describe, expect, it } from 'vitest';
import { money } from '../modules/parcels/parcel-domain.js';
import { demoDelivery } from './demo-seeder.js';

/** OD-159: the dev seed's delivery with STAFF_COD_DELIVERY_ENFORCED on and off. */
describe('demoDelivery (OD-159)', () => {
  const customerPays = {
    codMinor: 10000n, deliveryFeeMinor: 1500n, serviceFeeMinor: 200n,
    feePayer: 'CUSTOMER', pricingMode: 'LEGACY', currency: 'ILS',
  };

  it('flag off: operations delivers without a collection (deliver, then collect)', () => {
    expect(demoDelivery(customerPays, false)).toEqual({ by: 'operations', input: { outcome: 'DELIVERED' } });
  });

  it('flag on with an amount to collect: the admin delivers with the exact CASH total', () => {
    const delivery = demoDelivery(customerPays, true);
    expect(delivery.by).toBe('admin');
    expect(delivery.input).toMatchObject({ outcome: 'DELIVERED', amount: '117.00', currency: 'ILS', method: 'CASH' });
    expect(money(delivery.input.amount!, 'ILS')).toBe(11700n);
    expect(delivery.input.idempotencyKey).toMatch(/^[a-zA-Z0-9_-]{16,100}$/);
  });

  it('JOD keeps three decimals', () => {
    const delivery = demoDelivery({ ...customerPays, codMinor: 5250n, deliveryFeeMinor: 0n, serviceFeeMinor: 0n, currency: 'JOD' }, true);
    expect(delivery.input).toMatchObject({ amount: '5.250', currency: 'JOD' });
  });
});
