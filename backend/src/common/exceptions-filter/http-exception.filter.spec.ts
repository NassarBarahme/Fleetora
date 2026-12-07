import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from './http-exception.filter.js';

function capture(exception: HttpException) {
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  const body = response.json.mock.calls[0]?.[0] as Record<string, unknown>;
  return { response, body };
}

describe('HttpExceptionFilter error envelope', () => {
  it('keeps the existing envelope unchanged when no optional field is supplied', () => {
    const { response, body } = capture(new ForbiddenException('Nope'));
    expect(response.status).toHaveBeenCalledWith(403);
    expect(Object.keys(body).sort()).toEqual(['data', 'message', 'success', 'timestamp']);
    expect(body).toMatchObject({ success: false, data: null, message: 'Nope' });
    expect(response.setHeader).not.toHaveBeenCalled();
  });

  it('passes through a machine-readable code', () => {
    const { body } = capture(new ForbiddenException({ message: 'Driver account required', code: 'DRIVER_REQUIRED' }));
    expect(body).toMatchObject({ success: false, message: 'Driver account required', code: 'DRIVER_REQUIRED' });
  });

  it('drops non-string codes and never echoes other exception fields', () => {
    for (const code of [42, null, { nested: true }]) {
      const { body } = capture(new BadRequestException({ message: 'Bad', code, secret: 'leak', statusCode: 400 }));
      expect(body).not.toHaveProperty('code');
      expect(body).not.toHaveProperty('secret');
      expect(body).not.toHaveProperty('statusCode');
    }
  });

  it('exposes retryAfterSeconds and the Retry-After header on 429', () => {
    const { response, body } = capture(
      new HttpException({ message: 'Too many sign-in attempts', retryAfterSeconds: 37, code: 'RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS),
    );
    expect(response.status).toHaveBeenCalledWith(429);
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '37');
    expect(body).toMatchObject({ message: 'Too many sign-in attempts', retryAfterSeconds: 37, code: 'RATE_LIMITED' });
  });

  it('ignores invalid retry values and never sets Retry-After outside 429', () => {
    for (const retryAfterSeconds of [0, -1, 1.5, Number.NaN, '30', 86_401]) {
      const { response, body } = capture(new HttpException({ message: 'Slow down', retryAfterSeconds }, 429));
      expect(body).not.toHaveProperty('retryAfterSeconds');
      expect(response.setHeader).not.toHaveBeenCalled();
    }
    const { response, body } = capture(new BadRequestException({ message: 'Bad', retryAfterSeconds: 5 }));
    expect(body).not.toHaveProperty('retryAfterSeconds');
    expect(response.setHeader).not.toHaveBeenCalled();
  });
});
