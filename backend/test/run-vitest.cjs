const { realpathSync } = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Vite and Node must key external modules by the same path. On Windows,
// realpath uses the filesystem's drive casing; resolving only config.root is
// too late because Vitest captures cwd while its modules are imported.
const root = realpathSync.native(path.resolve(__dirname, '..'));
const entry = realpathSync.native(path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs'));
const child = spawn(process.execPath, [entry, ...process.argv.slice(2)], {
  cwd: root, stdio: 'inherit', windowsHide: true,
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
