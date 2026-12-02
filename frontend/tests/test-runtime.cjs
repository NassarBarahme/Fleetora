function assertTestRuntime(platform = process.platform, version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  if (platform === 'win32' && major === 24 && minor < 20)
    throw new Error('Windows tests require Node 24.20.0 or newer in the 24.x line: older versions can abort during teardown (nodejs/node#61999).');
}
module.exports = { assertTestRuntime };
