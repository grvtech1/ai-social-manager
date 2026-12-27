// App v5 (UI3 parity, slice A): the pure side of the Settings screen. The screen draws the SAME field definitions as the older screens
// (public/v2/features/settings/settings-b.fields.js: 141 fields in 3 sections), so these tests hold the layout to those definitions:
// every field once, none changed, the drawer in the order he needs it, only changed fields in the save, the phone read-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import {
  DRAWER, GROUP_IDS, LIVE_GROUPS, GROUPS, CARDS, GLOBAL_SWITCHES, defOf, resolveTarget, fieldHref, keyHref, openModel, parseFor, refusalText, hiddenErrors,
  createEditStore, buildPatch, valueNow, isShown,
} from '../public/v5/features/settings/settings.model.js';
import { settings as W } from '../public/v5/strings/en.settings.js';

const flat = (tabs) => Object.values(tabs).flat();
const pathsOf = (defs) => defs.map((d) => d.path);
const SECTION_COUNTS = { voice: 61, brand: 33, rules: 47 };
const ours = () => CARDS.filter((c) => c.group !== 'ai' && c.section !== 'system').flatMap((c) => c.defs); // the 141 older fields (the 32 AI fields are held by v5-settings-ai-model, the 31 System fields by v5-settings-system-model)

test('the drawer: his videos, then posting, then the app behind them; each card has a name of at most five words and a line that says what is inside', () => {
  assert.deepEqual(GROUP_IDS, ['brand', 'voice', 'reel-engine', 'personal', 'accounts', 'rules', 'safety', 'ai', 'system', 'operations']);
  assert.deepEqual(DRAWER.map((d) => d.id), ['videos', 'posting', 'app']);
  for (const d of DRAWER) assert.ok(W.drawer[d.id], d.id);
  assert.deepEqual(GROUPS.map((g) => g.id), GROUP_IDS);
  for (const id of GROUP_IDS) assert.ok(W.groups[id] && W.groups[id].split(' ').length <= 5, `a name for ${id}`);
  for (const id of GROUP_IDS) assert.ok(W.inside[id], `what is inside ${id}`);
  assert.deepEqual(Object.keys(W.about), ['safety', 'ai', 'accounts', 'personal'], 'only a section that acts at once says how it saves; Backups and repairs says it over the buttons themselves');
});

test('Safety is a live group: it has no field card (the stop and the pauses act at once, not through Save), and the page leaves a slot for it', () => {
  assert.deepEqual(LIVE_GROUPS, ['safety', 'ai', 'accounts', 'personal', 'operations']);
  assert.deepEqual(GROUPS.find((g) => g.id === 'safety').cards, []);
  assert.ok(CARDS.every((c) => c.group !== 'safety'));
  assert.ok(defOf('emergencyStop') === null && defOf('ops.paused.worker') === null, 'the switches are not settings the Save bar could send');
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

test('the drawn reels stand together; sound and the cold open are with the voice; captions and the video itself are with the look', () => {
  const first = GROUPS.find((g) => g.id === 'reel-engine');
  assert.ok(first);
  assert.deepEqual(first.cards.map((c) => c.tab), ['reel', 'riso']);
  const sound = CARDS.find((c) => c.section === 'voice' && c.tab === 'sound');
  assert.equal(sound.group, 'voice');
  for (const p of ['production.sfx.enabled', 'production.coldOpen']) assert.ok(pathsOf(sound.defs).includes(p), p);
  assert.deepEqual(pathsOf(first.cards[0].defs), ['engineReels.enabled', 'engineReels.shotPromotion']);
  const video = CARDS.find((c) => c.section === 'voice' && c.tab === 'video');
  assert.ok(!pathsOf(video.defs).includes('production.coldOpen'));
});

test('the other groups keep the older tab order', () => {
  const tabs = (id) => GROUPS.find((g) => g.id === id).cards.map((c) => c.tab);
  assert.deepEqual(tabs('brand'), ['captions', 'video', 'creator', 'look', 'presenter', 'memory']);
  assert.deepEqual(tabs('voice'), ['voice', 'sound', 'recordings']);
  assert.deepEqual(tabs('rules'), ['publishing', 'platforms', 'auto', 'automation', 'comment-dm']);
});

test('the layout is frozen', () => {
  assert.ok(Object.isFrozen(GROUPS) && Object.isFrozen(CARDS) && Object.isFrozen(GROUPS[0]) && Object.isFrozen(CARDS[0].defs));
});

test('resolveTarget: no part is the start of the page (no section open); a group name opens it; anything else is the start', () => {
  assert.deepEqual(resolveTarget([], {}), { group: null, field: null });
  assert.deepEqual(resolveTarget(['safety'], {}), { group: 'safety', field: null });
  assert.deepEqual(resolveTarget(['reel-engine'], {}), { group: 'reel-engine', field: null });
  assert.deepEqual(resolveTarget(['voice'], {}), { group: 'voice', field: null });
  assert.deepEqual(resolveTarget(['rules'], { tab: 'x' }), { group: 'rules', field: null });
  for (const odd of ['nope', 'constructor', '__proto__', 'toString', '../x', '']) assert.equal(resolveTarget([odd], {}).group, null, odd);
});

test('resolveTarget: a known field opens its own group and is named; an unknown or odd field is dropped', () => {
  assert.deepEqual(resolveTarget(['voice'], { field: 'production.coldOpen' }), { group: 'voice', field: 'production.coldOpen' });
  assert.deepEqual(resolveTarget([], { field: 'production.editorCards' }), { group: 'brand', field: 'production.editorCards' });
  assert.deepEqual(resolveTarget(['brand'], { field: 'ai.provider' }), { group: 'brand', field: null }, 'a field this screen does not draw is dropped');
  for (const odd of ['__proto__', 'constructor', '', 'a"b', ['x']]) assert.equal(resolveTarget([], { field: odd }).field, null, String(odd));
});

test('item 6: keyHref is the address of a key slot in Accounts, and the router resolves it to that group and slot; a name that is not a slot is the group itself', () => {
  assert.equal(keyHref('anthropic_api_key'), '#/settings/accounts?field=anthropic_api_key');
  assert.equal(keyHref('kaggle_api_token_3'), '#/settings/accounts?field=kaggle_api_token_3');
  for (const odd of ['youtube_tokens', '__proto__', 'constructor', 'nope', '../x', '', null, undefined, 3]) assert.equal(keyHref(odd), '#/settings/accounts', String(odd));
  assert.deepEqual(resolveTarget(['accounts'], { field: 'anthropic_api_key' }), { group: 'accounts', field: 'anthropic_api_key' });
});

test('resolveTarget: in Accounts the field names a part from a fixed list; any other name is dropped, and a part name counts nowhere else', () => {
  assert.deepEqual(resolveTarget(['accounts'], {}), { group: 'accounts', field: null });
  for (const part of ['youtube', 'instagram', 'facebook', 'facebook-switch', 'phone', 'telegram']) assert.deepEqual(resolveTarget(['accounts'], { field: part }), { group: 'accounts', field: part }, part);
  for (const odd of ['__proto__', 'constructor', 'toString', 'nope', 'devices', '', 'a"b', ['phone'], null, 3]) assert.deepEqual(resolveTarget(['accounts'], { field: odd }), { group: 'accounts', field: null }, String(odd));
  for (const key of ['openai_api_key', 'kaggle_api_token_3', 'telegram_bot_token']) assert.deepEqual(resolveTarget(['accounts'], { field: key }), { group: 'accounts', field: key }, `a key slot: ${key}`);
  for (const odd of ['youtube_tokens', 'instagram_tokens', 'facebook_tokens']) assert.deepEqual(resolveTarget(['accounts'], { field: odd }), { group: 'accounts', field: null }, `a sign-in token is not a slot: ${odd}`);
  assert.deepEqual(resolveTarget(['voice'], { field: 'openai_api_key' }), { group: 'voice', field: null });
  assert.deepEqual(resolveTarget(['voice'], { field: 'phone' }), { group: 'voice', field: null });
  assert.deepEqual(resolveTarget([], { field: 'telegram' }), { group: null, field: null });
  assert.deepEqual(resolveTarget(['accounts'], { field: 'production.coldOpen' }), { group: 'voice', field: 'production.coldOpen' }, 'a setting still opens its own group');
});

test('fieldHref: a drawn field links to its group and field; anything else is just the Settings screen', () => {
  assert.equal(fieldHref('engineReels.shotPromotion'), '#/settings/reel-engine?field=engineReels.shotPromotion');
  assert.equal(fieldHref('production.editorCards'), '#/settings/brand?field=production.editorCards');
  assert.equal(fieldHref('publishing.platforms'), '#/settings/rules?field=publishing.platforms');
  for (const odd of ['', 'nope', '__proto__', null, undefined, 42, '<x>', 'ai.provider']) assert.equal(fieldHref(odd), '#/settings', String(odd));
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

test('B-5: a stale page (csrf or bad_origin) says it is out of date; the word CSRF is never shown', () => {
  for (const code of ['csrf', 'bad_origin']) {
    const text = refusalText({ code, status: 403, message: 'Missing or invalid CSRF token — reload the page' });
    assert.equal(text, W.refusal.stale);
    assert.equal(text, 'This page is out of date. Reload it, then save again.');
    assert.doesNotMatch(text, /csrf|token|origin/i);
  }
});

// ---------- F-round: a tick that only changes the order is not a change ----------
test('parseFor with the saved list: the same ticks in another order are the saved list itself, so nothing counts as changed', () => {
  const def = defOf('publishing.platforms');
  const saved = ['instagram', 'youtube']; // the older option order is youtube first
  assert.deepEqual(parseFor(def, ['youtube', 'instagram'], saved).value, saved, 'untick and tick again: the saved order, the same list');
  const store = createEditStore({ settings: { publishing: { platforms: saved } }, memory: {} });
  const { value, error } = parseFor(def, ['youtube', 'instagram'], saved);
  store.apply(def.path, value, error);
  assert.equal(store.count(), 0, 'no change to save');
});

test('parseFor with the saved list: saved picks keep their saved place, a new pick goes after them in the option order', () => {
  const def = defOf('publishing.platforms');
  assert.deepEqual(parseFor(def, ['instagram', 'youtube', 'facebook'], ['instagram', 'youtube']).value, ['instagram', 'youtube', 'facebook']);
  assert.deepEqual(parseFor(def, ['youtube'], ['instagram', 'youtube']).value, ['youtube'], 'a removed pick is gone');
  assert.deepEqual(parseFor(def, ['facebook', 'youtube'], undefined).value, ['youtube', 'facebook'], 'no saved list: the option order, as before');
  assert.deepEqual(parseFor(def, ['facebook'], 'not a list').value, ['facebook']);
});

// ---------- F-round: a hidden field never blocks the save ----------
test('hiddenErrors: a field that waits on another choice, is hidden now and has an invalid edit is named; a shown one or a valid edit is not', () => {
  const store = createEditStore({ settings: { production: { voice: { provider: 'kokoro', kokoroSpeed: 1.1 } } }, memory: {} });
  store.apply('production.voice.kokoroSpeed', 'abc', 'number');
  assert.deepEqual(hiddenErrors(store), [], 'the Kokoro field is shown while Kokoro is picked');
  store.apply('production.voice.provider', 'sapi', null);
  assert.deepEqual(hiddenErrors(store), ['production.voice.kokoroSpeed'], 'now it is hidden with a bad value in it');
  store.apply('production.voice.kokoroSpeed', 1.2, null);
  assert.deepEqual(hiddenErrors(store), [], 'a valid edit is kept, not dropped');
});

// ---------- F-round: the three switches that change every video ----------
test('F7: the three first-group switches that change every video are named', () => {
  assert.deepEqual([...GLOBAL_SWITCHES], ['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled']);
  for (const path of GLOBAL_SWITCHES) assert.equal(defOf(path)?.kind, 'switch', path);
  assert.ok(Object.isFrozen(GLOBAL_SWITCHES));
});

// ---------- F8: who may change settings is decided by the host, not by the width ----------
test('F8: the model knows the host and nothing about the screen width; a laptop address is writable at any width, and a phone address never is', () => {
  const data = { settings: BASE().settings, memory: BASE().memory, problems: [] };
  assert.equal(openModel({ data, hostname: 'localhost', width: 320 }).readOnly, false, 'narrow window on the laptop');
  assert.equal(openModel({ data, hostname: '192.168.1.20', width: 1920 }).readOnly, true, 'wide screen on a phone address');
});
