const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const http = process.getBuiltinModule('node:http');
const { createHash } = process.getBuiltinModule('node:crypto');
const load = process.getBuiltinModule('node:module').createRequire(__filename);

/** Real font fixtures remove an external network dependency from isolated QA. */
async function serveIsolatedFonts(target) {
  const root = path.join(__dirname, 'fixtures/fonts');
  const manifest = load('./fixtures/fonts/manifest.json');
  const files = new Map();
  for (const entry of Object.values(manifest)) for (const file of entry.files) {
    const bytes = fs.readFileSync(path.join(root, file.name));
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
      throw new Error(`Isolated font checksum mismatch: ${file.name}`);
    files.set(`/${file.name}`, bytes);
  }
  const server = http.createServer((request, response) => {
    const bytes = files.get(request.url);
    if (!bytes || request.method !== 'GET') return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'font/woff2', 'Content-Length': bytes.length });
    response.end(bytes);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No isolated font address');
  const origin = `http://127.0.0.1:${address.port}`;
  const close = async () => {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  };
  const mockFile = path.join(target, 'font-responses.cjs');
  try {
    const responses = Object.fromEntries(Object.entries(manifest).map(([url, entry]) => [url, entry.css.replaceAll('FONT_FIXTURE_ORIGIN', origin)]));
    fs.writeFileSync(mockFile, `module.exports = ${JSON.stringify(responses)};\n`, { flag: 'wx' });
  } catch (error) {
    await close();
    throw error;
  }
  return { origin, mockFile, close };
}
module.exports = { serveIsolatedFonts };
