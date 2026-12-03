const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

// These specs exercise external-package mocks, which a mismatched Vite root
// used to bypass silently on a lowercase Windows drive.
const backend = path.resolve(__dirname, '..');
const letter = process.platform === 'win32' ? backend[0] : 'C';
for (const drive of [letter.toUpperCase(), letter.toLowerCase()]) {
  test(`backend package mocks work from ${drive}:`, { skip: process.platform !== 'win32' }, () => {
    const root = backend.replace(/^[a-z]:/i, `${drive}:`);
    const result = spawnSync(process.execPath, [
      '--input-type=module', '-e',
      `process.chdir(${JSON.stringify(root)}); process.argv.splice(1, 0, 'test/run-vitest.cjs'); await import('./test/run-vitest.cjs');`,
      '--', 'run', 'src/modules/merchant-access/merchant-access.service.spec.ts',
      'src/modules/auth/auth.signin.spec.ts',
    ], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /47 passed/);
  });
}
