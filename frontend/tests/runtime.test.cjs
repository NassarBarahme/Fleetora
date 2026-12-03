const { test } = process.getBuiltinModule('node:test');
const assert = process.getBuiltinModule('node:assert/strict');
const { assertTestRuntime } = process.getBuiltinModule('node:module').createRequire(__filename)('./test-runtime.cjs');

test('rejects Windows Node 24 before the upstream teardown fix', () => {
  for (const version of ['24.0.0', '24.19.0'])
    assert.throws(() => assertTestRuntime('win32', version), /Node 24\.20\.0.*61999/);
});
test('accepts the fixed Windows runtime and leaves other platforms alone', () => {
  assert.doesNotThrow(() => assertTestRuntime('win32', '24.20.0'));
  assert.doesNotThrow(() => assertTestRuntime('win32', '24.21.0'));
  assert.doesNotThrow(() => assertTestRuntime('linux', '24.19.0'));
});
