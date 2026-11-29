import { describe, expect, it } from 'vitest';
import { bootstrapEmail } from './platform-policy.js';

describe('OD-15 platform identity policy', () => {
  it('requires and normalizes a bootstrap email without accepting password arguments', () => {
    expect(bootstrapEmail(['--email', 'Owner@Example.invalid'], {})).toBe(
      'owner@example.invalid',
    );
    expect(
      bootstrapEmail([], {
        FLEETORA_PLATFORM_BOOTSTRAP_EMAIL: 'owner@example.invalid',
      }),
    ).toBe('owner@example.invalid');
    expect(() => bootstrapEmail([], {})).toThrow();
    expect(() => bootstrapEmail(['--password', 'secret'], {})).toThrow();
  });
});
