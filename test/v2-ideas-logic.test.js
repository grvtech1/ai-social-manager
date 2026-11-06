// R4-V2 P6-B3: the Ideas queue (plan 5.7, "tests first"). Dependency-free: node built-ins only, no DOM.
// Covers the pure model of public/v2/features/ideas/ideas.model.js: the order of the queue, the triage moves
// (Start = Enter, Later = L, Drop = X, Undo = U), "done + left stays equal", the undo window of a drop, the key map and the title rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIdeas, toIdea, isHinglish, createQueue, queueView, pick, step, defer, settle, restore,
  createCommitWindow, titleProblem, triageKey, TITLE_MIN, TITLE_MAX,
} from '../public/v2/features/ideas/ideas.model.js';

const NOW = Date.parse('2026-11-06T09:00:00.000Z');
let n = 0;
const topic = (over = {}) => ({
  id: `t${++n}`, title: `Story ${n}a ${n}b ${n}c ${n}d`, status: 'candidate', score: 0.5 - n / 1000, kind: 'evergreen',
  created_at: '2026-11-05T09:00:00.000Z', updated_at: '2026-11-05T09:00:00.000Z', expires_at: null, demand: {}, breakdown: {}, idea: null,
  evidence: [{ publisher: 'The Verge', title: 'A story', url: 'https://example.com/a', published_at: '2026-11-06T05:00:00.000Z', trust_tier: 'reputable', is_vendor: 0, claims: [] }],
  ...over,
});
const ideas = (count) => buildIdeas(Array.from({ length: count }, () => topic()), NOW);

// ---------- the order of the queue ----------
test('big stories come first, then the week picks, then the rest in score order; nobody is lost or doubled', () => {
  const rows = Array.from({ length: 12 }, (_, i) => topic({ id: `r${i}`, title: `Row ${i}a ${i}b ${i}c ${i}d`, score: 0.9 - i / 100, evidence: [{ publisher: `P${i}`, title: 'x', url: 'https://example.com/x', trust_tier: 'reputable', claims: [] }] }));
  const big = topic({ id: 'big', title: 'Big launch everyone covers', score: 0.1, demand: { bigStory: { lane: 'agent', outlets: 4 } } });
  const out = buildIdeas([...rows, big], NOW);
  assert.equal(out[0].id, 'big');
  assert.equal(out[0].big, true);
  assert.equal(out.length, 13);
  assert.equal(new Set(out.map((i) => i.id)).size, 13);
  assert.deepEqual(out.slice(1, 6).map((i) => i.id), ['r0', 'r1', 'r2', 'r3', 'r4']);
  assert.deepEqual(out.slice(6).map((i) => i.id), ['r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11']);
});

test('a topic that is not a candidate is not an idea; an expired one still shows, last', () => {
  const expired = topic({ id: 'old', expires_at: '2026-10-01T00:00:00.000Z', score: 0.99 });
  const fresh = topic({ id: 'new', score: 0.2 });
  const gone = topic({ id: 'gone', status: 'dismissed' });
  const out = buildIdeas([expired, fresh, gone], NOW);
  assert.deepEqual(out.map((i) => i.id), ['new', 'old']);
});

test('bad input gives an empty queue, never a throw', () => {
  assert.deepEqual(buildIdeas(null, NOW), []);
  assert.deepEqual(buildIdeas([null, {}, { id: 'x' }], NOW), []);
});

// ---------- one idea ----------
test('toIdea keeps what the card shows: kind, source count, safe links, plain chips', () => {
  const t = topic({
    title: 'Gemini mein Gmail search: purana email 5 sec mein', demand: { contentCategory: 'workaround' }, kind: 'time_sensitive',
    idea: { takeaway: 'Search old mail in 5 seconds.' },
    evidence: [
      { publisher: 'A', title: 'One', url: 'https://a.example/1', trust_tier: 'primary', claims: [] },
      { publisher: 'B', title: 'Two', url: 'javascript:alert(1)', trust_tier: 'reputable', claims: [] },
      { publisher: 'A', title: 'Three', url: 'https://a.example/3', trust_tier: 'reputable', claims: [] },
    ],
  });
  const i = toIdea(t, NOW);
  assert.equal(i.kind, 'howto');
  assert.equal(i.lang, 'hi-Latn');
  assert.equal(i.sources, 2, 'two different outlets, not three links');
  assert.deepEqual(i.publishers, ['A', 'B']);
  assert.ok(i.links.every((l) => /^https?:\/\//.test(l.url)), 'only http(s) links');
  assert.equal(i.links.length, 2, 'the javascript: link is dropped');
  assert.equal(i.takeaway, 'Search old mail in 5 seconds.');
  assert.equal(i.timeSensitive, true);
  assert.ok(i.chips.every((c) => !/[\u{1F300}-\u{1FAFF}]/u.test(c)), 'no emoji in a chip');
  assert.match(i.why, /^Why trending:/);
});

test('an unknown category is "other"; an English title has no language tag', () => {
  const i = toIdea(topic({ demand: { contentCategory: 'something_new' }, title: 'Google Messages adds scam protection' }), NOW);
  assert.equal(i.kind, 'other');
  assert.equal(i.lang, '');
});

test('isHinglish: whole Hinglish words only', () => {
  for (const t of ['Airtel ka spam AI: kaise kaam karta hai', 'Claude se PPT banao, design bhi', 'Samsung Galaxy AI ab paid hoga?', 'AI glasses India mein kab?']) assert.equal(isHinglish(t), true, t);
  for (const t of ['Google Messages adds scam protection', 'ChatGPT can now read your screen on Android', 'Kakashi makes a kite']) assert.equal(isHinglish(t), false, t);
});

// ---------- the triage moves ----------
test('createQueue opens on the first idea; done + left = total', () => {
  const q = createQueue(ideas(5));
  const v = queueView(q);
  assert.equal(v.current.id, q.order[0]);
  assert.deepEqual([v.done, v.left, v.total], [0, 5, 5]);
});

test('step moves one idea and stops at both ends; pick selects by id and ignores an unknown id', () => {
  const q = createQueue(ideas(3));
  const a = step(q, 1);
  assert.equal(queueView(a).current.id, q.order[1]);
  assert.equal(queueView(step(step(a, 1), 1)).current.id, q.order[2], 'stops at the last');
  assert.equal(queueView(step(q, -1)).current.id, q.order[0], 'stops at the first');
  assert.equal(pick(q, q.order[2]).cur, q.order[2]);
  assert.equal(pick(q, 'nope'), q);
});

test('Later moves the current idea to the back and opens the next; the count does not change', () => {
  const q = createQueue(ideas(4));
  const first = q.order[0];
  const after = defer(q);
  assert.deepEqual(after.order, [...q.order.slice(1), first]);
  assert.equal(after.cur, q.order[1]);
  assert.deepEqual([queueView(after).done, queueView(after).left], [0, 4]);
  const solo = createQueue(ideas(1));
  assert.deepEqual(defer(solo).order, solo.order, 'one idea: Later changes nothing');
});

test('Start / Drop (settle) take the current idea out, count it as done, and open the next one at the same place', () => {
  const q = createQueue(ideas(4));
  const id1 = q.order[1];
  const mid = pick(q, id1);
  const { q: after, item, index } = settle(mid);
  assert.equal(item.id, id1);
  assert.equal(index, 1);
  assert.equal(after.order.includes(id1), false);
  assert.equal(after.cur, mid.order[2], 'the next idea opens');
  assert.deepEqual([queueView(after).done, queueView(after).left, queueView(after).total], [1, 3, 4]);
});

test('settling the last idea opens the one before it; settling the only idea leaves nothing open', () => {
  let q = createQueue(ideas(2));
  q = pick(q, q.order[1]);
  const { q: one } = settle(q);
  assert.equal(one.cur, one.order[0]);
  const { q: none } = settle(one);
  assert.equal(none.cur, null);
  assert.deepEqual([queueView(none).done, queueView(none).left, queueView(none).total], [2, 0, 2]);
  assert.equal(settle(none).item, null, 'nothing to settle');
});

test('Undo (restore) puts the idea back where it was and gives back the exact earlier state', () => {
  let q = createQueue(ideas(5));
  q = pick(q, q.order[2]);
  const before = q;
  const { q: after, item, index } = settle(q);
  assert.deepEqual(restore(after, item, index), before);
});

test('total stays equal: done + left never changes over 300 random moves', () => {
  let seed = 42;
  const rand = (m) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed % m; };
  let q = createQueue(ideas(12));
  const undo = [];
  for (let i = 0; i < 300; i++) {
    const op = rand(5);
    if (op === 0) q = step(q, rand(2) ? 1 : -1);
    else if (op === 1) q = defer(q);
    else if (op === 2) { const r = settle(q); if (r.item) { undo.push(r); q = r.q; } }
    else if (op === 3 && undo.length) { const r = undo.pop(); q = restore(q, r.item, r.index); }
    else q = pick(q, q.order[rand(Math.max(1, q.order.length))] ?? 'x');
    const v = queueView(q);
    assert.equal(v.done + v.left, v.total, `move ${i}`);
    assert.equal(v.total, 12);
    assert.equal(new Set(q.order).size, q.order.length, 'no idea twice');
    if (q.order.length) assert.ok(q.order.includes(q.cur), 'the open idea is in the queue'); else assert.equal(q.cur, null);
  }
});

// ---------- the undo window of a drop ----------
function fakeTimers() {
  let id = 0; let pending = new Map();
  return { setTimeout: (fn, ms) => { pending.set(++id, { fn, ms }); return id; }, clearTimeout: (x) => { pending.delete(x); }, fire: () => { const all = [...pending.values()]; pending = new Map(); all.forEach((p) => p.fn()); }, count: () => pending.size };
}

test('a drop is sent only when the undo window ends', async () => {
  const sent = []; const timers = fakeTimers();
  const w = createCommitWindow({ commit: async (p) => { sent.push(p); }, ms: 10_000, timers });
  w.stage({ id: 'a' });
  assert.deepEqual(sent, [], 'nothing sent yet');
  assert.equal(w.pending()?.id, 'a');
  timers.fire();
  await w.settled();
  assert.deepEqual(sent, [{ id: 'a' }]);
  assert.equal(w.pending(), null);
});

test('Undo inside the window sends nothing and gives the idea back', async () => {
  const sent = []; const timers = fakeTimers();
  const w = createCommitWindow({ commit: async (p) => { sent.push(p); }, ms: 10_000, timers });
  w.stage({ id: 'a' });
  assert.deepEqual(w.undo(), { id: 'a' });
  timers.fire();
  await w.settled();
  assert.deepEqual(sent, []);
  assert.equal(w.undo(), null, 'a second Undo does nothing');
});

test('staging a second drop sends the first one at once; flush sends what waits; both are safe to repeat', async () => {
  const sent = []; const timers = fakeTimers();
  const w = createCommitWindow({ commit: async (p) => { sent.push(p.id); }, ms: 10_000, timers });
  w.stage({ id: 'a' });
  w.stage({ id: 'b' });
  await w.settled();
  assert.deepEqual(sent, ['a']);
  w.flush();
  w.flush();
  await w.settled();
  assert.deepEqual(sent, ['a', 'b']);
  assert.equal(timers.count(), 0, 'no timer left behind');
});

test('a failed send is reported once, with the idea, and the window is free again', async () => {
  const failed = []; const timers = fakeTimers();
  const w = createCommitWindow({ commit: async () => { throw new Error('offline'); }, onError: (err, p) => failed.push([err.message, p.id]), ms: 10_000, timers });
  w.stage({ id: 'a' });
  timers.fire();
  await w.settled();
  assert.deepEqual(failed, [['offline', 'a']]);
  assert.equal(w.pending(), null);
});

// ---------- the title of an idea of his own ----------
test('titleProblem follows the server rule: 5 to 120 characters after trimming', () => {
  assert.equal([TITLE_MIN, TITLE_MAX].join('-'), '5-120');
  assert.equal(titleProblem('   '), 'empty');
  assert.equal(titleProblem(' abcd '), 'short');
  assert.equal(titleProblem('abcde'), null);
  assert.equal(titleProblem('x'.repeat(120)), null);
  assert.equal(titleProblem('x'.repeat(121)), 'long');
  assert.equal(titleProblem(undefined), 'empty');
});

// ---------- the key map ----------
const ev = (key, over = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...over });
const ctx = (over = {}) => ({ singleKeys: true, typing: false, dialogOpen: false, interactive: false, onCurrentRow: false, inZone: true, ...over });

test('keys: J/K and the arrows move, Enter starts, L is Later, X drops, U undoes', () => {
  const k = (e, c) => triageKey(e, ctx(c));
  assert.equal(k(ev('j')), 'next');
  assert.equal(k(ev('k')), 'previous');
  assert.equal(k(ev('ArrowDown')), 'next');
  assert.equal(k(ev('ArrowUp')), 'previous');
  assert.equal(k(ev('Enter')), 'start');
  assert.equal(k(ev('l')), 'later');
  assert.equal(k(ev('x')), 'drop');
  assert.equal(k(ev('u')), 'undo');
  assert.equal(k(ev('J')), 'next', 'caps lock does not matter');
});

test('keys: nothing fires while typing, in a dialog, or with Ctrl, Alt or Cmd held', () => {
  for (const c of [{ typing: true }, { dialogOpen: true }]) assert.equal(triageKey(ev('x'), ctx(c)), null);
  for (const m of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(triageKey(ev('x', { [m]: true }), ctx()), null);
  assert.equal(triageKey(ev('q'), ctx()), null);
});

test('keys: with single-key shortcuts off the letters stop, Enter and the arrows still work (WCAG 2.1.4)', () => {
  const off = ctx({ singleKeys: false });
  for (const l of ['j', 'k', 'l', 'x', 'u']) assert.equal(triageKey(ev(l), off), null, l);
  assert.equal(triageKey(ev('Enter'), off), 'start');
  assert.equal(triageKey(ev('ArrowDown'), off), 'next');
});

test('keys: Enter on a button or link is the browser\'s; Enter on the open idea\'s own row starts it', () => {
  assert.equal(triageKey(ev('Enter'), ctx({ interactive: true })), null);
  assert.equal(triageKey(ev('Enter'), ctx({ interactive: true, onCurrentRow: true })), 'start');
});

test('keys: Start, Later and Drop need focus in the queue (or nowhere); moving and Undo work from anywhere on the page', () => {
  // after a route change focus is on the page heading: a stray Enter or X must not start or drop an idea
  const away = ctx({ inZone: false });
  for (const key of ['Enter', 'x', 'l']) assert.equal(triageKey(ev(key), away), null, key);
  for (const [key, action] of [['j', 'next'], ['k', 'previous'], ['ArrowDown', 'next'], ['u', 'undo']]) assert.equal(triageKey(ev(key), away), action, key);
});

// ---------- the visible rows ----------
const model = await import('../public/v2/features/ideas/ideas.model.js');

test('windowOf shows every row when there are few, else 9 rows that always include the open one', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `i${i}`);
  assert.deepEqual(model.windowOf(ids.slice(0, 5), 'i2', 9), { start: 0, end: 5 });
  for (const [cur, start] of [['i0', 0], ['i3', 0], ['i10', 6], ['i19', 11]]) {
    const w = model.windowOf(ids, cur, 9);
    assert.equal(w.start, start, cur);
    assert.equal(w.end - w.start, 9);
    assert.ok(ids.indexOf(cur) >= w.start && ids.indexOf(cur) < w.end, `${cur} is inside`);
  }
  assert.deepEqual(model.windowOf([], null, 9), { start: 0, end: 0 });
});

// ---------- the markup (a tiny document stub: the primitives import the v1 lib.js, which reads `document` once) ----------
globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const V = await import('../public/v2/features/ideas/ideas.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const count = (hay, re) => [...String(hay).matchAll(re)].length;
const viewOf = (list) => queueView(createQueue(list));

test('the page has ONE primary button (Start video), one open row, and the keys named on the buttons', () => {
  const out = String(V.pageHtml(viewOf(ideas(4)), 2));
  assert.equal(count(out, /\bbtn-primary\b/g), 1);
  assert.match(out, /data-action="start"[^>]*aria-keyshortcuts="Enter"/);
  assert.equal(count(out, /aria-current="true"/g), 1);
  assert.equal(count(out, /class="id-row"/g), 4);
  assert.match(out, /4 ideas to sort\./);
  assert.match(out, /2 videos are being written\./);
  assert.doesNotMatch(out, /undefined|\{n\}|\{done\}|\{left\}/);
});

test('a title or a source name from the data can never become markup; Hinglish is tagged', () => {
  const bad = toIdea(topic({ title: '<img src=x onerror=alert(1)> Gemini mein search', evidence: [{ publisher: '<b>Pub</b>', title: '<script>x</script>', url: 'https://ok.example/a', claims: [] }] }), NOW);
  const out = String(V.pageHtml(viewOf([bad]), 0));
  assert.doesNotMatch(out, /<img|<script|<b>/);
  assert.match(out, /&lt;img/);
  assert.equal(count(out, /lang="hi-Latn"/g), 2, 'the row and the heading');
  assert.match(out, /href="https:\/\/ok\.example\/a" target="_blank" rel="noopener noreferrer"/);
});

test('few sources get a plain warning; three or more get none; no source says so', () => {
  const one = (urls) => String(V.pageHtml(viewOf([toIdea(topic({ evidence: urls.map((p) => ({ publisher: p, title: 't', url: `https://${p}.example/`, claims: [] })) }), NOW)]), 0));
  assert.match(one(['a', 'b']), /Only 2 sources so far/);
  assert.match(one([]), /No source yet/);
  assert.doesNotMatch(one(['a', 'b', 'c']), /id-nudge/);
});

test('a quiet "More tools" link to #/ideas/tools sits with the page actions, with or without ideas, and adds no primary button', () => {
  const link = /<a class="btn btn-quiet" href="#\/ideas\/tools">More tools<\/a>/;
  assert.match(String(V.pageHtml(viewOf(ideas(4)), 0)), link);
  assert.match(String(V.pageHtml(viewOf([]), 0)), link);
  assert.equal(count(V.actionsHtml({ hasIdeas: true }), /<a /g), 1);
});

test('only nine rows are drawn; the rest are counted in words', () => {
  const out = String(V.pageHtml(viewOf(ideas(20)), 0));
  assert.equal(count(out, /class="id-row"/g), 9);
  assert.match(out, /And 11 more in the queue/);
});

test('the empty queue has one primary (Start your own video) and its own header without that button', () => {
  const out = String(V.pageHtml(viewOf([]), 0));
  assert.equal(count(out, /\bbtn-primary\b/g), 1);
  assert.equal(count(out, /data-action="own"/g), 1);
  assert.match(out, /No more ideas today/);
  assert.match(out, /Nothing to sort\./);
});

test('the Writing line: nothing at 0, singular at 1, a link to the writing list', () => {
  assert.doesNotMatch(String(V.writingHtml(0)), /being written/);
  assert.match(String(V.writingHtml(1)), /1 video is being written\./);
  assert.match(String(V.writingHtml(5)), /href="#\/videos\?stage=writing"/);
  assert.doesNotMatch(String(V.writingHtml(null)), /being written/);
});

test('the fact check names the sources that disagree and escapes every quote', () => {
  const out = String(V.factsHtml({ summary: '1 fact confirmed', confirmed: [{ quote: '<i>25 GB</i>', card: 'Card A', also: 'Card B', disputed: true, sayInstead: 'about 25 GB' }], disputes: [{ context: 'size', values: ['25 GB', '30 GB'], useInstead: 'about 25 GB' }], doNotUse: [{ url: 'https://x.example/', reason: 'could not load' }] }));
  assert.doesNotMatch(out, /<i>/);
  assert.match(out, /size: 25 GB vs 30 GB/);
  assert.match(out, /Not used: https:\/\/x\.example\//);
  assert.match(String(V.factsHtml({ summary: '0 facts', confirmed: [], disputes: [], doNotUse: [] })), /No fact is confirmed by 2 independent sources/);
});

test('every word of the page is in strings/en.js block `ideas`', () => {
  const T = STRINGS.ideas;
  for (const key of ['title', 'summary', 'writing', 'actions', 'queue', 'focus', 'facts', 'buttons', 'toasts', 'empty', 'own']) assert.ok(T[key], `ideas.${key}`);
});

// ---------- the data calls ----------
const api = await import('../public/v2/features/ideas/ideas.api.js');
const snapshotOf = (writing, paused = false) => ({ counts: { writing }, problems: paused ? [{ id: 'worker-paused' }] : [] });

test('loadIdeas reads the candidate topics once, builds the queue, and takes Writing and the paused flag from the shared snapshot', async () => {
  const calls = [];
  const appData = { load: async () => {}, store: { get: () => ({ snapshot: snapshotOf(3, true) }) } };
  const out = await api.loadIdeas({ appData, ask: (key, fetcher) => fetcher(), api: async (m, p) => { calls.push(`${m} ${p}`); return [topic(), topic()]; }, now: NOW });
  assert.deepEqual(calls, ['GET /api/topics?status=candidate']);
  assert.equal(out.ideas.length, 2);
  assert.equal(out.writing, 3);
  assert.equal(out.workerPaused, true);
});

test('a failing shared load never blanks Ideas; a failing topics read does; a route change (AbortError) is passed on', async () => {
  const ok = (extra = {}) => ({ appData: { load: async () => { throw new Error('later'); }, store: { get: () => ({ snapshot: null }) } }, ask: (k, f) => f(), api: async () => [topic()], now: NOW, ...extra });
  const out = await api.loadIdeas(ok());
  assert.equal(out.ideas.length, 1);
  assert.equal(out.writing, null, 'unknown, not 0');
  await assert.rejects(api.loadIdeas(ok({ api: async () => { throw new Error('offline'); } })), /offline/);
  const aborted = Object.assign(new Error('x'), { name: 'AbortError' });
  await assert.rejects(api.loadIdeas(ok({ appData: { load: async () => { throw aborted; }, store: { get: () => ({ snapshot: null }) } } })), (e) => e.name === 'AbortError');
});

test('startOwn makes the topic with a trimmed title and then starts it; ids are encoded; a drop sends an empty body', async () => {
  const calls = [];
  const fake = async (method, path, body) => { calls.push([method, path, body]); return method === 'POST' && path === '/api/topics' ? { id: 'top 1' } : {}; };
  await api.startOwn(fake, '  A video about one trick  ');
  await api.dropTopic(fake, 'a/b');
  assert.deepEqual(calls, [
    ['POST', '/api/topics', { title: 'A video about one trick' }],
    ['POST', '/api/topics/top%201/produce', undefined],
    ['POST', '/api/topics/a%2Fb/dismiss', {}],
  ]);
});

// ---------- fix round: a retry of his own topic, and a list the server cut ----------
test('a failed start of a topic of his own is retried WITHOUT making the topic twice', async () => {
  const calls = [];
  let failProduce = true;
  const fake = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST' && path === '/api/topics') return { id: 'top1' };
    if (path.endsWith('/produce') && failProduce) { failProduce = false; throw new Error('server busy'); }
    return {};
  };
  const made = new Map();
  await assert.rejects(api.startOwn(fake, 'A video about one trick', made), /server busy/);
  await api.startOwn(fake, '  A video about one trick ', made);
  assert.deepEqual(calls, ['POST /api/topics', 'POST /api/topics/top1/produce', 'POST /api/topics/top1/produce'], 'the topic is created once');
  await api.startOwn(fake, 'A video about one trick', made);
  assert.equal(calls.filter((c) => c === 'POST /api/topics').length, 2, 'after a success the same words make a new topic');
});

test('a different title after a failure makes its own topic', async () => {
  const made = new Map();
  const ids = ['a', 'b'];
  const calls = [];
  const fake = async (m, p) => { calls.push(p); if (p === '/api/topics') return { id: ids.shift() }; if (p.includes('/a/')) throw new Error('x'); return {}; };
  await assert.rejects(api.startOwn(fake, 'First idea here', made));
  await api.startOwn(fake, 'Second idea here', made);
  assert.deepEqual(calls, ['/api/topics', '/api/topics/a/produce', '/api/topics', '/api/topics/b/produce']);
});

test('loadIdeas says when the server cut the list at its cap', async () => {
  const appData = { load: async () => {}, store: { get: () => ({ snapshot: null }) } };
  const rows = (n) => Array.from({ length: n }, () => topic());
  const run = (n) => api.loadIdeas({ appData, ask: (k, f) => f(), api: async () => rows(n), now: NOW });
  assert.equal(api.TOPICS_CAP, 200);
  assert.equal((await run(199)).capped, false);
  assert.equal((await run(200)).capped, true);
});

test('a capped list says "N or more" in the summary and the counts', () => {
  const plain = String(V.pageHtml(queueView(createQueue(ideas(5))), 0));
  const capped = String(V.pageHtml(queueView(createQueue(ideas(5), { capped: true })), 0));
  assert.match(plain, /5 ideas to sort\./);
  assert.doesNotMatch(plain, /or more/);
  assert.match(capped, /5 or more ideas to sort\./);
  assert.match(capped, /5 or more left/);
  assert.match(capped, /0 done, 5 or more left/);
  assert.equal(queueView(createQueue(ideas(2), { capped: true })).capped, true);
});

// ---------- fix round: real-data preview ----------
test('the poster title is cut at a word and ends with an ellipsis, never in the middle of a word', () => {
  const idea = toIdea(topic({ title: 'Google expands AI Search ads globally as core ad growth slows' }), NOW);
  const out = String(V.pageHtml(viewOf([idea]), 0));
  assert.match(out, /class="ps-title">Google expands AI Search ads…</);
  assert.doesNotMatch(out, /globa[^l]|globa</);
  const short = String(V.pageHtml(viewOf([toIdea(topic({ title: 'Short title: with a colon' }), NOW)]), 0));
  assert.match(short, /class="ps-title">Short title</, 'a title with a colon keeps the part before it');
});

test('the fact check is offered only when there is a source to check; with none, the page already says so in one line', () => {
  const withLinks = String(V.pageHtml(viewOf([toIdea(topic(), NOW)]), 0));
  assert.match(withLinks, /<details class="id-facts"/);
  const none = String(V.pageHtml(viewOf([toIdea(topic({ evidence: [] }), NOW)]), 0));
  assert.doesNotMatch(none, /id-facts|Check the facts/);
  assert.match(none, /No source yet\./);
});
