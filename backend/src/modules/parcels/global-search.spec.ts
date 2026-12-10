import { describe, expect, it } from 'vitest';
import { parseGlobalSearch, GLOBAL_SEARCH_LIMIT } from './global-search.js';
import { SearchLimiter } from './global-search.limiter.js';

describe('global search term (OD-220)', () => {
  it('is empty below two characters, so nothing is scanned', () => {
    expect(parseGlobalSearch('')).toBeNull();
    expect(parseGlobalSearch('  a ')).toBeNull();
    expect(parseGlobalSearch('ا')).toBeNull();
  });

  it('folds Arabic letters like the other lookups and keeps one space between words', () => {
    expect(parseGlobalSearch('  أحمد   سالم ')?.term).toBe('احمد سالم');
    expect(parseGlobalSearch('ُمُنى')?.term).toBe('مني');
  });

  it('reads Arabic-Indic and Persian digits as Latin digits for tracking numbers and phones', () => {
    const arabic = parseGlobalSearch('٠٥٩٩ ١٠٠ ٢٠١');
    expect(arabic?.phone).toBe('599100201');
    expect(arabic?.tracking).toBe('0599100201');
    expect(parseGlobalSearch('۰۵۹۹۱۰۰۲۰۱')?.phone).toBe('599100201');
  });

  it('matches a phone only when at least three digits were typed and drops a leading zero', () => {
    expect(parseGlobalSearch('+970 599 100 201')?.phone).toBe('970599100201');
    expect(parseGlobalSearch('05')?.phone).toBe('');
    expect(parseGlobalSearch('mona')?.phone).toBe('');
  });

  it('escapes LIKE wildcards in the tracking pattern', () => {
    expect(parseGlobalSearch('50%_')?.trackingPattern).toBe('%50\\%\\_%');
  });

  it('shows at most five rows per group', () => {
    expect(GLOBAL_SEARCH_LIMIT).toBe(5);
  });
});

describe('global search rate limit (OD-220)', () => {
  it('allows 120 searches a minute per user, then refuses with a wait time, and resets', () => {
    let now = 1_000;
    const limiter = new SearchLimiter(() => now);
    for (let i = 0; i < 120; i++) expect(limiter.consume('user-a').allowed).toBe(true);
    const refused = limiter.consume('user-a');
    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 60 });
    expect(limiter.consume('user-b').allowed).toBe(true);
    now += 60_000;
    expect(limiter.consume('user-a').allowed).toBe(true);
  });
});
