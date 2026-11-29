import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  BulkAssignmentDto,
  DashboardQueryDto,
  ParcelListDto,
  StatusCountsQueryDto,
} from './parcel.dto.js';
import { parcelValidation } from './parcel-http.js';

const query = (value: object, metatype: new () => object = ParcelListDto) =>
  parcelValidation.transform(value, { type: 'query', metatype });
const body = (value: object) =>
  parcelValidation.transform(value, { type: 'body', metatype: BulkAssignmentDto });

describe('parcel list, counts and bulk assignment contracts', () => {
  it('parses comma or repeated status lists and rejects unknown statuses', async () => {
    expect((await query({ statuses: 'AT_WAREHOUSE,ASSIGNED' })).statuses).toEqual(['AT_WAREHOUSE', 'ASSIGNED']);
    expect((await query({ statuses: ['AT_WAREHOUSE', 'FAILED_DELIVERY'] })).statuses).toEqual(['AT_WAREHOUSE', 'FAILED_DELIVERY']);
    // Legacy statuses stay filterable so old data is reachable by deep link.
    expect((await query({ statuses: 'ON_HOLD' })).statuses).toEqual(['ON_HOLD']);
    await expect(query({ statuses: 'AT_WAREHOUSE,NOPE' })).rejects.toMatchObject({ status: 400 });
    await expect(query({ statuses: '' })).rejects.toMatchObject({ status: 400 });
    await expect(query({ statuses: Array(17).fill('CREATED').join(',') })).rejects.toMatchObject({ status: 400 });
  });
  it('accepts the list sort keys and the unassigned flag, rejecting others', async () => {
    for (const sort of ['createdAt', 'updatedAt', 'trackingNumber', 'scheduledAt', 'status', 'codMinor', 'city'])
      expect((await query({ sort })).sort).toBe(sort);
    expect((await query({})).sort).toBe('createdAt');
    await expect(query({ sort: 'recipientPhone' })).rejects.toMatchObject({ status: 400 });
    expect((await query({ unassigned: 'true' })).unassigned).toBe(true);
    await expect(query({ unassigned: 'yes' })).rejects.toMatchObject({ status: 400 });
  });
  it('status counts and dashboard accept the shared filters; dashboard adds importantOnly', async () => {
    const counts = await query({ search: 'abc', unassigned: 'true', from: '2026-11-29' }, StatusCountsQueryDto);
    expect(counts).toMatchObject({ search: 'abc', unassigned: true });
    await expect(query({ sort: 'status' }, StatusCountsQueryDto)).rejects.toMatchObject({ status: 400 });
    expect((await query({ importantOnly: 'true', statuses: 'FAILED_DELIVERY' }, DashboardQueryDto))).toMatchObject({ importantOnly: true, statuses: ['FAILED_DELIVERY'] });
  });
  it('bulk assignment needs a driver and 1-100 unique parcel revisions', async () => {
    const workerId = randomUUID();
    const items = [{ id: randomUUID(), revision: 3 }];
    expect(await body({ workerId, items, note: ' batch ' })).toMatchObject({ workerId, items, note: 'batch' });
    await expect(body({ workerId, items: [] })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId, items: Array.from({ length: 101 }, () => ({ id: randomUUID(), revision: 1 })) })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId: 'x', items })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId, items: [{ id: 'x', revision: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId, items: [{ id: randomUUID(), revision: 0 }] })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId, items: [{ id: randomUUID(), revision: 1, status: 'DELIVERED' }] })).rejects.toMatchObject({ status: 400 });
    await expect(body({ workerId, items, companyId: randomUUID() })).rejects.toMatchObject({ status: 400 });
    const id = randomUUID();
    await expect(body({ workerId, items: [{ id, revision: 1 }, { id, revision: 1 }] })).rejects.toMatchObject({ status: 400 });
  });
});
