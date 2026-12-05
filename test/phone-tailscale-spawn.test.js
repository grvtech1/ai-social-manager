// 4 Dec 18:45 IST the app crashed ("crashed: uncaught exception", spawn UNKNOWN at src/web/phone.js): the installed
// Tailscale path was missing (ENOENT), the retry with the bare name threw at once instead of calling back, and that
// throw inside a callback took the whole server down. A program that cannot be started is "not found", never a crash.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import './helpers.js';

const { runTailscale } = await import('../src/web/phone.js');
const MISSING = path.join(os.tmpdir(), 'no-such-folder-asm', 'tailscale.exe');
const THROWS_AT_ONCE = 'tail\0scale'; // execFile throws synchronously on a NUL in the file name

test('the retry after a missing program cannot crash the app when the next one throws at once', async () => {
  const crashes = [];
  const onUncaught = (err) => crashes.push(err);
  process.on('uncaughtException', onUncaught);
  try {
    const r = await runTailscale(['status', '--json'], 2000, [MISSING, THROWS_AT_ONCE]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(crashes, [], 'no uncaught exception');
    assert.equal(r.found, false);
    assert.match(r.error, /could not start/i);
  } finally {
    process.off('uncaughtException', onUncaught);
  }
});

test('a program that throws at once ends the search (no fall-through to the next name), and a missing list is "not found"', async () => {
  const r = await runTailscale(['version'], 2000, [THROWS_AT_ONCE, process.execPath]);
  assert.equal(r.found, false, 'the next candidate (a real program) is not tried after a start failure');
  assert.match(r.error, /could not start/i);
  assert.deepEqual(await runTailscale(['version'], 2000, []), { found: false });
});
