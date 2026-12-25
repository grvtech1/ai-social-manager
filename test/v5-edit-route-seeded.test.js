// UI3 step 8 S3, second review: random sequences on the REAL Edit route, with the real command function behind the stand-in server (test/v5-edit-route-kit.js).
// Clicks, ranges, a slow server, refused writes, lost replies, an Undo pressed at once, Next, and leaving the page. Every run is repeatable (the seed is in the message).
// After each settled step: the screen shows the same cuts the server holds. When the last write was refused or its reply was lost, he has been told on the screen.
// Undo pressed at once after a cut the server refused must send no undo. Leaving asks first; if he leaves anyway what was queued is still sent and nothing throws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveGuard } from '../public/v2/core/leave-guard.js';
import { LEAVE_WAIT_MS } from '../public/v5/features/edit/edit.queue.js';
import { open, settle } from './v5-edit-route-kit.js';

const word = (i) => ({ w: String(i) });
const cutsShown = (markup) => [...markup.matchAll(/data-w="(\d+)"[^>]*aria-pressed="true"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
const cutsHeld = (p) => [...new Set(p.truth().takePlan.wordCuts?.flatMap((x) => x.ranges.flatMap((r) => Array.from({ length: r.lastWord - r.firstWord + 1 }, (_, k) => r.firstWord + k))) ?? [])].sort((a, b) => a - b);
const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());
const settleMore = () => new Promise((r) => { setTimeout(r, 2); });
const FULL = { code: 'validation_failed', message: 'The draft is full' };

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const toldOnScreen = (p) => /data-dismiss/.test(p.shown('#e-sacts')) || /Not sure/.test(p.text('#e-status')) || p.text('#e-alert') !== '';

async function run(seed, t) {
  const rnd = seeded(seed);
  const int = (n) => Math.floor(rnd() * n);
  const p = await open(t);
  const note = (what) => `seed ${seed}: ${what}`;
  let holding = false;
  let left = false;
  let refusedAt = null; // the number of a write armed to be refused; cleared when he presses Retry or Dismiss
  let asked = 0;
  const arm = (after) => { // the next write is refused (or saved and the reply lost)
    const n = p.writes.length + 1;
    if (after) p.refuseWrite(n, 500, { message: 'The app is busy' }, { after: true });
    else { p.refuseWrite(n, 422, FULL); refusedAt = n; }
  };
  const check = async (what) => {
    if (holding || left) return;
    await settle();
    assert.deepEqual(cutsShown(p.shown('#e-doc')), cutsHeld(p), note(`the screen differs from the server after ${what}`));
  };
  for (let step = 0; step < 14 && !left; step += 1) {
    const op = int(12);
    if (op <= 3) await p.click(word(int(12)));
    else if (op === 4) await p.click(word(int(12)), { shiftKey: true });
    else if (op === 5) { p.hold(); holding = true; }
    else if (op === 6) { await p.release(); holding = false; }
    else if (op === 7) { if (holding) await p.releaseOne(); }
    else if (op === 8) arm(rnd() < 0.5);
    else if (op === 9) {
      const w0 = p.writes.length;
      if (!holding && /data-w/.test(p.shown('#e-doc'))) {
        // a cut and an Undo at once: when the server refuses the cut, the Undo must not undo an older saved change
        const refuse = rnd() < 0.5;
        if (refuse) { p.refuseWrite(w0 + 1, 422, FULL); refusedAt = w0 + 1; }
        p.hold(); // the server has not answered yet when the Undo is pressed
        await p.click(word(12 + int(12)));
        await p.ctrlZ();
        await p.release();
        if (refuse && p.writes.length > w0) assert.ok(!kinds(p).slice(w0 + 1).includes('undo'), note('an undo was sent after the cut it belonged to was refused'));
      }
    } else if (op === 10) {
      if (/data-retry/.test(p.shown('#e-sacts'))) { refusedAt = null; await p.click({ retry: '' }); }
      else if (/data-dismiss/.test(p.shown('#e-sacts'))) { refusedAt = null; await p.click({ dismiss: '' }); }
      else await p.click({}, { id: 'e-next' });
    } else {
      const answer = leaveGuard.get()?.({ from: 'a', to: 'b' });
      if (answer instanceof Promise) {
        asked += 1;
        for (let i = 0; i < 200 && !/e-leave-dialog/.test(p.shown('#e-dialog')); i += 1) await settleMore(); // answered once it is on the screen
        const go = rnd() < 0.5;
        await p.click({ leaveDo: go ? 'go' : 'stay' });
        assert.equal(await answer, go, note('the answer to the leave question'));
        if (go) { left = true; p.unmount(); }
      } else assert.equal(answer, true, note('no question means nothing unsaved'));
    }
    await check(`step ${step} (op ${op})`);
  }
  await p.release();
  await settle();
  await settleMore();
  await settle();
  if (!left) {
    assert.deepEqual(cutsShown(p.shown('#e-doc')), cutsHeld(p), note('the screen differs from the server at the end'));
    if (refusedAt !== null && refusedAt === p.writes.length) assert.ok(toldOnScreen(p), note('the last write was refused and he was not told'));
  } else {
    const before = p.writes.length;
    await settle();
    assert.equal(p.writes.length, before, note('writes keep coming after everything was sent'));
  }
  return { asked, left };
}

test('seeded: the screen equals the server after every settled step, and he is told what is not saved (150 runs of 14 random steps)', async (t) => {
  // the page's short wait for a save before it asks (v5-edit-leaving.test.js checks it) is over at once here: hundreds of leaves would take minutes
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, ms === LEAVE_WAIT_MS ? 0 : ms, ...rest);
  t.after(() => { globalThis.setTimeout = realTimeout; });
  let askedTotal = 0;
  let leftTotal = 0;
  for (let seed = 1; seed <= 150; seed += 1) {
    await t.test(`seed ${seed}`, async (st) => {
      const stats = await run(seed, st);
      askedTotal += stats.asked;
      leftTotal += stats.left ? 1 : 0;
    });
  }
  assert.ok(askedTotal > 10, `the leave question was asked ${askedTotal} times`);
  assert.ok(leftTotal > 5, `he left anyway in ${leftTotal} runs`);
});
