// App v5 (UI3 parity, slice A): the pure side of the Settings screen. The screen draws the SAME field definitions as the older screens
// (public/v2/features/settings/settings-b.fields.js: 141 fields in 3 sections), so these tests hold the layout to those definitions:
// every field once, none changed, the Reel engine and Sound group first, only changed fields in the save, the phone read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import {
  GROUP_IDS, GROUPS, CARDS, defOf, resolveTarget, fieldHref, openModel, parseFor, refusalText,
  createEditStore, buildPatch, valueNow, isShown,
} from '../public/v5/features/settings/settings.model.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

const flat = (tabs) => Object.values(tabs).flat();
const pathsOf = (defs) => defs.map((d) => d.path);
const SECTION_COUNTS = { voice: 61, brand: 33, rules: 47 };
const ours = () => CARDS.flatMap((c) => c.defs);

test('the groups are Reel engine and sound first, then Brand, Voice, Publishing rules (the older order)', () => {
  assert.deepEqual(GROUP_IDS, ['reel-engine', 'brand', 'voice', 'rules']);
  assert.deepEqual(GROUPS.map((g) => g.id), GROUP_IDS);
  for (const id of GROUP_IDS) assert.ok(W.groups[id], `a name for ${id}`);
});

test('every one of the 141 older fields is drawn once, with the same key, in the same section', () => {
  const all = pathsOf(ours());
  assert.equal(all.length, 141);
  assert.equal(new Set(all).size, 141, 'no field twice');
  for (const [section, tabs] of Object.entries(FIELDS)) {
    const want = pathsOf(flat(tabs));
    assert.equal(want.length, SECTION_COUNTS[section], `${section} has ${SECTION_COUNTS[section]} fields in the older screens`);
    const got = pathsOf(CARDS.filter((c) => c.section === section).flatMap((c) => c.defs));
    assert.deepEqual([...got].sort(), [...want].sort(), `${section}: the same keys`);
  }
});

test('a field is the older definition itself: same kind, options, limits and showIf (not a copy that can drift)', () => {
  const older = new Map(Object.values(FIELDS).flatMap((tabs) => flat(tabs)).map((d) => [d.path, d]));
  for (const def of ours()) assert.strictEqual(def, older.get(def.path), def.path);
  assert.strictEqual(defOf('engineReels.enabled'), older.get('engineReels.enabled'));
  assert.equal(defOf('not.a.field'), null);
  assert.equal(defOf('__proto__'), null);
  assert.equal(defOf('constructor'), null);
});

test('the first group holds the Reel engine switches, Sound design and the cold open; the Video tab no longer does', () => {
  const first = GROUPS[0];
  assert.equal(first.id, 'reel-engine');
  assert.deepEqual(first.cards.map((c) => c.tab), ['reel', 'sound']);
  const paths = pathsOf(first.cards.flatMap((c) => c.defs));
  for (const p of ['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled', 'production.coldOpen']) assert.ok(paths.includes(p), p);
  assert.deepEqual(pathsOf(first.cards[0].defs), ['engineReels.enabled', 'engineReels.shotPromotion']);
  const video = CARDS.find((c) => c.section === 'voice' && c.tab === 'video');
  assert.ok(!pathsOf(video.defs).includes('production.coldOpen'));
});

test('the other groups keep the older tab order', () => {
  const tabs = (id) => GROUPS.find((g) => g.id === id).cards.map((c) => c.tab);
  assert.deepEqual(tabs('brand'), ['creator', 'look', 'presenter', 'memory']);
  assert.deepEqual(tabs('voice'), ['voice', 'captions', 'video', 'recordings']);
  assert.deepEqual(tabs('rules'), ['publishing', 'platforms', 'auto', 'automation', 'comment-dm']);
});

test('the layout is frozen', () => {
  assert.ok(Object.isFrozen(GROUPS) && Object.isFrozen(CARDS) && Object.isFrozen(GROUPS[0]) && Object.isFrozen(CARDS[0].defs));
});

test('resolveTarget: no part opens the first group; a group name opens it; anything else opens the first group', () => {
  assert.deepEqual(resolveTarget([], {}), { group: 'reel-engine', field: null });
  assert.deepEqual(resolveTarget(['voice'], {}), { group: 'voice', field: null });
  assert.deepEqual(resolveTarget(['rules'], { tab: 'x' }), { group: 'rules', field: null });
  for (const odd of ['nope', 'constructor', '__proto__', 'toString', '../x', '']) assert.equal(resolveTarget([odd], {}).group, 'reel-engine', odd);
});

test('resolveTarget: a known field opens its own group and is named; an unknown or odd field is dropped', () => {
  assert.deepEqual(resolveTarget(['voice'], { field: 'production.coldOpen' }), { group: 'reel-engine', field: 'production.coldOpen' });
  assert.deepEqual(resolveTarget([], { field: 'production.editorCards' }), { group: 'voice', field: 'production.editorCards' });
  assert.deepEqual(resolveTarget(['brand'], { field: 'ai.local.baseUrl' }), { group: 'brand', field: null }, 'a field this screen does not draw is dropped');
  for (const odd of ['__proto__', 'constructor', '', 'a"b', ['x']]) assert.equal(resolveTarget([], { field: odd }).field, null, String(odd));
});

test('fieldHref: a drawn field links to its group and field; anything else is just the Settings screen', () => {
  assert.equal(fieldHref('engineReels.shotPromotion'), '#/settings/reel-engine?field=engineReels.shotPromotion');
  assert.equal(fieldHref('production.editorCards'), '#/settings/voice?field=production.editorCards');
  assert.equal(fieldHref('publishing.platforms'), '#/settings/rules?field=publishing.platforms');
  for (const odd of ['', 'nope', '__proto__', null, undefined, 42, '<x>', 'ai.local.baseUrl']) assert.equal(fieldHref(odd), '#/settings', String(odd));
  for (const def of ours()) assert.equal(resolveTarget(...Object.values(hashOf(fieldHref(def.path)))).field, def.path, def.path);
});
function hashOf(href) { // the router's parse, kept tiny
  const [pathPart, query = ''] = href.replace(/^#\//, '').split('?');
  const [, ...rest] = pathPart.split('/');
  return { rest, params: Object.fromEntries(new URLSearchParams(query)) };
}

// ---------- the edit store and the save ----------
const BASE = () => ({
  settings: { production: { coldOpen: 'auto', voice: { provider: 'kokoro', kokoroSpeed: 1.1 }, sfx: { enabled: true } }, engineReels: { enabled: false, shotPromotion: false }, publishing: { mode: 'publish_approved', platforms: ['youtube'] }, brand: { name: 'Demo' } },
  memory: { doList: ['one'], avoidList: [], vocabulary: [], notes: 'n' },
});

test('the save sends only the fields that changed; typing the old value back removes the change', () => {
  const store = createEditStore(BASE());
  assert.deepEqual(buildPatch(store), { settings: null, memory: null });
  store.apply('production.coldOpen', 'off');
  store.apply('engineReels.shotPromotion', true);
  assert.deepEqual(buildPatch(store), { settings: { production: { coldOpen: 'off' }, engineReels: { shotPromotion: true } }, memory: null });
  store.apply('production.coldOpen', 'auto');
  assert.deepEqual(buildPatch(store).settings, { engineReels: { shotPromotion: true } });
  assert.equal(store.count(), 1);
});

test('the auto-publish switch is derived from the mode and kept in the patch', () => {
  const store = createEditStore(BASE());
  store.apply('publishing.mode', 'auto');
  assert.deepEqual(buildPatch(store).settings, { publishing: { mode: 'auto', auto: { enabled: true } } });
  const other = createEditStore(BASE());
  other.apply('publishing.auto.maxPerDay', 2);
  assert.equal(buildPatch(other).settings.publishing.auto.enabled, false, 'a rule change with the saved mode sends the matching switch');
  assert.equal(buildPatch(other).settings.publishing.auto.maxPerDay, 2);
});

test('a brand memory change sends the whole memory (the server replaces it), with the other fields in settings', () => {
  const store = createEditStore(BASE());
  store.apply('memory.notes', 'new note');
  store.apply('brand.name', 'Other');
  const patch = buildPatch(store);
  assert.deepEqual(patch.memory, { doList: ['one'], avoidList: [], vocabulary: [], notes: 'new note' });
  assert.deepEqual(patch.settings, { brand: { name: 'Other' } });
});

test('valueNow and isShown: a pending valid change wins; an engine field shows only for its engine', () => {
  const store = createEditStore(BASE());
  const speed = defOf('production.voice.kokoroSpeed');
  assert.ok(isShown(speed, (p) => valueNow(store, p)));
  store.apply('production.voice.provider', 'openai');
  assert.ok(!isShown(speed, (p) => valueNow(store, p)), 'the Kokoro speed hides when another engine is picked');
  assert.equal(valueNow(store, 'production.coldOpen'), 'auto');
});

// ---------- the phone ----------
test('openModel: a laptop address can edit; a phone address, a name or an empty host is read-only', () => {
  const data = { settings: BASE().settings, memory: BASE().memory, problems: [] };
  for (const host of ['localhost', '127.0.0.1', '[::1]', 'LOCALHOST']) assert.equal(openModel({ data, hostname: host }).readOnly, false, host);
  for (const host of ['192.168.1.20', 'my-phone.tailnet.example', '', undefined, null]) assert.equal(openModel({ data, hostname: host }).readOnly, true, String(host));
});

test('openModel: the store starts from the saved values and carries the problems as a list', () => {
  const data = { settings: BASE().settings, memory: BASE().memory, problems: [{ path: 'brand.name' }] };
  const m = openModel({ data, hostname: 'localhost' });
  assert.equal(m.store.baselineValue('production.coldOpen'), 'auto');
  assert.equal(m.store.baselineValue('memory.notes'), 'n');
  assert.equal(m.store.count(), 0);
  assert.deepEqual(m.problems, [{ path: 'brand.name' }]);
  assert.deepEqual(openModel({ data: { settings: {}, memory: {} }, hostname: 'localhost' }).problems, [], 'no list is an empty list');
});

// ---------- what a control's text becomes ----------
test('parseFor: numbers, switches, picks, lists and lines become values; a bad number is an error key, not a value', () => {
  assert.deepEqual(parseFor(defOf('production.voice.kokoroSpeed'), '1.2'), { value: 1.2, error: null });
  assert.equal(parseFor(defOf('production.voice.kokoroSpeed'), 'abc').error, 'number');
  assert.equal(parseFor(defOf('production.voice.kokoroSpeed'), '9').error, 'range');
  assert.deepEqual(parseFor(defOf('engineReels.enabled'), true), { value: true, error: null });
  assert.deepEqual(parseFor(defOf('production.coldOpen'), 'off'), { value: 'off', error: null });
  assert.deepEqual(parseFor(defOf('production.motion'), 'subtle'), { value: 'subtle', error: null });
  assert.deepEqual(parseFor(defOf('memory.doList'), ' a \n\n b '), { value: ['a', 'b'], error: null });
  assert.deepEqual(parseFor(defOf('memory.notes'), 'free text'), { value: 'free text', error: null });
  assert.deepEqual(parseFor(defOf('publishing.platforms'), ['facebook', 'youtube']), { value: ['youtube', 'facebook'], error: null }, 'kept in the option order');
  assert.equal(parseFor(defOf('publishing.postTimes.youtube'), '25:00').error, 'time');
  assert.equal(parseFor(defOf('brand.colors.primary'), 'red').error, 'colour');
});

// ---------- the server's refusal, in plain words ----------
test('refusalText: the phone and the local-only refusals have their own plain sentences, with no file name in them', () => {
  const phone = refusalText({ code: 'laptop_only', status: 403, message: 'Do this on the laptop.' });
  assert.equal(phone, W.refusal.laptop);
  const local = refusalText({ code: 'local_only', status: 403, message: 'piperExe can only be set on this PC, in data\\local-tools.json' });
  assert.equal(local, W.refusal.local);
  assert.doesNotMatch(local, /json|\\|\//);
  assert.match(refusalText({ code: 'invalid', message: 'Brand name is too long' }), /^Brand name is too long\.$/, 'another answer keeps its words and gets a full stop');
  assert.equal(refusalText({ code: 'invalid', message: 'Already done.' }), 'Already done.');
  assert.equal(refusalText(null), W.refusal.other);
  assert.equal(refusalText({ message: '' }), W.refusal.other);
});
