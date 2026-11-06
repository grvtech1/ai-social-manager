// lock-status.mjs [--json] - who holds the render lock, who is waiting, how long. Read-only; prints what to do about a dead owner. Exit 0 free, 1 busy.
// --json: one line of JSON { state: free|held|stale|legacy-held, boot, holder: {..., alive, stale, reason}, fx, queue: [{..., alive, stale, reason}] }, then the RESULT line (F5).
import { lockSnapshot } from './lib/queue.mjs';
import { runMain, EngineError } from './lib/result.mjs';

const age = (s) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);

function printText(s) {
  const h = s.holder;
  console.log(`lock    ${s.lockDir}: ${h ? `HELD by "${h.text}" for ${age(h.ageS)}${
    h.pid ? (h.alive ? (h.stale ? ` (process alive, but STALE: ${h.reason}; the next in the queue clears it automatically)` : ' (process alive)') : ' (PROCESS DEAD: the next in the queue clears it automatically)')
      : (h.stale ? ` (no pid, but STALE: ${h.reason}; the next in the queue clears it automatically)` : ' (no pid: old-style lock, never cleared automatically; if you know it is dead, remove the folder yourself)')}` : 'free'}`);
  console.log(`fx lock ${s.fxFile}: ${s.fx ? 'HELD (the effects workflow; renders wait for it, never touch it)' : 'free'}`);
  console.log(`queue   ${s.queueDir}: ${s.queue.length ? '' : 'empty'}`);
  s.queue.forEach((t, i) => console.log(`  ${i + 1}. pid ${t.pid} ${t.alive ? (t.stale ? 'STALE' : 'alive') : 'DEAD'}  waiting ${age(t.waitedS)}  ${t.owner}${t.stale && t.alive ? `  (${t.reason})` : ''}`));
}

if (process.argv.includes('--json')) {
  await runMain('lock-status', async () => {
    const s = lockSnapshot();
    console.log(JSON.stringify(s));
    const brief = { state: s.state, fx: s.fx, queueLength: s.queue.length, holder: s.holder && { pid: s.holder.pid, alive: s.holder.alive, stale: s.holder.stale, reason: s.holder.reason } };
    if (s.holder || s.fx) throw new EngineError('engine_busy', s.holder ? `the render lock is ${s.state} (${s.holder.reason})` : 'the effects lock fx-test.lock is held', brief);
    return brief;
  }, { exit: { engine_busy: 1 } });                                       // a query: 0 free, 1 otherwise, as before (a render that waits too long exits 75)
} else {
  const s = lockSnapshot();
  printText(s);
  process.exit(s.holder || s.fx ? 1 : 0);
}
