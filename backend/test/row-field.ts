/**
 * Reads a field of a wire-shaped row. wire() returns Record<string, unknown>, and spreading
 * it into an object literal drops the index signature, so fields such as `id` exist at
 * runtime but not in the inferred type. A missing field fails the test instead of reading
 * as undefined (which would let `not.toContain` style assertions pass vacuously).
 */
export function rowField(row: object, key: string): unknown {
  if (!Object.hasOwn(row, key)) throw new Error(`Expected row field "${key}"`);
  return new Map<string, unknown>(Object.entries(row)).get(key);
}

export function rowId(row: object): string {
  const id = rowField(row, 'id');
  if (typeof id !== 'string') throw new Error('Expected a string row id');
  return id;
}
