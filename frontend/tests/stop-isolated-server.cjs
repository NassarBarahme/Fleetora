const { execFile } = process.getBuiltinModule('node:child_process');
const { once } = process.getBuiltinModule('node:events');
const { promisify } = process.getBuiltinModule('node:util');

async function stopOwnedServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  if (process.platform === 'win32') {
    // Only the PID returned by our fork is eligible. Killing its tree before
    // the parent exits also releases Turbopack/PostCSS worker descendants.
    await promisify(execFile)('taskkill', ['/PID', String(server.pid), '/T', '/F'], { windowsHide: true });
  } else {
    server.send('stop');
  }
  await exited;
}
module.exports = { stopOwnedServer };
