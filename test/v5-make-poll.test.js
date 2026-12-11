// App v5 P1D (PR D4 review M3): the Make screen's polling, on a fake clock. It waits 3 s between rounds while a shot is
// queued or being made; a 4xx answer stops it (signed out, gone, refused: polling again cannot help); a 5xx or no answer
// waits longer each time (6, 12, 24... at most 60 s); nothing runs while the tab is hidden; never two rounds at once; and a
// refresh answer that started before the last change finished is dropped, so a slow poll never overwrites newer state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoller, createRefresher, afterFailure, POLL_MS, MAX_POLL_MS } from '../public/v5/features/make/make.poll.js';

/** A clock the test turns by hand: schedule() queues, fire() runs the first queued round and gives back its delay. */
function fakeClock() {
  const q = [];
  return {
    q,
    schedule: (fn, ms) => { const h = { fn, ms }; q.push(h); return h; },
    cancel: (h) => { const i = q.indexOf(h); if (i >= 0) q.splice(i, 1); },
    async fire() { const h = q.shift(); assert.ok(h, 'a round is waiting'); await h.fn(); return h.ms; },
  };
}
const failing = (status) => Object.assign(new Error(`HTTP ${status}`), { status });

function poller({ tick, active = () => true, hidden = () => false } = {}) {
  const clock = fakeClock();
  const fails = [];
  const p = createPoller({ tick, active, hidden, onFail: (err, v) => fails.push({ err, v }), schedule: clock.schedule, cancel: clock.cancel });
  return { p, clock, fails };
}

test('a round every 3 s while a shot is active; none when nothing is active', async () => {
  let ticks = 0;
  const { p, clock } = poller({ tick: async () => { ticks += 1; } });
  p.kick();
  assert.equal(await clock.fire(), POLL_MS);
  assert.equal(await clock.fire(), POLL_MS);
  assert.equal(ticks, 2);
  const idle = poller({ tick: async () => {}, active: () => false });
  idle.p.kick();
  assert.equal(idle.clock.q.length, 0);
});

test('a 5xx or no answer waits longer each time: 6, 12, 24, 48, then 60 s at most; a good round goes back to 3 s', async () => {
  let fail = true;
  const { p, clock, fails } = poller({ tick: async () => { if (fail) throw failing(503); } });
  p.kick();
  const waits = [];
  for (let i = 0; i < 7; i += 1) waits.push(await clock.fire());
  assert.deepEqual(waits, [3000, 6000, 12000, 24000, 48000, 60000, 60000]);
  assert.equal(MAX_POLL_MS, 60000);
  assert.equal(fails.length, 7);
  assert.equal(fails[0].v.stop, false);
  fail = false;
  await clock.fire();
  assert.equal(clock.q[0].ms, POLL_MS);
  const offline = poller({ tick: async () => { throw new TypeError('Failed to fetch'); } });
  offline.p.kick();
  await offline.clock.fire();
  assert.equal(offline.clock.q[0].ms, 6000, 'no answer at all backs off too');
});

test('a 4xx stops polling for good (401 signed out, 404 gone); 408 and 429 only back off', async () => {
  for (const status of [400, 401, 403, 404, 409]) {
    const { p, clock, fails } = poller({ tick: async () => { throw failing(status); } });
    p.kick();
    await clock.fire();
    assert.equal(clock.q.length, 0, `${status}: no next round`);
    assert.equal(fails[0].v.stop, true);
    assert.equal(p.stopped, true);
    p.kick();
    assert.equal(clock.q.length, 0, `${status}: a later kick does not start it again`);
  }
  for (const status of [408, 429]) assert.equal(afterFailure(failing(status), 1).stop, false, String(status));
  assert.equal(afterFailure(failing(500), 1).stop, false);
});

test('nothing runs while the tab is hidden; it starts again on kick() once visible', async () => {
  let hidden = true;
  let ticks = 0;
  const { p, clock } = poller({ tick: async () => { ticks += 1; }, hidden: () => hidden });
  p.kick();
  assert.equal(clock.q.length, 0, 'hidden: nothing scheduled');
  hidden = false;
  p.kick();
  hidden = true;
  await clock.fire();
  assert.equal(ticks, 0, 'a round that comes due while hidden does not run');
  assert.equal(clock.q.length, 0, 'and schedules nothing');
  hidden = false;
  p.kick();
  await clock.fire();
  assert.equal(ticks, 1);
});

test('never two rounds at once: a kick during a round waits for it; at most one round is ever queued', async () => {
  let release;
  let running = 0;
  let most = 0;
  const { p, clock } = poller({ tick: () => { running += 1; most = Math.max(most, running); return new Promise((r) => { release = () => { running -= 1; r(); }; }); } });
  p.kick();
  const round = clock.fire();
  p.kick();
  p.kick();
  assert.equal(clock.q.length, 0, 'no second round while one runs');
  release();
  await round;
  assert.equal(clock.q.length, 1);
  p.kick();
  assert.equal(clock.q.length, 1, 'a kick replaces the queued round');
  assert.equal(most, 1);
  p.stop();
  assert.equal(clock.q.length, 0);
});

test('resume() after a 4xx stop: polling starts again with the 3 s wait (a change went through, or Try again)', async () => {
  let fail = true;
  const { p, clock } = poller({ tick: async () => { if (fail) throw failing(401); } });
  p.kick();
  await clock.fire();
  assert.equal(p.stopped, true);
  fail = false;
  p.resume();
  assert.equal(p.stopped, false);
  assert.equal(clock.q.length, 1);
  assert.equal(clock.q[0].ms, POLL_MS, 'the wait starts over');
  const backed = poller({ tick: async () => { throw failing(503); } });
  backed.p.kick();
  await backed.clock.fire();
  assert.equal(backed.clock.q[0].ms, 6000);
  backed.p.resume();
  assert.equal(backed.clock.q[0].ms, POLL_MS, 'resume also forgets the back-off');
  assert.equal(backed.clock.q.length, 1);
});

test('a failure report that throws (a broken redraw) never stops the polling; it goes to the page\'s error report', async () => {
  const reported = [];
  const clock = fakeClock();
  const p = createPoller({ tick: async () => { throw failing(503); }, active: () => true, hidden: () => false, onFail: () => { throw new Error('draw broke'); }, report: (e) => reported.push(e.message), schedule: clock.schedule, cancel: clock.cancel });
  p.kick();
  await clock.fire();
  assert.deepEqual(reported, ['draw broke']);
  assert.equal(clock.q.length, 1, 'the next round is still scheduled');
});

test('refresher: an answer that started before the last change finished is dropped (null)', async () => {
  let resolveLoad;
  const r = createRefresher(() => new Promise((res) => { resolveLoad = res; }));
  const slow = r.refresh();
  r.wrote();
  resolveLoad('old answer');
  assert.equal(await slow, null, 'the poll began before the change: its answer may be older');
  const fresh = r.refresh();
  resolveLoad('new answer');
  assert.equal(await fresh, 'new answer');
});

test('refresher: never two loads at once; a second refresh waits, then loads again (so it sees the newest state)', async () => {
  let running = 0;
  let most = 0;
  let n = 0;
  const releases = [];
  const r = createRefresher(() => { running += 1; most = Math.max(most, running); n += 1; const k = n; return new Promise((res) => { releases.push(() => { running -= 1; res(k); }); }); });
  const a = r.refresh();
  const b = r.refresh();
  const c = r.refresh();
  await Promise.resolve();
  assert.equal(releases.length, 1, 'one load at a time');
  releases.shift()();
  assert.equal(await a, 1);
  while (releases.length < 1) await new Promise((res) => setImmediate(res));
  releases.shift()();
  while (releases.length < 1) await new Promise((res) => setImmediate(res));
  releases.shift()();
  assert.deepEqual(await Promise.all([b, c]), [2, 3]);
  assert.equal(most, 1);
  await assert.rejects(createRefresher(async () => { throw failing(500); }).refresh(), /HTTP 500/, 'a failed load reaches the caller');
});
