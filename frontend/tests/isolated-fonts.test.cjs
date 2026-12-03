const { test } = process.getBuiltinModule('node:test');
const assert = process.getBuiltinModule('node:assert/strict');
const fs = process.getBuiltinModule('node:fs');
const os = process.getBuiltinModule('node:os');
const path = process.getBuiltinModule('node:path');
const { createHash } = process.getBuiltinModule('node:crypto');
const load = process.getBuiltinModule('node:module').createRequire(__filename);
const { serveIsolatedFonts } = load('./isolated-fonts.cjs');

test('isolated font responses serve the real pinned font bytes without Google requests', async () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'fleetora-fonts-'));
  let fonts;
  try {
    fonts = await serveIsolatedFonts(target);
    const responses = load(fonts.mockFile);
    const manifest = load('./fixtures/fonts/manifest.json');
    assert.equal(Object.keys(responses).length, 2);
    for (const [url, entry] of Object.entries(manifest)) {
      assert.ok(responses[url].includes(entry.family));
      for (const file of entry.files) {
        const fontUrl = `${fonts.origin}/${file.name}`;
        assert.ok(responses[url].includes(fontUrl));
        const bytes = Buffer.from(await (await fetch(fontUrl)).arrayBuffer());
        assert.equal(bytes.subarray(0, 4).toString(), 'wOF2');
        assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
      }
    }
    assert.equal((await fetch(`${fonts.origin}/manifest.json`)).status, 404);
  } finally {
    await fonts?.close();
    assert.equal(path.dirname(target), os.tmpdir());
    fs.rmSync(target, { recursive: true, force: true });
  }
});
