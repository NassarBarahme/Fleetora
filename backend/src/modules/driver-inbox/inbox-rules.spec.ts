import { describe, expect, it } from 'vitest';
import { inboxEventsFor } from './inbox-rules.js';

describe('OD-247 inbox rules', () => {
  it('a first assignment notifies the new driver only', () => {
    expect(inboxEventsFor({ fromStatus: 'AT_WAREHOUSE', toStatus: 'ASSIGNED', workerId: 'b', oldWorkerId: null, newWorkerId: 'b' })).toEqual([
      { workerId: 'b', type: 'PARCEL_ASSIGNED' },
    ]);
  });
  it('a reassignment notifies the old driver (away) and the new one (assigned)', () => {
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'ASSIGNED', workerId: 'b', oldWorkerId: 'a', newWorkerId: 'b' })).toEqual([
      { workerId: 'a', type: 'PARCEL_REASSIGNED_AWAY' },
      { workerId: 'b', type: 'PARCEL_ASSIGNED' },
    ]);
  });
  it('assigning the same driver again is not news', () => {
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'ASSIGNED', workerId: 'a', oldWorkerId: 'a', newWorkerId: 'a' })).toEqual([]);
  });
  it('back to the warehouse or into a return takes it away', () => {
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'AT_WAREHOUSE', workerId: 'a' })).toEqual([{ workerId: 'a', type: 'PARCEL_REASSIGNED_AWAY' }]);
    expect(inboxEventsFor({ fromStatus: 'FAILED_DELIVERY', toStatus: 'RETURN_IN_PROGRESS', workerId: 'a' })).toEqual([
      { workerId: 'a', type: 'PARCEL_REASSIGNED_AWAY' },
    ]);
  });
  it('a cancellation (or a merchant cancellation turned return) is PARCEL_CANCELLED', () => {
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'CANCELLED', workerId: 'a' })).toEqual([{ workerId: 'a', type: 'PARCEL_CANCELLED' }]);
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'RETURN_IN_PROGRESS', workerId: 'a', cancelled: true })).toEqual([
      { workerId: 'a', type: 'PARCEL_CANCELLED' },
    ]);
  });
  it('a pickup received into a driver\'s hands is an assignment', () => {
    expect(inboxEventsFor({ fromStatus: 'CREATED', toStatus: 'RECEIVED_FROM_MERCHANT', workerId: 'a', oldWorkerId: null, newWorkerId: 'a' })).toEqual([
      { workerId: 'a', type: 'PARCEL_ASSIGNED' },
    ]);
  });
  it('delivering, a driver\'s own action, an unassigned parcel and status steps on the way are silent', () => {
    expect(inboxEventsFor({ fromStatus: 'OUT_FOR_DELIVERY', toStatus: 'DELIVERED', workerId: 'a' })).toEqual([]);
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'OUT_FOR_DELIVERY', workerId: 'a' })).toEqual([]);
    expect(inboxEventsFor({ fromStatus: 'ASSIGNED', toStatus: 'AT_WAREHOUSE', workerId: 'a', byDriver: true })).toEqual([]);
    expect(inboxEventsFor({ fromStatus: 'CREATED', toStatus: 'CANCELLED', workerId: null })).toEqual([]);
    expect(inboxEventsFor({ fromStatus: 'AT_WAREHOUSE', toStatus: 'RETURN_IN_PROGRESS', workerId: 'a' })).toEqual([]);
  });
});
