// App v5 Calendar: Cancel, open the same list again and confirm before the first check came back. Only the newest press may act, and it
// sends the list he is looking at, never an older one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { closeChange, confirmChange, openChange } from '../public/v5/features/calendar/change.actions.js';

const now = Date.parse('2026-12-23T10:00:00Z');
const planned = { id: 'p1', date: '2026-12-24', slot_index: 0, title: 'Plan', topic_id: 't1', content_id: null, status: 'planned' };

/** GET #1 opens the list; GET #2 is the first re-check (held); later GETs answer with a plan on 24 Dec, so the second list is a different one. */
function held(holdFourth = false) {
  const calls = [];
  let gets = 0; let release; let releaseB;
  const gateB = new Promise((r) => { releaseB = r; });
  const gate = new Promise((r) => { release = r; });
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') { gets += 1; const n = gets; if (n === 2) await gate; if (n === 4 && holdFourth) await gateB; return n >= 3 ? [planned] : []; }
    return { dates: Array.from({ length: 29 }, (_, i) => `d${i}`) };
  };
  return { api, calls, release: () => release(), releaseB: () => releaseB(), posts: () => calls.filter((c) => c.method === 'POST') };
}
function page(api) {
  let ui = Object.freeze({ change: null });
  const ctx = {
    api, ui: () => ui, set: (p) => { ui = Object.freeze({ ...ui, ...p }); }, say() {}, reload: async () => true,
    videos: () => [], freshVideos: async () => [], facts: () => ({ now, tz: 'Asia/Kolkata', time: '18:30', perDay: 1 }),
  };
  return ctx;
}

test('an old confirm that comes back after Cancel, reopen and a new confirm sends nothing; the new one sends its own list once', async () => {
  const s = held();
  const ctx = page(s.api);
  await openChange(ctx, 'fill');
  const old = confirmChange(ctx); // GET #2 is held
  closeChange(ctx);
  await openChange(ctx, 'fill'); // GET #3: the list now has a plan on 24 Dec
  const shown = ctx.ui().change.preview;
  assert.equal(shown.skipDates.includes('2026-12-24'), true);
  const fresh = confirmChange(ctx); // GET #4
  await fresh;
  s.release();
  await old;
  assert.equal(s.posts().length, 1, 'one request, not two');
  assert.deepEqual(s.posts()[0].body.skipDates, [...shown.skipDates], 'the list he confirmed');
});

test('the old confirm coming back first does not send the old list either', async () => {
  const s = held();
  const ctx = page(s.api);
  await openChange(ctx, 'fill');
  const old = confirmChange(ctx);
  closeChange(ctx);
  await openChange(ctx, 'fill');
  const shown = ctx.ui().change.preview;
  s.release();
  await old;
  assert.equal(s.posts().length, 0, 'the old press is over; the new list has not been confirmed');
  assert.equal(ctx.ui().change.phase, 'ready');
  await confirmChange(ctx);
  assert.equal(s.posts().length, 1);
  assert.deepEqual(s.posts()[0].body.skipDates, [...shown.skipDates]);
});

test('a first list that arrives late does not overwrite the list he reopened', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  let gets = 0;
  const api = async () => { gets += 1; if (gets === 1) { await gate; return []; } return [planned]; };
  const ctx = page(api);
  const first = openChange(ctx, 'fill');
  closeChange(ctx);
  await openChange(ctx, 'fill');
  const shown = ctx.ui().change.preview;
  release();
  await first;
  assert.equal(ctx.ui().change.preview, shown);
});

test('the old confirm coming back while the new one is still checking does not send in its place', async () => {
  const s = held(true);
  const ctx = page(s.api);
  await openChange(ctx, 'fill');
  const old = confirmChange(ctx); // GET #2, held
  closeChange(ctx);
  await openChange(ctx, 'fill'); // GET #3
  const shown = ctx.ui().change.preview;
  const fresh = confirmChange(ctx); // GET #4, held
  s.release();
  await old;
  assert.equal(s.posts().length, 0, 'the old press sends nothing in the place of the new one');
  assert.equal(ctx.ui().change.phase, 'working', 'the new press is still at work');
  s.releaseB();
  await fresh;
  assert.equal(s.posts().length, 1);
  assert.deepEqual(s.posts()[0].body.skipDates, [...shown.skipDates]);
});
