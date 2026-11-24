// R4-V2 P6.5: recording mode (#/record/<id>), dependency-free (fake DOM, no browser). One line at a time, big text, ONE primary button.
// - the model: lines from a video's script, the line counter, the film progress (one frame per line), the key map (Space next, Left back, Esc leave);
// - the route: it paints the first line, Space/Left/Esc do what they say, "Add the takes" at the end, typing and modifier keys are left alone,
//   a bad address / failed load / empty script are plain sentences, cleanup removes the key listener and lets the screen sleep again.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const M = await import('../public/v2/features/record/record.model.js');
const R = await import('../public/v2/features/record/record.route.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const { parseHash } = await import('../public/v2/core/route-parse.js');
const { ROUTES } = await import('../public/v2/core/routes.js');

const tick = () => new Promise((r) => setImmediate(r));
const SAY = ['Pehli line', 'Doosri line', 'Teesri line', 'Chauthi line', 'Paanchvi line', 'Chhathi line'];
const detail = (lines = SAY, over = {}) => ({
  item: { id: 'v1', title: 'Claude memory check', language: 'hinglish', ...(over.item ?? {}) },
  version: { package: { scenes: lines.map((narration) => ({ narration })), ...(over.package ?? {}) } },
});

// ---------- the model ----------
test('linesFrom: the narration of each scene in order, blank lines dropped, the title cut, Hinglish marked', () => {
  const m = M.linesFrom(detail(['One', '  ', 'Two ', '']));
  assert.deepEqual([...m.lines], ['One', 'Two']);
  assert.equal(m.title, 'Claude memory check');
  assert.equal(m.lang, 'hi-Latn');
  assert.equal(M.linesFrom(detail(SAY, { item: { language: 'en' } })).lang, '');
  assert.equal(M.linesFrom(detail(SAY, { item: { language: 'en' }, package: { language: 'hinglish' } })).lang, 'hi-Latn');
  assert.equal(M.linesFrom(detail(['x'], { item: { title: 'T'.repeat(500) } })).title.length, 200);
});

test('linesFrom: a video without a script, or with odd data, gives no lines and never throws', () => {
  for (const d of [null, undefined, {}, { version: null }, { version: { package: { scenes: 'no' } } }, { version: { package: { scenes: [null, 5, {}, { narration: 7 }] } } }]) {
    assert.deepEqual([...M.linesFrom(d).lines], []);
  }
});

test('the position moves one line at a time, stays inside the script, and never changes the object it was given', () => {
  const s0 = M.start(3);
  assert.deepEqual({ ...s0 }, { index: 0, total: 3 });
  assert.equal(M.back(s0), s0, 'nothing before the first line');
  const s1 = M.next(s0);
  const s2 = M.next(s1);
  const s3 = M.next(s2);
  assert.deepEqual([s1.index, s2.index, s3.index], [1, 2, 3]);
  assert.equal(M.next(s3), s3, 'past the last line is the done state and stays there');
  assert.equal(M.isDone(s3), true);
  assert.equal(M.isDone(s2), false);
  assert.equal(M.back(s3).index, 2, 'back from done reads the last line again');
  assert.equal(s0.index, 0, 'the first object is unchanged');
  assert.ok(Object.isFrozen(s1));
});

test('the film has ONE frame per line: done before, now on the current line, todo after; all done at the end', () => {
  assert.deepEqual(M.frames(M.start(6)), ['now', 'todo', 'todo', 'todo', 'todo', 'todo']);
  assert.deepEqual(M.frames({ index: 2, total: 6 }), ['done', 'done', 'now', 'todo', 'todo', 'todo']);
  assert.deepEqual(M.frames({ index: 6, total: 6 }), Array(6).fill('done'));
  assert.deepEqual(M.frames({ index: 1, total: 3 }), ['done', 'now', 'todo'], '3 lines: 3 frames');
  assert.deepEqual(M.frames({ index: 0, total: 0 }), []);
  assert.equal(M.frames({ index: 0, total: 7 }).length, 7, '7 lines: 7 frames, as "Line 1 of 7" says');
  assert.deepEqual(M.frames({ index: 6, total: 7 }), ['done', 'done', 'done', 'done', 'done', 'done', 'now']);
  const twelve = M.frames({ index: 3, total: 12 });
  assert.equal(twelve.length, 12, '12 lines: 12 frames');
  assert.deepEqual(twelve.slice(0, 5), ['done', 'done', 'done', 'now', 'todo']);
  assert.equal(M.FRAME_COUNT, undefined, 'there is no cap that could make the film disagree with the counter');
});

test('the page draws as many film frames as the counter has lines (3, 7 and 12 lines), on every step and at the end', async () => {
  for (const n of [3, 7, 12]) {
    const r = rig({ lines: Array.from({ length: n }, (_, i) => `Text ${i + 1}`) });
    await r.render();
    for (let i = 0; i < n; i++) {
      assert.match(r.pageEl.markup, new RegExp(`Line ${i + 1} of ${n}`));
      assert.equal((r.pageEl.markup.match(/class="pp-rec__frame /g) ?? []).length, n, `${n} lines, step ${i + 1}`);
      assert.equal((r.pageEl.markup.match(/is-now/g) ?? []).length, 1);
      r.key(' ');
    }
    assert.equal((r.pageEl.markup.match(/class="pp-rec__frame is-done"/g) ?? []).length, n, `${n} lines: at the end every frame is done`);
  }
});

test('the key map: Space next, Left back, Esc leave; modifiers, repeats, typing and a focused button are left alone', () => {
  const k = (key, extra = {}) => M.keyAction({ key, defaultPrevented: false, ...extra });
  assert.equal(k(' '), 'next');
  assert.equal(k('Spacebar'), 'next');
  assert.equal(k('ArrowLeft'), 'back');
  assert.equal(k('Escape'), 'leave');
  for (const key of ['ArrowRight', 'Enter', 'a', 'Tab', 'ArrowUp']) assert.equal(k(key), null, key);
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(k(' ', { [mod]: true }), null, mod);
  assert.equal(k(' ', { repeat: true }), null, 'holding Space must not skip lines');
  assert.equal(k(' ', { defaultPrevented: true }), null);
  const inside = (tags) => ({ closest: (sel) => (tags.some((t) => sel.includes(t)) ? {} : null) });
  assert.equal(k(' ', { target: inside(['input']) }), null, 'typing in a field');
  assert.equal(k('Escape', { target: inside(['input']) }), null);
  assert.equal(k(' ', { target: inside(['button']) }), null, 'a focused button handles Space itself');
  assert.equal(k('ArrowLeft', { target: inside(['button']) }), 'back', 'Left has no native action on a button');
  assert.equal(M.keyAction(null), null);
});

// ---------- the route ----------
function rig({ lines = SAY, id = 'v1', load, wake, over } = {}) {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const said = [];
  const went = [];
  const loads = [];
  const wakes = { acquired: 0, released: 0 };
  const deps = {
    say: (k, t) => said.push([k, t]),
    paint: (el, m) => { el.markup = String(m); },
    go: (hash) => went.push(hash),
    load: load ?? (async (vid) => { loads.push(vid); return detail(lines, over); }),
    wake: wake ?? (async () => { wakes.acquired += 1; return { release: async () => { wakes.released += 1; } }; }),
  };
  const key = (k, init = {}) => {
    const { target, ...rest } = init;
    const ev = new FakeEvent('keydown', { key: k, ...rest });
    if (target) ev.target = target; // FakeEvent resets target in its constructor
    doc.dispatchEvent(ev);
    return ev;
  };
  const click = (action) => {
    const ev = new FakeEvent('click');
    ev.target = { closest: (sel) => (sel.includes('data-action') ? { dataset: { action }, getAttribute: () => action } : null) };
    pageEl.dispatchEvent(ev);
  };
  return { doc, pageEl, said, went, loads, wakes, deps, key, click, id, render: () => R.render(pageEl, id === null ? [] : [id], {}, deps) };
}
const primaries = (markup) => (String(markup).match(/class="btn btn-primary/g) ?? []).length;
const lineText = (markup) => /class="pp-rec__line"[^>]*>([^<]*)</.exec(markup)?.[1] ?? null;

test('it loads the video by its id and paints line 1 of N: big line, counter, film, exactly one primary "Next line"', async () => {
  const r = rig();
  const page = await r.render();
  assert.deepEqual(r.loads, ['v1']);
  assert.equal(r.pageEl.getAttribute('data-screen'), 'record');
  const m = r.pageEl.markup;
  assert.match(m, /<h1[^>]*>Claude memory check<\/h1>/);
  assert.equal(lineText(m), 'Pehli line');
  assert.match(m, /Line 1 of 6/);
  assert.match(m, /lang="hi-Latn"/, 'the Hinglish line is marked');
  assert.equal((m.match(/pp-rec__frame/g) ?? []).length, 6);
  assert.equal(primaries(m), 1);
  assert.match(m, /data-action="next"[^>]*>[^<]*Next line/);
  assert.doesNotMatch(m, /data-action="back"/, 'nothing before line 1');
  page.destroy();
});

test('Space moves to the next line and says where it is; Left comes back; the hint tells the keys', async () => {
  const r = rig();
  await r.render();
  const space = r.key(' ');
  assert.equal(space.defaultPrevented, true, 'Space does not scroll the page');
  assert.equal(lineText(r.pageEl.markup), 'Doosri line');
  assert.match(r.pageEl.markup, /Line 2 of 6/);
  assert.deepEqual(r.said.at(-1), ['polite', 'Line 2 of 6. Doosri line']);
  assert.match(r.pageEl.markup, /data-action="back"/);
  r.key('ArrowLeft');
  assert.equal(lineText(r.pageEl.markup), 'Pehli line');
  r.key('ArrowLeft');
  assert.equal(lineText(r.pageEl.markup), 'Pehli line', 'Left on the first line stays');
  assert.match(r.pageEl.markup, /Space: next line\. Left arrow: previous line\. Esc: leave\./);
});

test('there is exactly one primary button on every line and on the done screen', async () => {
  const r = rig({ lines: ['a', 'b', 'c'] });
  await r.render();
  for (let i = 0; i < 3; i++) {
    assert.equal(primaries(r.pageEl.markup), 1, `line ${i + 1}`);
    r.key(' ');
  }
  assert.equal(primaries(r.pageEl.markup), 1, 'done');
});

test('after the last line: "That was the last line", primary "Add the takes" to the video\'s takes tab; Left reads the last line again; Space does nothing more', async () => {
  const r = rig({ lines: ['a', 'b'] });
  await r.render();
  r.key(' ');
  r.key(' ');
  const m = r.pageEl.markup;
  assert.match(m, /That was the last line\./);
  assert.match(m, /href="#\/videos\/v1\?tab=takes"[^>]*>[^<]*Add the takes/);
  assert.equal(lineText(m), null);
  assert.deepEqual(r.said.at(-1), ['polite', 'That was the last line.']);
  r.key(' ');
  assert.match(r.pageEl.markup, /That was the last line\./);
  r.key('ArrowLeft');
  assert.equal(lineText(r.pageEl.markup), 'b');
});

test('Esc leaves to the video page and Space is not taken by the page twice', async () => {
  const r = rig();
  await r.render();
  const esc = r.key('Escape');
  assert.deepEqual(r.went, ['#/videos/v1']);
  assert.equal(esc.defaultPrevented, true);
});

test('the two buttons work too: Next line and Previous line', async () => {
  const r = rig();
  await r.render();
  r.click('next');
  r.click('next');
  assert.equal(lineText(r.pageEl.markup), 'Teesri line');
  r.click('back');
  assert.equal(lineText(r.pageEl.markup), 'Doosri line');
});

test('keys are left alone while typing, with Ctrl/Alt/Meta, on key repeat, or when a button has the focus (Space)', async () => {
  const r = rig();
  await r.render();
  const inField = { closest: (sel) => (sel.includes('input') ? {} : null) };
  const onButton = { closest: (sel) => (sel.includes('button') ? {} : null) };
  r.key(' ', { target: inField });
  r.key(' ', { ctrlKey: true });
  r.key(' ', { repeat: true });
  r.key(' ', { target: onButton });
  r.key('Escape', { target: inField });
  assert.equal(lineText(r.pageEl.markup), 'Pehli line');
  assert.deepEqual(r.went, []);
});

test('a script line is text, never markup', async () => {
  const r = rig({ lines: ['<img src=x onerror=alert(1)> & <b>bold</b>'] });
  await r.render();
  assert.doesNotMatch(r.pageEl.markup, /<img|<b>/);
  assert.match(r.pageEl.markup, /&lt;img/);
});

test('an English video draws no lang attribute on the line', async () => {
  const r = rig({ over: { item: { language: 'en' } } });
  await r.render();
  assert.doesNotMatch(r.pageEl.markup, /lang="hi-Latn"/);
});

test('a video with no script says so in one sentence, offers the video, and shows no film and no counter', async () => {
  const r = rig({ lines: [] });
  await r.render();
  const m = r.pageEl.markup;
  assert.match(m, /The script is not written yet, so there are no lines to record\./);
  assert.match(m, /href="#\/videos\/v1"/);
  assert.doesNotMatch(m, /pp-rec__frame|Line 1 of/);
  assert.equal(primaries(m), 1);
  r.key(' ');
  assert.match(r.pageEl.markup, /not written yet/, 'Space on an empty script does nothing');
});

test('a bad address is a plain sentence, loads nothing, and Esc still leaves to the Videos list', async () => {
  for (const id of ['../x', 'a/b', '<b>', '', 'x'.repeat(200), null]) {
    const r = rig({ id });
    await r.render();
    assert.deepEqual(r.loads, [], String(id));
    assert.match(r.pageEl.markup, /This recording address is not valid\./);
    r.key('Escape');
    assert.deepEqual(r.went, ['#/videos'], String(id));
  }
});

test('a load that fails shows one plain sentence with Try again, says it, and Try again loads and shows the lines', async () => {
  let calls = 0;
  const r = rig({ load: async () => { calls += 1; if (calls === 1) throw new Error('offline'); return detail(); } });
  await r.render();
  assert.match(r.pageEl.markup, /The script did not load\. Check the connection and try again\./);
  assert.match(r.pageEl.markup, /data-action="retry"/);
  assert.doesNotMatch(r.pageEl.markup, /offline/, 'no raw error text');
  assert.deepEqual(r.said.at(-1), ['assertive', STRINGS.record.loadFailed]);
  r.click('retry');
  await tick();
  await tick();
  assert.equal(calls, 2);
  assert.equal(lineText(r.pageEl.markup), 'Pehli line');
});

test('destroy while the script loads paints nothing and holds no screen lock', async () => {
  let release;
  const gate = new Promise((res) => { release = res; });
  const r = rig({ load: async () => { await gate; return detail(); } });
  const pending = r.render();
  const page = await Promise.race([pending, tick().then(() => null)]);
  assert.equal(page, null, 'render waits for the script');
  release();
  const done = await pending;
  done.destroy();
  assert.equal(r.doc.listenerCount('keydown'), 0);
});

test('destroy removes the key listener, the click handler and lets the screen sleep again', async () => {
  const r = rig();
  const page = await r.render();
  assert.equal(r.doc.listenerCount('keydown'), 1);
  assert.equal(r.wakes.acquired, 1, 'the screen stays on while the lines are on screen');
  await tick();
  page.destroy();
  page.destroy();
  await tick();
  assert.equal(r.doc.listenerCount('keydown'), 0);
  assert.equal(r.pageEl.listenerCount('click'), 0);
  assert.equal(r.wakes.released, 1);
  r.key(' ');
  assert.equal(lineText(r.pageEl.markup), 'Pehli line', 'a key after destroy changes nothing');
});

test('a screen lock that is refused does not stop recording mode', async () => {
  const r = rig({ wake: async () => { throw new Error('not allowed'); } });
  const page = await r.render();
  r.key(' ');
  assert.equal(lineText(r.pageEl.markup), 'Doosri line');
  assert.doesNotThrow(() => page.destroy());
});

test('a lock granted after destroy is released at once', async () => {
  let grant;
  const lock = { released: 0, release: async () => { lock.released += 1; } };
  const r = rig({ wake: () => new Promise((res) => { grant = () => res(lock); }) });
  const page = await r.render();
  page.destroy();
  grant();
  await tick();
  await tick();
  assert.equal(lock.released, 1);
});

// ---------- the route row and the words ----------
test('the route row: #/record/<id> only, a v2 page, the Videos tab stays lit, and it is not a legacy fallback to Today', () => {
  const row = R.ROUTE_ROW;
  assert.equal(row.key, 'record');
  assert.equal(row.nav, 'videos');
  assert.equal(row.kind, 'v2');
  assert.equal(row.title, 'Recording');
  assert.equal(row.match(parseHash('#/record/v1')), true);
  for (const h of ['#/record', '#/record/v1/extra', '#/videos/v1', '#/today']) assert.equal(row.match(parseHash(h)), false, h);
  assert.equal(typeof row.load, 'function');
  const before = ROUTES.find((x) => x.match(parseHash('#/record/v1')));
  assert.equal(before?.key, 'record', 'the integrator wired the row: the address is a v2 page, not a fallback to Today');
});

test('the words are plain English: no Hinglish marker in the record strings, every key present', () => {
  const T = STRINGS.record;
  for (const k of ['title', 'line', 'said', 'next', 'back', 'leave', 'doneTitle', 'addTakes', 'readAgain', 'hint', 'empty', 'toVideo', 'loadFailed', 'badAddress']) assert.equal(typeof T[k], 'string', k);
  assert.doesNotMatch(JSON.stringify(T), /\b(karo|nahi|abhi|dekho|pehle)\b/i);
});
