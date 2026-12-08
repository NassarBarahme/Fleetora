import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  DRIVER_FAILURE_REASONS,
  DriverDeliveredDto,
  DriverFailedDto,
  DriverStartDeliveryDto,
} from './driver-parcel.dto.js';

const errors = <T extends object>(type: new () => T, body: object) =>
  validateSync(plainToInstance(type, body), { whitelist: true });

describe('Driver API v1 PR-3 action bodies (DRIVER_API_V1 §3.3, OD-120)', () => {
  it('requires a positive integer revision on every action', () => {
    for (const type of [DriverStartDeliveryDto, DriverDeliveredDto])
      for (const revision of [undefined, 0, -1, 1.5, '1'])
        expect(errors(type, { revision })).not.toHaveLength(0);
    expect(errors(DriverStartDeliveryDto, { revision: 1 })).toHaveLength(0);
  });

  it('accepts the nine OD-120 reasons and nothing else', () => {
    expect(DRIVER_FAILURE_REASONS).toHaveLength(9);
    for (const reason of DRIVER_FAILURE_REASONS.filter((r) => r !== 'OTHER'))
      expect(errors(DriverFailedDto, { revision: 1, reason })).toHaveLength(0);
    for (const reason of [undefined, '', 'UNREACHABLE', 'other', 'RETURN'])
      expect(errors(DriverFailedDto, { revision: 1, reason })).not.toHaveLength(0);
  });

  it('OTHER needs a non-blank note; notes are trimmed and at most 1000 characters', () => {
    for (const note of [undefined, '', '   '])
      expect(errors(DriverFailedDto, { revision: 1, reason: 'OTHER', note })).not.toHaveLength(0);
    expect(errors(DriverFailedDto, { revision: 1, reason: 'OTHER', note: ' Gate locked ' })).toHaveLength(0);
    expect(plainToInstance(DriverFailedDto, { revision: 1, reason: 'OTHER', note: ' Gate locked ' }).note).toBe('Gate locked');
    expect(errors(DriverFailedDto, { revision: 1, reason: 'DAMAGED', note: '' })).toHaveLength(0);
    expect(errors(DriverFailedDto, { revision: 1, reason: 'DAMAGED', note: 'x'.repeat(1001) })).not.toHaveLength(0);
    expect(errors(DriverDeliveredDto, { revision: 1, note: 'x'.repeat(1001) })).not.toHaveLength(0);
    expect(errors(DriverDeliveredDto, { revision: 1, note: 'x'.repeat(1000) })).toHaveLength(0);
  });
});
