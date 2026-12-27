// App v5 P1A: "Make covers" on the Post screen when a video has none. The button posts POST /api/renders/:id/covers once (the job
// is one run at a time), shows "Making covers…", then looks for the covers at most every 5 s and gives up after 3 minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoverMaker, POLL_MS, GIVE_UP_MS } from '../public/v5/features/post/cover-maker.js';
import { postApi } from '../public/v5/features/post/post.api.js';
import { coverLine } from '../public/v5/features/post/cover.model.js';
import { coverChoices } from '../public/v5/features/post/cover.model.js';
import { coverView } from '../public/v5/features/post/post.view.js';

// A fake clock: timers run only when the test moves time forward.
function clock() {
  let now = 0;
  let next = 1;
  const pending = new Map();
  return {
    now: () => now,
    set: (fn, ms) => { const id = next++; pending.set(id, { fn, at: now + ms }); return id; },
    clear: (id) => { pending.delete(id); },
    get waiting() { return pending.size; },
    async advance(ms) {
      const to = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        await due[1].fn();
        await Promise.resolve();
      }
      now = to;
    },
  };
}
const flush = () => new Promise((r) => setImmediate(r));

function setup({ found = async () => false, request = async () => ({ id: 'job_1' }) } = {}) {
  const c = clock();
  const calls = { request: 0, found: 0 };
  const states = [];
  const maker = createCoverMaker({
    request: async () => { calls.request += 1; return request(); },
    found: async () => { calls.found += 1; return found(calls.found); },
    onChange: (s) => states.push(s),
    timers: { set: c.set, clear: c.clear, now: c.now },
  });
  return { c, calls, states, maker };
}

test('the API call: POST /api/renders/<renderId>/covers with the cover line', async () => {
  const seen = [];
  const api = async (method, path, body) => { seen.push({ method, path, body }); return { id: 'job_1' }; };
  await postApi(api).makeCovers('rnd_1', 'Chat GPT *MISSED* it?');
  assert.deepEqual(seen, [{ method: 'POST', path: '/api/renders/rnd_1/covers', body: { line: 'Chat GPT *MISSED* it?' } }]);
});

test('the cover line is the package cover text, else the video title (stars removed never needed: the server reads them)', () => {
  assert.equal(coverLine({ cover: { text: '  Why *RAG* fails ' } }, 'Title'), 'Why *RAG* fails');
  assert.equal(coverLine({ cover: {} }, 'My title'), 'My title');
  assert.equal(coverLine(null, 'My title'), 'My title');
  assert.equal(coverLine(null, ''), '');
});

test('one click posts once and says "making"; a second click while waiting does nothing', async () => {
  const { calls, states, maker } = setup();
  const first = maker.click();
  const second = maker.click(); // while the request is in flight
  await first; await second;
  const third = maker.click(); // while waiting for the covers
  await third;
  assert.equal(calls.request, 1);
  assert.equal(maker.making, true);
  assert.deepEqual(states[0], { making: true, error: '' });
});

test('it looks for the covers every 5 s (never tighter), and stops when they exist', async () => {
  const { c, calls, states, maker } = setup({ found: async (n) => n >= 3 });
  await maker.click();
  assert.equal(calls.found, 0);
  await c.advance(POLL_MS - 1);
  assert.equal(calls.found, 0, 'no look before 5 s');
  await c.advance(1);
  assert.equal(calls.found, 1);
  await c.advance(POLL_MS * 2);
  assert.equal(calls.found, 3);
  await flush();
  assert.equal(maker.making, false);
  assert.deepEqual(states.at(-1), { making: false, error: '' });
  assert.equal(c.waiting, 0, 'no timer is left running');
  await c.advance(60_000);
  assert.equal(calls.found, 3, 'it stopped looking');
});

test('it gives up after 3 minutes with a plain message, and the button works again', async () => {
  const { c, calls, states, maker } = setup();
  await maker.click();
  await c.advance(GIVE_UP_MS + POLL_MS);
  assert.ok(calls.found <= GIVE_UP_MS / POLL_MS + 1);
  assert.equal(maker.making, false);
  assert.match(states.at(-1).error, /longer than expected/i);
  assert.equal(c.waiting, 0);
  await maker.click();
  assert.equal(calls.request, 2, 'he can try again');
});

test('a refused request shows the reason in simple English and lets him try again', async () => {
  const { c, states, maker } = setup({ request: async () => { throw Object.assign(new Error('The cover line needs 2-60 characters'), { hint: 'Write a title.' }); } });
  await maker.click();
  assert.equal(maker.making, false);
  assert.equal(states.at(-1).making, false);
  assert.match(states.at(-1).error, /^Could not make covers: The cover line needs 2-60 characters Write a title\.$/);
  assert.equal(c.waiting, 0);
});

test('a failed look is not the end: it tries again at the next 5 s', async () => {
  const { c, calls, maker } = setup({ found: async (n) => { if (n === 1) throw new Error('offline'); return true; } });
  await maker.click();
  await c.advance(POLL_MS);
  assert.equal(maker.making, true);
  await c.advance(POLL_MS);
  await flush();
  assert.equal(calls.found, 2);
  assert.equal(maker.making, false);
});

test('stop() (the screen closes) clears the timer and nothing more is called', async () => {
  const { c, calls, states, maker } = setup();
  await maker.click();
  maker.stop();
  assert.equal(c.waiting, 0);
  const before = states.length;
  await c.advance(GIVE_UP_MS * 2);
  assert.equal(calls.found, 0);
  assert.equal(states.length, before, 'no draw after the screen closed');
  await maker.click();
  assert.equal(calls.request, 1, 'a closed screen cannot start a job');
});

test('the empty cover state offers "Make covers"; while making it says so and is off; a message shows', () => {
  const none = coverChoices(null);
  const html = String(coverView(none, { canMake: true }));
  assert.doesNotMatch(html, /<p/, 'the row above already says there is no cover: the body is the button alone');
  assert.match(html, /<button type="button" class="btn sm" data-cv="make">Make covers<\/button>/);
  const busy = String(coverView(none, { canMake: true, making: true }));
  assert.match(busy, /data-cv="make" disabled aria-busy="true">Making covers…<\/button>/);
  const bad = String(coverView(none, { canMake: true, error: 'Could not make covers: x' }));
  assert.match(bad, /<p class="say bad" role="alert">Could not make covers: x<\/p>/);
  assert.doesNotMatch(String(coverView(none)), /data-cv="make"/, 'no render, no button');
  assert.doesNotMatch(html + busy + bad, /style=/);
});

test('with covers present there is no Make covers button', () => {
  const answer = { renderId: 'r', chosen: null, runs: [{ run: 'R1', candidates: [{ id: '1A', url: '/files/x.png' }] }] };
  assert.doesNotMatch(String(coverView(coverChoices(answer), { canMake: true })), /data-cv="make"/);
});
