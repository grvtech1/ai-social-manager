// UI3 step 9 (S4): the autosave of the text of a picture post, with a fake server and a fake clock (nothing here can reach the network).
// It saves about 1.2 s after the last key or on leaving the field; one save is on its way at a time; the newest text always wins; a refusal, a 409
// or a lost reply never loses his text and never sends blindly again: after every run the app holds his newest text, or he has been told it does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SAVE_WAIT_MS, createSaver } from '../public/v5/features/pictures/picture.saver.js';
import { docOf, setCaption } from '../public/v5/features/pictures/picture.doc.model.js';

const doc0 = () => docOf({ spec: { slides: [{ type: 'cover', hook: 'Hello', sub: 'There' }, { type: 'cta', heading: 'Follow', body: 'Now' }], caption: 'c0', hashtags: ['#AI'] } });
const typed = (n) => setCaption(doc0(), `c${n}`);
const apiError = (status, message, code = 'conflict') => Object.assign(new Error(message), { status, code, hint: '' });
const lost = () => Object.assign(new Error('Could not reach the app'), { code: 'offline', status: 0 });

/** A clock that only moves when the test says: set(fn, ms) like setTimeout, advance(ms) runs what is due, in order, letting promises settle between. */
function clock() {
  let now = 0;
  let seq = 0;
  const jobs = new Map();
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  return {
    timers: { set: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn }); return id; }, clear: (id) => { jobs.delete(id); } },
    now: () => now,
    pending: () => jobs.size,
    after: (ms) => new Promise((resolve) => { const id = ++seq; jobs.set(id, { at: now + ms, fn: resolve }); void id; }),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const next = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        jobs.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fn();
      }
      now = end;
      await settle();
    },
  };
}

/** The app as the saver sees it: what it holds, its version, the requests it got, and what the next request does. */
function rig({ approved = false } = {}) {
  const c = clock();
  const server = { doc: doc0(), hash: 'h0', requests: [], reads: 0, verdicts: [], job: false, checkFails: false };
  const events = [];
  const taken = [];
  const send = async ({ doc, expectedHash, takeBackApproval }) => {
    server.requests.push({ doc, expectedHash, takeBackApproval });
    const v = server.verdicts.shift() ?? 'ok';
    if (typeof v === 'function') return v(server, doc, expectedHash);
    if (v === 'lost-applied' || v === 'lost-dropped') {
      if (v === 'lost-applied') { server.doc = doc; server.hash = `h${server.requests.length}`; }
      throw lost();
    }
    if (v === 'refuse') throw apiError(400, 'A link cannot be in the text', 'validation_error');
    if (v === 'conflict') throw apiError(409, 'This post changed since you opened it', 'conflict');
    if (v === 'approved') throw apiError(409, 'This post is approved, and saving a change takes the approval back', 'conflict');
    if (expectedHash !== server.hash) throw apiError(409, 'This post changed since you opened it', 'conflict');
    server.doc = doc;
    server.hash = `h${server.requests.length}`;
    return { specHash: server.hash, drawing: server.job };
  };
  const check = async () => { server.reads += 1; if (server.checkFails) throw lost(); return { doc: server.doc, hash: server.hash }; };
  const adopted = [];
  const saver = createSaver({ send, check, timers: c.timers, approved: () => approved, onChange: (s) => events.push(s.phase), onTake: (d) => taken.push(d), onAdopt: (d, h) => adopted.push([d, h]) });
  saver.base({ hash: server.hash, doc: server.doc });
  return { c, server, saver, events, taken, adopted };
}

test('a key starts a wait; a key inside it starts it again; one save goes out after the last key, with the newest text and the version he saw', async () => {
  const { c, server, saver, events } = rig();
  assert.equal(SAVE_WAIT_MS, 1200);
  saver.change(typed(1));
  assert.equal(saver.state().phase, 'waiting');
  assert.equal(saver.unsaved(), true);
  await c.advance(1000);
  saver.change(typed(2));
  await c.advance(1000);
  saver.change(typed(3));
  await c.advance(1199);
  assert.equal(server.requests.length, 0, 'nothing goes out inside the wait');
  await c.advance(2);
  assert.equal(server.requests.length, 1);
  assert.equal(server.requests[0].doc.caption, 'c3');
  assert.equal(server.requests[0].expectedHash, 'h0');
  assert.equal(saver.state().phase, 'saved');
  assert.equal(saver.unsaved(), false);
  assert.deepEqual([...new Set(events)], ['waiting', 'saving', 'saved']);
});

test('leaving the field saves at once', async () => {
  const { c, server, saver } = rig();
  saver.change(typed(1));
  saver.blur();
  await c.advance(0);
  assert.equal(server.requests.length, 1);
  assert.equal(saver.state().phase, 'saved');
  saver.blur();
  await c.advance(5000);
  assert.equal(server.requests.length, 1, 'a blur with nothing new sends nothing');
});

test('typing during a save: one request at a time; the second carries the newest text and the version the first answered with', async () => {
  const { c, server, saver } = rig();
  const gate = c.after(5000);
  server.verdicts.push(async (s, doc) => { await gate; s.doc = doc; s.hash = 'h-first'; return { specHash: 'h-first', drawing: false }; });
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'saving');
  saver.change(typed(2));
  await c.advance(1300);
  saver.change(typed(3));
  await c.advance(1300);
  assert.equal(server.requests.length, 1, 'the first is still on its way: nothing else is sent');
  assert.equal(saver.state().phase, 'saving');
  await c.advance(2000);
  assert.equal(server.requests.length, 2);
  assert.equal(server.requests[1].doc.caption, 'c3', 'only the newest text, never c2');
  assert.equal(server.requests[1].expectedHash, 'h-first');
  assert.equal(server.doc.caption, 'c3');
  assert.equal(saver.state().phase, 'saved');
});

test('typing the saved text back cancels the save; the same text as the one on its way sends nothing more', async () => {
  const a = rig();
  a.saver.change(typed(1));
  a.saver.change(doc0());
  assert.equal(a.saver.state().phase, 'idle');
  assert.equal(a.saver.unsaved(), false);
  await a.c.advance(5000);
  assert.equal(a.server.requests.length, 0);
  const b = rig();
  const gate = b.c.after(2000);
  b.server.verdicts.push(async (s, doc) => { await gate; s.doc = doc; s.hash = 'h-first'; return { specHash: 'h-first', drawing: false }; });
  b.saver.change(typed(1));
  await b.c.advance(1200);
  b.saver.change(typed(1));
  await b.c.advance(5000);
  assert.equal(b.server.requests.length, 1);
});

test('the answer says the pictures are being drawn: the status says so until the page sees them done', async () => {
  const { c, server, saver } = rig();
  server.job = true;
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'drawing');
  assert.equal(saver.unsaved(), false, 'the text is safe while the pictures are drawn');
  saver.drawn();
  assert.equal(saver.state().phase, 'saved');
});

test('a refusal with a reason: not saved, his text kept, the server\u2019s reason shown, nothing sent again by itself; Try again sends; new typing re-arms it', async () => {
  const { c, server, saver } = rig();
  server.verdicts.push('refuse');
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'failed');
  assert.match(saver.state().error, /link/i);
  assert.equal(saver.unsaved(), true);
  await c.advance(60_000);
  assert.equal(server.requests.length, 1, 'no automatic retry');
  saver.retry();
  await c.advance(0);
  assert.equal(server.requests.length, 2);
  assert.equal(server.requests[1].doc.caption, 'c1');
  assert.equal(saver.state().phase, 'saved');
  server.verdicts.push('refuse');
  saver.change(typed(2));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'failed');
  saver.change(typed(3));
  assert.equal(saver.state().phase, 'waiting');
  await c.advance(1200);
  assert.equal(server.requests.at(-1).doc.caption, 'c3');
  assert.equal(saver.state().phase, 'saved');
});

test('a lost reply that did land: the app is asked, finds his text there, and does NOT send it again', async () => {
  const { c, server, saver } = rig();
  server.verdicts.push('lost-applied');
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(server.requests.length, 1);
  assert.equal(server.reads, 1, 'it asks the app what it holds');
  assert.equal(saver.state().phase, 'saved');
  assert.equal(saver.unsaved(), false);
  saver.change(typed(2));
  await c.advance(1200);
  assert.equal(server.requests.at(-1).expectedHash, server.requests[0].doc ? 'h1' : '', 'the next save uses the version that was found');
  assert.equal(server.doc.caption, 'c2');
});

test('a lost reply that did not land: told "not saved", his text kept; Try again sends once with the same version', async () => {
  const { c, server, saver } = rig();
  server.verdicts.push('lost-dropped');
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'failed');
  assert.equal(saver.unsaved(), true);
  assert.equal(server.requests.length, 1);
  saver.retry();
  await c.advance(0);
  assert.equal(server.requests.length, 2);
  assert.equal(server.requests[1].expectedHash, 'h0');
  assert.equal(saver.state().phase, 'saved');
});

test('a lost reply and the app cannot be asked either: nothing is guessed; "not saved, we could not tell"; Try again asks first', async () => {
  const { c, server, saver } = rig();
  server.verdicts.push('lost-applied');
  server.checkFails = true;
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'failed');
  assert.equal(saver.state().unknown, true);
  assert.equal(saver.unsaved(), true);
  await c.advance(60_000);
  assert.equal(server.requests.length, 1, 'no blind resend');
  server.checkFails = false;
  saver.retry();
  await c.advance(0);
  assert.equal(server.requests.length, 1, 'it found his text already there and sent nothing');
  assert.equal(saver.state().phase, 'saved');
});

test('409 because the post changed: his text stays, what the app holds is shown against it, nothing is retried; Keep my text saves over it, Use the saved version adopts it', async () => {
  const a = rig();
  a.server.doc = setCaption(doc0(), 'their caption');
  a.server.hash = 'h-theirs';
  a.saver.change(typed(1));
  await a.c.advance(1200);
  assert.equal(a.saver.state().phase, 'conflict');
  assert.equal(a.saver.state().conflict.theirs.caption, 'their caption');
  assert.equal(a.saver.state().conflict.mine.caption, 'c1');
  assert.deepEqual(a.saver.state().conflict.changes.map((x) => x.where), ['Caption']);
  assert.equal(a.saver.unsaved(), true);
  a.saver.change(typed(2));
  await a.c.advance(60_000);
  assert.equal(a.server.requests.length, 1, 'no retry, not even for newer typing');
  assert.equal(a.saver.state().conflict.mine.caption, 'c2', 'the newest typing is the one that is kept');
  a.saver.keepMine();
  await a.c.advance(0);
  assert.equal(a.server.requests.length, 2);
  assert.equal(a.server.requests[1].expectedHash, 'h-theirs');
  assert.equal(a.server.requests[1].doc.caption, 'c2');
  assert.equal(a.saver.state().phase, 'saved');

  const b = rig();
  b.server.doc = setCaption(doc0(), 'their caption');
  b.server.hash = 'h-theirs';
  b.saver.change(typed(1));
  await b.c.advance(1200);
  b.saver.useTheirs();
  assert.equal(b.saver.state().phase, 'idle');
  assert.equal(b.saver.unsaved(), false);
  assert.equal(b.adopted.length, 1);
  assert.equal(b.adopted[0][0].caption, 'their caption');
  b.saver.change(typed(5));
  await b.c.advance(1200);
  assert.equal(b.server.requests.at(-1).expectedHash, 'h-theirs');
});

test('409 for another reason (the version is the same): the server\u2019s sentence, not a conflict', async () => {
  const { c, server, saver } = rig();
  server.verdicts.push('approved');
  saver.change(typed(1));
  await c.advance(1200);
  assert.equal(saver.state().phase, 'failed');
  assert.match(saver.state().error, /approved/);
  assert.equal(saver.state().conflict, null);
  assert.equal(saver.unsaved(), true);
});

test('an approved post is saved with takeBackApproval only when the page says he agreed', async () => {
  const yes = rig({ approved: true });
  yes.saver.change(typed(1));
  await yes.c.advance(1200);
  assert.equal(yes.server.requests[0].takeBackApproval, true);
  const no = rig({ approved: false });
  no.saver.change(typed(1));
  await no.c.advance(1200);
  assert.equal(no.server.requests[0].takeBackApproval, false);
});

test('a read of the post while he has unsent text does not replace the version his save will use', async () => {
  const { c, server, saver } = rig();
  saver.change(typed(1));
  saver.base({ hash: 'h-someone-else', doc: setCaption(doc0(), 'other') });
  await c.advance(1200);
  assert.equal(server.requests[0].expectedHash, 'h0');
});

// ---------- the seeded run: random typing, slow answers, refusals, 409s, lost replies, another tab, leaving ----------
function random(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

async function oneRun(seed) {
  const rnd = random(seed);
  const { c, server, saver } = rig();
  let counter = 0;
  let lastTyped = null;
  let overwritten = false; // the app holds another text by his own choice, or after everything he typed was already saved: nothing of his was lost
  const sentOrder = [];
  const roll = () => {
    const r = rnd();
    if (r < 0.55) return 'ok';
    if (r < 0.65) return 'refuse';
    if (r < 0.72) return 'conflict';
    if (r < 0.80) return 'lost-applied';
    if (r < 0.88) return 'lost-dropped';
    return async (s, doc, expectedHash) => { await c.after(500 + Math.floor(rnd() * 4000)); if (expectedHash !== s.hash) throw apiError(409, 'This post changed since you opened it'); s.doc = doc; s.hash = `h${s.requests.length}-slow`; return { specHash: s.hash, drawing: rnd() < 0.5 }; };
  };
  for (let step = 0; step < 40; step++) {
    const r = rnd();
    if (r < 0.55) { counter += 1; lastTyped = typed(counter); saver.change(lastTyped); overwritten = false; server.verdicts.push(roll()); }
    else if (r < 0.65) saver.blur();
    else if (r < 0.70) { server.doc = setCaption(doc0(), `outside ${step}`); server.hash = `h-out${step}`; overwritten = !saver.unsaved(); }
    else if (r < 0.75) server.checkFails = rnd() < 0.5;
    else if (r < 0.80 && saver.state().phase === 'failed') saver.retry();
    else if (r < 0.83 && saver.state().phase === 'conflict') { if (rnd() < 0.5) saver.keepMine(); else { saver.useTheirs(); overwritten = true; } }
    await c.advance(Math.floor(rnd() * 2500));
    for (const q of server.requests.slice(sentOrder.length)) sentOrder.push(Number(q.doc.caption.slice(1)));
  }
  // he stops and the world goes quiet: every answer comes, every timer runs
  server.checkFails = false;
  await c.advance(30_000);
  for (let i = 0; i < 6 && saver.state().phase === 'failed'; i++) { saver.retry(); await c.advance(30_000); }
  const st = saver.state();
  for (const q of server.requests.slice(sentOrder.length)) sentOrder.push(Number(q.doc.caption.slice(1)));
  return { st, server, lastTyped, overwritten, sentOrder, unsaved: saver.unsaved() };
}

test('seeded: after every run the app holds his newest text, or he has been told it does not; an older text is never sent after a newer one', async () => {
  let told = 0;
  let held = 0;
  for (let seed = 1; seed <= 250; seed++) {
    const { st, server, lastTyped, overwritten, sentOrder, unsaved } = await oneRun(seed);
    if (lastTyped === null) continue;
    for (let i = 1; i < sentOrder.length; i++) assert.ok(sentOrder[i] >= sentOrder[i - 1] || Number.isNaN(sentOrder[i]), `seed ${seed}: sent ${sentOrder.join(',')}`);
    if (overwritten) continue;
    const holdsNewest = server.doc.caption === lastTyped.caption;
    if (holdsNewest) { held += 1; assert.equal(unsaved, false, `seed ${seed}: the app has his text but the page still says it does not`); continue; }
    told += 1;
    assert.equal(unsaved, true, `seed ${seed}: the app does not hold his newest text and he was not told (phase ${st.phase})`);
    assert.ok(['failed', 'conflict', 'waiting', 'saving', 'checking'].includes(st.phase), `seed ${seed}: ${st.phase}`);
  }
  assert.ok(held > 50 && told > 5, `the run covers both ends: held ${held}, told ${told}`);
});
