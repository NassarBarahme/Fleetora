import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalizeLookupSearch } from '../parcels/lookup-search.js';

const source = fileURLToPath(new URL('../..', import.meta.url));
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** The Arabic marks the PostgreSQL search expressions strip; the same set as normalizeLookupSearch. */
const MARKS = ['\u0610-\u061a', '\u064b-\u065f', '\u0670', '\u06d6-\u06ed', '\u0640'].join('');

describe('Arabic search normalization in SQL', () => {
  it('uses, in every repository, the exact mark class of normalizeLookupSearch (a reordered range would strip every Arabic letter)', () => {
    const found: { file: string; chars: string }[] = [];
    for (const file of files(source)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/'\[([^'\]\n]*\u0640)\]', '', 'g'\)/g))
        found.push({ file: file.slice(source.length), chars: match[1] });
    }
    expect(found.length).toBeGreaterThan(5);
    for (const { file, chars } of found) expect({ file, chars }).toEqual({ file, chars: MARKS });
  });
  it('keeps letters and removes only marks in the TypeScript counterpart', () => {
    expect(normalizeLookupSearch('أَحْـمد')).toBe('احمد');
  });
});
