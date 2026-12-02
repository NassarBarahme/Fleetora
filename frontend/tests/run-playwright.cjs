const load = process.getBuiltinModule('node:module').createRequire(__filename);
load('./test-runtime.cjs').assertTestRuntime();
const path = process.getBuiltinModule('node:path');
load(path.join(path.dirname(load.resolve('playwright/package.json')), 'cli.js'));
