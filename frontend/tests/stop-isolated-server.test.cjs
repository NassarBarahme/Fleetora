const { test } = process.getBuiltinModule('node:test');
const assert = process.getBuiltinModule('node:assert/strict');
const { fork } = process.getBuiltinModule('node:child_process');
const { once } = process.getBuiltinModule('node:events');
const { stopOwnedServer } = process.getBuiltinModule('node:module').createRequire(__filename)('./stop-isolated-server.cjs');

test('Windows isolated teardown stops the owned process and its worker', { skip: process.platform !== 'win32' }, async () => {
  const child = fork('-e', [
    `const {spawn}=require('node:child_process');
     const worker=spawn(process.execPath,['-e','process.on("message",()=>{})'],{stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
     worker.on('spawn',()=>process.send(worker.pid));`,
  ], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  const [workerPid] = await once(child, 'message');
  try {
    await stopOwnedServer(child);
    assert.notEqual(child.exitCode, null);
    assert.throws(() => process.kill(workerPid, 0), { code: 'ESRCH' });
  } finally {
    if (child.exitCode === null) child.kill();
    try { process.kill(workerPid); } catch { /* Already stopped. */ }
  }
});
