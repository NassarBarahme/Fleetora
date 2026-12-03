import { BadRequestException, ConflictException, type ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from '../../common/exceptions-filter/http-exception.filter.js';
import {
  MERCHANT_PLAN_LIMIT_MESSAGE,
  PLAN_LIMIT_OF,
  PLAN_LIMIT_REACHED,
  PlanLimitReachedException,
} from './company-access.gate.js';

function render(exception: ConflictException | BadRequestException) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0], body: json.mock.calls[0][0] as Record<string, unknown> };
}

describe('OD-87..OD-92 plan limit contract', () => {
  it('OD-87/OD-88: maps only creation operations to the limit they consume', () => {
    expect(PLAN_LIMIT_OF).toEqual({
      'parcel.create': 'maxParcelsPerMonth',
      'merchant.create': 'maxMerchants',
      'driver.create': 'maxDrivers',
      'staff.invite': 'maxStaffUsers',
      'staff.accept': 'maxStaffUsers',
    });
    for (const operation of ['driver.activate', 'write.other', 'inflight', 'read'] as const)
      expect(PLAN_LIMIT_OF[operation]).toBeUndefined();
  });

  it('OD-90: company users get 409, a stable code, details and a message with current/max', () => {
    const { status, body } = render(new PlanLimitReachedException('maxDrivers', 5, 5, 'company'));
    expect(status).toEqual([409]);
    expect(body).toMatchObject({ success: false, data: null, code: PLAN_LIMIT_REACHED, details: { limit: 'maxDrivers', used: 5, max: 5 } });
    expect(body.message).toContain('drivers (5 of 5)');
  });

  it('OD-91: merchant users get the generic message with no numbers and no details', () => {
    const { status, body } = render(new PlanLimitReachedException('maxParcelsPerMonth', 120, 120, 'merchant'));
    expect(status).toEqual([409]);
    expect(body).toMatchObject({ code: PLAN_LIMIT_REACHED, message: MERCHANT_PLAN_LIMIT_MESSAGE });
    expect(body).not.toHaveProperty('details');
    expect(JSON.stringify(body)).not.toContain('120');
  });

  it('OD-90: other exceptions keep their response unchanged (no code or details keys)', () => {
    const { body } = render(new BadRequestException('Invalid input'));
    expect(Object.keys(body).sort()).toEqual(['data', 'message', 'success', 'timestamp']);
  });
});
