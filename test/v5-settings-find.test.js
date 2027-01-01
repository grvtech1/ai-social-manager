// UI3 step 5a (review F11): finding a setting by its name, its help words or a common other word, and the few settings on top.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, createEditStore, defOf } from '../public/v5/features/settings/settings.model.js';
import { INDEX, QUICK } from '../public/v5/features/settings/find.index.js';
import { search, waitsFor } from '../public/v5/features/settings/find.model.js';
import { findView, quickValue, quickView, resultsView } from '../public/v5/features/settings/find.view.js';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { find as T } from '../public/v5/strings/en.find.js';

const top = (query, n = 3) => search(INDEX, query).slice(0, n).map(e => e.id);
const store = (settings = {}) => createEditStore({ settings, memory: {} });
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('every field of the screen is in the list once, with real words', () => {
  const fields = CARDS.flatMap(c => c.defs.map(d => d.path));
  assert.ok(fields.length >= 201);
  assert.deepEqual(INDEX.filter(e => e.path).map(e => e.path).toSorted(), fields.toSorted());
  assert.equal(new Set(INDEX.map(e => e.id)).size, INDEX.length);
  for (const e of INDEX) assert.ok(e.label && e.label !== e.path && e.place && !/undefined|null/.test(e.label + e.place + e.hint), e.id);
});

test('every setting is among the 8 shown results for its own name', () => {
  // The page shows the first 8 results, so a setting further down is not found. Every live part (keys, accounts, jobs) counts too.
  for (const e of INDEX) assert.ok(top(e.label, 8).includes(e.id), `${e.label}: ${top(e.label, 8)}`);
  for (const name of ['Caption size', 'Usual posting time', 'Emergency stop', 'Kaggle accounts']) {
    assert.equal(search(INDEX, name)[0].label, name);
  }
});

test('common other words find the setting', () => {
  const cases = { subtitle: 'production.captions.style', 'font size': 'production.captions.fontSize', whoosh: 'production.sfx.enabled',
    sfx: 'production.sfx.enabled', schedule: 'publishing.postTimes.youtube', 'upload time': 'publishing.postTimes.youtube',
    'max cost': 'budget.dailyUsd', silence: 'production.tighten.enabled', selfie: 'presenter.background', gpu: 'cloud.enabled',
    colour: 'brand.colors.accent', color: 'brand.colors.accent', autopost: 'publishing.mode' };
  for (const [query, id] of Object.entries(cases)) assert.ok(top(query, 5).includes(id), `${query}: ${top(query, 5)}`);
  assert.ok(top('gemini api key').includes('part:keys:gemini_api_key'));
  assert.ok(top('password youtube', 6).length > 0);
  assert.ok(top('telegram').includes('part:accounts:telegram'));
});

test('a whole word is ahead of the start of a longer word, and an often changed setting is ahead of its equals', () => {
  assert.equal(top('face')[0], 'presenter.focusY');
  assert.equal(top('time')[0], 'publishing.postTimes.youtube');
  assert.equal(top('voice')[0], 'production.voice.provider');
});

test('a section is found by its name, and still by the name it had before', () => {
  const was = { personalization: 'personal', safety: 'safety', operations: 'operations', system: 'system', 'publishing rules': 'rules', 'reel engine and sound': 'reel-engine', 'brand and look': 'brand', 'voice and video': 'voice' };
  for (const [query, id] of Object.entries(was)) assert.ok(top(query, 8).includes(`part:group:section-${id}`), `${query}: ${top(query, 8)}`);
  assert.equal(top('backups and repairs')[0], 'part:group:section-operations');
});

test('the six notes say the value the way he would', () => {
  assert.equal(quickValue('publishing.postTimes.youtube', '18:30'), '6:30 pm');
  assert.equal(quickValue('publishing.mode', 'export_only'), 'I post by hand, the app makes the files');
  assert.equal(quickValue('production.voice.provider', 'kokoro'), 'Kokoro, free, on this laptop');
  assert.equal(quickValue('publishing.mode', 'constructor'), 'constructor', 'an odd value stays what it is');
});

test('help words and the names of the choices find a setting too', () => {
  assert.ok(top('soft whoosh card').includes('production.sfx.enabled'));
  assert.ok(top('kokoro', 6).includes('production.voice.provider'));
});

test('all words must fit, small words and letter case do not matter, and nonsense finds nothing', () => {
  assert.deepEqual(top('CAPTION   size'), top('caption size'));
  assert.deepEqual(top('the size of my captions'), top('size captions'));
  assert.deepEqual(search(INDEX, 'caption zebra'), []);
  for (const empty of ['', '   ', '?', null]) assert.deepEqual(search(INDEX, empty), []);
});

test('a setting that waits on another choice says which one, and only while it waits', () => {
  const speed = INDEX.find(e => e.path === 'production.voice.kokoroSpeed');
  assert.equal(waitsFor(speed, store({ production: { voice: { provider: 'kokoro' } } })), null);
  assert.deepEqual(waitsFor(speed, store({ production: { voice: { provider: 'sapi' } } })).path, 'production.voice.provider');
  const row = text(resultsView([speed], { query: 'speed', store: store({ production: { voice: { provider: 'sapi' } } }) }));
  assert.ok(row.includes(V2.settingsB.f['production.voice.provider'].label), row);
});

test('results are buttons with the name and the place; more than eight are counted; none is said plainly', () => {
  const out = String(resultsView(INDEX.slice(0, 11), { query: 'x', store: store() }));
  assert.equal(out.match(/<button[^>]*data-find=/g).length, 8);
  assert.ok(text(out).includes('3 more'));
  assert.ok(text(out).includes(INDEX[0].place));
  const none = String(resultsView([], { query: '<b>zebra', store: store() }));
  assert.ok(none.includes('Nothing found for “&lt;b&gt;zebra”.'), none);
  assert.ok(none.includes(T.noneHelp));
  assert.equal(String(resultsView([], { query: '  ', store: store() })), '');
});

test('the few settings on top are real fields, are short cuts and not second controls, and show the value now', () => {
  assert.equal(QUICK.length, 6);
  for (const path of QUICK) assert.ok(defOf(path), path);
  const s = store({ publishing: { postTimes: { youtube: '18:30' } }, production: { sfx: { enabled: true } } });
  const before = String(quickView(s));
  assert.ok(text(before).includes('6:30 pm') && text(before).includes('On'));
  assert.doesNotMatch(before, /<input|<select|role="switch"|data-path/);
  s.apply('publishing.postTimes.youtube', '19:00', null);
  assert.ok(text(quickView(s)).includes('7:00 pm'));
});

test('the caption tile says how a new video will look, not the name of the inner style', () => {
  const tile = (captions) => text(quickView(store({ production: { captions } }))).match(/Caption look\s*(.*?)\s*Change/)?.[1];
  assert.equal(tile({ style: 'chunk', highlightStyle: 'colour', highlightWord: true }), 'Paper strip', 'nothing chosen by him: every new video starts with it');
  assert.equal(tile({ style: 'chunk', highlightStyle: 'highlighter', highlightWord: true }), 'Bold yellow', 'his own choice stays');
  assert.equal(tile({ style: 'chunk', highlightStyle: 'colour', highlightWord: false }), 'Clean');
  assert.equal(tile({ style: 'kinetic', highlightStyle: 'colour', highlightWord: true }), 'Word by word');
});

test('the search box has a name, its own status line and no inline style', () => {
  const out = String(findView(store()));
  assert.match(out, /<label[^>]*for="set-find-in"/);
  assert.match(out, /type="search"[^>]*id="set-find-in"|id="set-find-in"[^>]*type="search"/);
  assert.match(out, /role="status"/);
  assert.doesNotMatch(out, /style=|undefined|null/);
});

const { mountFind } = await import('../public/v5/features/settings/find.page.js');
function rig(settings, stays = () => false) {
  const parts = new Map();
  const part = id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', textContent: '', hidden: false, value: '' }); return parts.get(id); };
  const on = {};
  const opened = [], said = [];
  const box = () => { const c = new Set(); return { c, classList: { add: x => c.add(x), remove: x => c.delete(x) } }; };
  const boxes = [];
  const s = store(settings);
  const page = mountFind({ view: { querySelector: part }, store: s, listen: (type, fn) => { on[type] = fn; }, say: t => said.push(t),
    open: entry => { if (stays()) return false; opened.push(entry.id); boxes.push(box()); return boxes.at(-1); } });
  page.redraw();
  const input = part('#set-find-in');
  input.id = 'set-find-in';
  const type = value => { input.value = value; on.input({ target: input }); };
  const key = name => on.keydown({ target: input, key: name, preventDefault() {} });
  const press = id => on.click({ target: { closest: sel => sel === '[data-find]' ? { dataset: { find: id } } : null } });
  return { part, type, key, press, opened, said, boxes, page, input, store: s };
}

test('typing lists results in place of the short cuts and counts them; Escape brings the short cuts back', () => {
  const r = rig();
  r.type('caption size');
  assert.match(r.part('#set-find-out').innerHTML, /data-find="production.captions.fontSize"/);
  assert.equal(r.part('#set-quick').hidden, true);
  assert.match(r.part('#set-find-n').textContent, /found/);
  r.key('Escape');
  assert.deepEqual([r.input.value, r.part('#set-find-out').innerHTML, r.part('#set-quick').hidden, r.part('#set-find-n').textContent], ['', '', false, '']);
});

test('Enter opens the best result, marks it, says where it is, and the next jump moves the mark', () => {
  const r = rig();
  r.type('caption size');
  r.key('Enter');
  assert.deepEqual(r.opened, ['production.captions.fontSize']);
  assert.ok(r.boxes[0].c.has('set-found') && r.said[0].includes('Caption size') && r.said[0].includes('Captions'));
  r.press('publishing.mode');
  assert.deepEqual([r.boxes[0].c.has('set-found'), r.boxes[1].c.has('set-found')], [false, true]);
  r.type('zebra');
  r.key('Enter');
  assert.equal(r.opened.length, 2, 'nothing found opens nothing');
});

test('when he chooses to stay, nothing is marked or said and the old mark stays', () => {
  let stay = false;
  const r = rig({}, () => stay);
  r.press('publishing.mode');
  stay = true;
  r.press('production.sfx.enabled');
  assert.deepEqual([r.opened.length, r.said.length, r.boxes[0].c.has('set-found')], [1, 1, true]);
});

test('a hidden setting opens the choice it waits on; Claude settings open the main AI', () => {
  const r = rig({ production: { voice: { provider: 'sapi' } }, ai: { provider: 'gemini' } });
  r.press('production.voice.kokoroSpeed');
  r.press('ai.anthropic.effort');
  assert.deepEqual(r.opened, ['production.voice.provider', 'part:group:main']);
});

test('the page written again keeps the typed word, and a changed value shows in the short cuts', () => {
  const r = rig({ publishing: { postTimes: { youtube: '18:30' } } });
  r.type('voice');
  r.input.value = '';
  r.page.redraw();
  assert.equal(r.input.value, 'voice');
  r.store.apply('publishing.postTimes.youtube', '20:15', null);
  r.page.values();
  assert.match(r.part('#set-quick').innerHTML, /8:15 pm/);
});
