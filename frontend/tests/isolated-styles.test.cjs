const { test } = process.getBuiltinModule('node:test');
const assert = process.getBuiltinModule('node:assert/strict');
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const os = process.getBuiltinModule('node:os');
const load = process.getBuiltinModule('node:module').createRequire(__filename);
const { prepareIsolatedStyles } = load('./isolated-styles.cjs');

test('isolated CSS includes app classes and excludes dependency and compiler output classes', async () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'fleetora-styles-'));
  try {
    fs.mkdirSync(path.join(target, 'app'));
    fs.mkdirSync(path.join(target, '.next'));
    fs.writeFileSync(path.join(target, 'app/globals.css'), '@import "tailwindcss";');
    fs.writeFileSync(path.join(target, 'app/page.tsx'), '<div className="bg-red-500" />');
    fs.writeFileSync(path.join(target, '.next/output.js'), 'bg-blue-500');
    fs.symlinkSync(path.dirname(load.resolve('tailwindcss/package.json')) + '/..', path.join(target, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    prepareIsolatedStyles(target);
    const postcss = load('postcss');
    const tailwind = load('@tailwindcss/postcss');
    const file = path.join(target, 'app/globals.css');
    const result = await postcss([tailwind({ base: target })]).process(fs.readFileSync(file, 'utf8'), { from: file });
    assert.match(result.css, /\.bg-red-500/);
    assert.doesNotMatch(result.css, /\.bg-blue-500/);
  } finally {
    // The directory was created by this test under the OS temp directory.
    assert.equal(path.dirname(target), os.tmpdir());
    fs.rmSync(target, { recursive: true, force: true });
  }
});
