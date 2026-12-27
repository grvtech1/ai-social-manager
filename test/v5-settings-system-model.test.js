// App v5 (UI3 Settings slice B3): the pure side of Settings > System. The group draws the SAME 31 field definitions as the older System screen
// (public/v2/features/settings/system.model.js: backups, Kaggle, AI clips, research, reports and the gated Series (Riso) switch), reachable as
// #/settings/system?field=<path>. These tests hold the group to those definitions and keep the count honest: 141 + 32 + 31 = 204 unique
// definitions, each drawn once, none twice, none missing. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS } from '../public/v2/features/settings/settings-b.fields.js';
import { ALL_AI_FIELDS } from '../public/v2/features/settings/ai.model.js';
import { ALL_SYSTEM_FIELDS, SYSTEM_FIELDS } from '../public/v2/features/settings/system.model.js';
import { INDEX } from '../public/v2/features/settings/settings-index.js';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import {
  GROUP_IDS, LIVE_GROUPS, GROUPS, CARDS, defOf, resolveTarget, fieldHref, createEditStore, buildPatch, valueNow, isShown, parseFor, hiddenErrors,
} from '../public/v5/features/settings/settings.model.js';
import {
  SYSTEM_CARDS, SYSTEM_DEFS, FIELD_CLASSES, parseNumbers, classOf,
} from '../public/v5/features/settings/system.model.js';
import { systemWords, systemOptionLabel, systemLabelsIn } from '../public/v5/features/settings/system.words.js';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { system as S } from '../public/v5/strings/en.system.js';
import { LOCAL_ONLY_SETTINGS } from '../src/core/local-tools.js';
import { defaultSettings, validateSettings } from '../src/core/settings.js';
import { phoneBlocked } from '../src/web/phone.js';

// The 31 paths of the older System screen, written out so this list is the one the report names.
const SYSTEM_PATHS = Object.freeze([
  'backup.keep', 'backup.dailyTime', 'backup.copyToDir', 'backup.pruneRendersAfterDays',
  'cloud.enabled', 'cloud.accelerator', 'cloud.batchDelayMinutes', 'cloud.maxWaitMinutes', 'cloud.voiceEnhance', 'cloud.fallbackToLaptop', 'cloud.keepOnKaggle',
  'aiClips.engine', 'aiClips.portraitSize', 'aiClips.landscapeSize', 'aiClips.maxPerRun', 'aiClips.maxMinutes',
  'contentMix.tutorial', 'contentMix.news', 'contentMix.experiment', 'research.scope', 'research.dailyTime', 'research.maxItemsPerSource',
  'research.newsMaxAgeDays', 'research.trendingMinHnPoints', 'research.excludeTopics', 'research.competitors',
  'analytics.snapshotAgesHours', 'analytics.weeklyReportDay', 'analytics.weeklyReportTime', 'analytics.minPostsForComparison',
  'risoReels.enabled',
]);

const hashOf = (href) => { // the router's parse, kept tiny
  const [pathPart, query = ''] = href.replace(/^#\//, '').split('?');
  const [, ...rest] = pathPart.split('/');
  return { rest, params: Object.fromEntries(new URLSearchParams(query)) };
};
const older141 = () => Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat());
const systemDrawn = () => CARDS.filter((c) => c.section === 'system').flatMap((c) => c.defs); // the switch of the paper reels stands in the section of the drawn reels
const drawn = (group) => CARDS.filter((c) => c.group === group).flatMap((c) => c.defs);
const SIX = ['reel-engine', 'brand', 'voice', 'rules', 'ai', 'system']; // the groups that draw settings fields (Safety and Accounts act at once)

// ---------- the accounting ----------
test('31 of 31: the System cards draw exactly the paths of the older System screen, each once, none of them one of the older 141 or the 32 AI', () => {
  assert.equal(SYSTEM_PATHS.length, 31);
  assert.equal(new Set(SYSTEM_PATHS).size, 31);
  assert.deepEqual(SYSTEM_DEFS.map((d) => d.path), SYSTEM_PATHS, 'the same paths in the older order');
  assert.deepEqual(ALL_SYSTEM_FIELDS.map((s) => s.path), SYSTEM_PATHS, 'and the older screen itself has these 31');
  assert.equal(systemDrawn().length, 31);
  const before = new Set([...older141(), ...ALL_AI_FIELDS].map((d) => d.path));
  assert.equal(before.size, 173);
  for (const p of SYSTEM_PATHS) assert.ok(!before.has(p), `${p} is not one of the 141 or the 32`);
});

test('141 + 32 + 31 = 204: the union of every group has no duplicate and no gap against the older registry (settings-index.js)', () => {
  const all = SIX.flatMap(drawn).map((d) => d.path);
  assert.equal(all.length, 204, 'every drawn definition counted, twice-drawn ones included');
  assert.equal(new Set(all).size, 204, 'no definition is drawn twice (in one group or across two)');
  assert.equal(drawn('ai').length, 32);
  assert.equal(systemDrawn().length, 31);
  assert.equal(CARDS.filter((c) => c.section !== 'ai' && c.section !== 'system').flatMap((c) => c.defs).length, 141);
  const registry = Object.keys(INDEX);
  assert.equal(registry.length, 204, 'the older registry has 204 unique paths');
  assert.deepEqual([...new Set(all)].sort(), [...registry].sort(), 'the same set: nothing missing, nothing extra');
  for (const path of registry) assert.ok(defOf(path), `${path} is known to this screen`);
  assert.equal(Object.values(INDEX).filter((e) => e.section === 'system').length, 31, 'the older registry says 31 live in System');
});

test('every one of the 31 is found by the screen, opens its section by its address, and the address opens the field', () => {
  for (const path of SYSTEM_PATHS) {
    const group = path === 'risoReels.enabled' ? 'reel-engine' : 'system';
    assert.ok(defOf(path), `${path} is known to the screen`);
    assert.strictEqual(defOf(path), SYSTEM_DEFS.find((d) => d.path === path));
    const href = fieldHref(path);
    assert.equal(href, `#/settings/${group}?field=${encodeURIComponent(path)}`, path);
    assert.deepEqual(resolveTarget(...Object.values(hashOf(href))), { group, field: path }, path);
    assert.deepEqual(resolveTarget(['rules'], { field: path }), { group, field: path }, 'a field opens its own group whatever the group part says');
  }
  assert.deepEqual(resolveTarget(['system'], {}), { group: 'system', field: null });
});

test('what is not one of the 31 is not found: the Riso folders (set on the laptop only), the engine pack and the series list', () => {
  for (const odd of ['risoReels.workDir', 'risoReels.libDir', 'risoReels.pythonExe', 'risoReels.scratchDir', 'risoReels.renderWorkers', 'riso.engine.sha', 'backup.dbPruneAfterDays', '__proto__', 'constructor', '../x', '%2e%2e', 'x'.repeat(500)]) {
    assert.equal(defOf(odd), null, odd);
    assert.equal(fieldHref(odd), '#/settings', odd);
    assert.equal(resolveTarget([], { field: odd }).field, null, odd);
  }
  assert.equal(defOf('series'), null, 'the series list is a card of its own, not one of the 31');
  assert.equal(fieldHref('series'), '#/settings');
  assert.deepEqual([resolveTarget([], { field: 'series' }).group, resolveTarget([], { field: 'series' }).field], ['system', 'series'], 'but it has an address of its own, which only scrolls to it');
  assert.equal(systemWords('__proto__'), null);
  assert.equal(systemWords('constructor'), null);
  assert.equal(systemOptionLabel('__proto__', 'x'), null);
  assert.equal(systemOptionLabel('aiClips.engine', '__proto__'), null);
  assert.equal(systemOptionLabel('aiClips.engine', 'constructor'), null);
});

// ---------- definitions ----------
test('a definition is the older spec in the shape the screen already draws: same kind, limits, options and list rule (and the key for its words)', () => {
  const specs = new Map(ALL_SYSTEM_FIELDS.map((s) => [s.path, s]));
  const KIND = { number: 'number', time: 'time', text: 'text', select: 'select', switch: 'switch', lines: 'lines' };
  for (const d of SYSTEM_DEFS) {
    const s = specs.get(d.path);
    assert.equal(d.kind, KIND[s.type], d.path);
    assert.equal(d.key, s.key, d.path);
    assert.equal(d.min, s.min, d.path);
    assert.equal(d.max, s.max, d.path);
    assert.equal(d.numeric, s.numeric, d.path);
    if (s.options) assert.deepEqual(d.options, s.options.map((o) => o.value), d.path); else assert.equal(d.options, undefined, d.path);
    assert.ok(Object.isFrozen(d), d.path);
    assert.equal(d.showIf, undefined, `${d.path}: the older System screen has no field that waits on another`);
  }
  assert.deepEqual(new Set(ALL_SYSTEM_FIELDS.map((s) => s.type)), new Set(['number', 'time', 'text', 'select', 'switch', 'lines']));
  assert.equal(defOf('analytics.snapshotAgesHours').numeric, true);
  assert.equal(defOf('backup.copyToDir').trim, true, 'a text box drops a stray space');
  assert.equal(defOf('backup.copyToDir').max, 260);
});

test('the cards follow the older tabs: backups, Kaggle, AI clips, research, reports, then the gated Series (Riso) last', () => {
  assert.deepEqual(SYSTEM_CARDS.map((c) => c.id), ['system-backup', 'system-cloud', 'system-clips', 'system-research', 'system-reports', 'system-riso']);
  assert.deepEqual(SYSTEM_CARDS.map((c) => c.defs.map((d) => d.path)), [
    SYSTEM_FIELDS.backup, SYSTEM_FIELDS.kaggle, SYSTEM_FIELDS.clips, SYSTEM_FIELDS.research, SYSTEM_FIELDS.reports, SYSTEM_FIELDS.riso,
  ].map((specs) => specs.map((s) => s.path)));
  assert.deepEqual(SYSTEM_CARDS.map((c) => c.defs.length), [4, 7, 5, 10, 4, 1]);
  for (const c of SYSTEM_CARDS) { assert.equal(c.group, c.id === 'system-riso' ? 'reel-engine' : 'system'); assert.equal(c.section, 'system'); assert.ok(c.title && c.sub, c.id); assert.ok(Object.isFrozen(c) && Object.isFrozen(c.defs), c.id); }
  assert.ok(SYSTEM_CARDS.every((c) => c.defs.every((d) => d.level !== 'more')), 'nothing is folded away: the older screen shows every field');
});

test('the card words are the older ones (same titles and lines), except the Kaggle line (the token is saved in Accounts, and no "render") and the paper reels line (no "routes")', () => {
  const A = V2.settingsA.system.advanced;
  const want = {
    'system-backup': [A.backup, A.backupSub], 'system-cloud': [A.kaggle, 'Make your videos on a free Kaggle GPU instead of this PC. Needs the Kaggle token, saved in Accounts.'],
    'system-clips': [A.clips, A.clipsSub], 'system-research': [A.research, A.researchSub], 'system-reports': [A.reports, A.reportsSub], 'system-riso': [A.riso, 'Reels made like cut and printed paper. When this is on, the menu shows the Series page.'],
  };
  for (const c of SYSTEM_CARDS) assert.deepEqual([c.title, c.sub], want[c.id], c.id);
  assert.equal(A.kaggleSub, 'Make videos on a free Kaggle GPU instead of this PC. Needs the Kaggle token in Keys.', 'the older words say Keys; this screen says where the keys are now');
  for (const c of SYSTEM_CARDS.filter((x) => !['system-cloud', 'system-riso'].includes(x.id))) assert.ok(Object.values(A).includes(c.sub), `${c.id}: the older line, word for word`);
  assert.doesNotMatch(SYSTEM_CARDS.map((c) => c.sub).join(' '), /older screens?|in Keys/);
});

test('mixed panels port the fields and lead to their buttons: one link to a row of Backups and repairs on Backups, Kaggle and Series (Riso), none elsewhere', () => {
  const withLine = SYSTEM_CARDS.filter((c) => c.ops).map((c) => c.id);
  assert.deepEqual(withLine, ['system-backup', 'system-cloud', 'system-riso']);
  assert.deepEqual(SYSTEM_CARDS.filter((c) => c.ops).map((c) => c.opsPart), ['backups', 'cloud', 'riso']);
  for (const c of SYSTEM_CARDS.filter((x) => x.ops)) assert.deepEqual(resolveTarget(['operations'], { field: c.opsPart }), { group: 'operations', field: c.opsPart }, c.id);
  assert.match(SYSTEM_CARDS[0].ops, /save, test or restore/i);
  assert.match(SYSTEM_CARDS[1].ops, /Kaggle connection/);
  assert.equal(S.cards.backup.ops, SYSTEM_CARDS[0].ops);
});

// ---------- the group ----------
test('the group stands behind the app, between AI and Backups and repairs, with a name and a line; it has no live slot (every field saves with the bar)', () => {
  assert.deepEqual(GROUP_IDS.slice(-3), ['ai', 'system', 'operations']);
  assert.deepEqual(GROUPS.map((g) => g.id), GROUP_IDS);
  assert.deepEqual(GROUPS.find((g) => g.id === 'system').cards.map((c) => c.id), SYSTEM_CARDS.slice(0, -1).map((c) => c.id), 'all but the paper reels, which stand with the drawn reels');
  assert.equal(W.groups.system, 'Cloud and research');
  assert.match(W.inside.system, /Kaggle, topics, reports, backup times/);
  assert.ok(!LIVE_GROUPS.includes('system'), 'System is not a live group');
  assert.ok(Object.isFrozen(GROUPS.find((g) => g.id === 'system')));
});

// ---------- the four classes, from the facts ----------
test('classes: editable 31, conditional 0, laptop path 1, hard local-only 0 of the 31, gated 1; each list is derived from facts, not written to fit', () => {
  assert.deepEqual(Object.keys(FIELD_CLASSES).sort(), ['conditional', 'editable', 'gated', 'hardLocalOnly', 'laptopPath']);
  assert.deepEqual(FIELD_CLASSES.editable, SYSTEM_PATHS, 'editable: all 31 change with the Save bar on a laptop');
  assert.deepEqual(FIELD_CLASSES.conditional, SYSTEM_DEFS.filter((d) => d.showIf).map((d) => d.path));
  assert.equal(FIELD_CLASSES.conditional.length, 0, 'conditional: the older screen has no System field that waits on another (the Series engine pack is a conditional PART, kept under Operations)');
  assert.deepEqual(FIELD_CLASSES.laptopPath, ['backup.copyToDir'], 'laptop path: the one field that names a folder on this laptop');
  assert.deepEqual(FIELD_CLASSES.gated, ['risoReels.enabled']);
  const hard = new Set(LOCAL_ONLY_SETTINGS.map((keys) => keys.join('.')));
  assert.deepEqual(FIELD_CLASSES.hardLocalOnly, SYSTEM_PATHS.filter((p) => hard.has(p)));
  assert.equal(FIELD_CLASSES.hardLocalOnly.length, 0, 'the server keeps no System field in its local-only list (PUT /api/settings refusing a new value)');
  for (const p of ['risoReels.workDir', 'risoReels.libDir', 'risoReels.pythonExe', 'risoReels.scratchDir']) { assert.ok(hard.has(p), `${p} is local-only on the server`); assert.equal(defOf(p), null, `and has no field here`); }
  for (const p of SYSTEM_PATHS) assert.ok(classOf(p).includes('editable'), p);
  assert.deepEqual(classOf('backup.copyToDir'), ['editable', 'laptopPath']);
  assert.deepEqual(classOf('risoReels.enabled'), ['editable', 'gated']);
  assert.deepEqual(classOf('backup.keep'), ['editable']);
  assert.deepEqual(classOf('__proto__'), []);
  assert.deepEqual(classOf('risoReels.workDir'), []);
  assert.ok(Object.isFrozen(FIELD_CLASSES) && Object.values(FIELD_CLASSES).every(Object.isFrozen));
});

test('laptop-protected: no phone can write any of the 31 (the server blocks every settings write from a phone), and the folder is checked as a local drive', () => {
  assert.equal(phoneBlocked('PUT', '/api/settings'), true, 'the phone cannot save settings');
  assert.equal(phoneBlocked('GET', '/api/settings'), false, 'it can read them');
  const candidate = (dir) => { const s = defaultSettings(); return { ...s, backup: { ...s.backup, copyToDir: dir } }; };
  assert.doesNotThrow(() => validateSettings(candidate('')), 'empty means off');
  assert.doesNotThrow(() => validateSettings(candidate('G:\\My Drive')));
  assert.throws(() => validateSettings(candidate('\\\\server\\share')), 'a network share is refused');
  assert.throws(() => validateSettings(candidate('relative/path')), 'a path with no drive letter is refused');
});

test('the Series (Riso) gate: the switch is shown (not hidden or folded) as in the older screen, defaults off, and reads on only when exactly true', () => {
  const def = defOf('risoReels.enabled');
  assert.equal(def.kind, 'switch');
  assert.equal(def.showIf, undefined);
  assert.equal(def.level, undefined);
  assert.equal(validateSettings(defaultSettings()).risoReels.enabled, false, 'the server default is off (a settings file with no Series block reads as off)');
  const store = (v) => createEditStore({ settings: { risoReels: v === undefined ? undefined : { enabled: v } }, memory: {} });
  for (const v of [undefined, false, 'true', 1, null, 'on']) assert.notEqual(valueNow(store(v), 'risoReels.enabled') === true, true, String(v));
  assert.equal(valueNow(store(true), 'risoReels.enabled'), true);
  assert.equal(SYSTEM_CARDS.at(-1).id, 'system-riso', 'last card, no promotion');
  assert.equal(GROUPS.find((g) => g.id === 'reel-engine').cards.at(-1).defs.length, 1);
});

test('a saved Series (Riso) value that is not exactly true is Off: left alone it sends nothing, and switching it on is one change that sends true', () => {
  for (const odd of ['true', 1, 'on', 'yes', {}, null]) {
    const s = createEditStore({ settings: { risoReels: { enabled: odd }, backup: { keep: 10 } }, memory: {} });
    assert.notEqual(valueNow(s, 'risoReels.enabled'), true, JSON.stringify(odd));
    assert.equal(s.count(), 0);
    assert.deepEqual(buildPatch(s), { settings: null, memory: null }, 'an odd saved value is never rewritten by itself');
    s.apply('risoReels.enabled', true);
    assert.equal(s.count(), 1, `${JSON.stringify(odd)} -> true is a change`);
    assert.deepEqual(buildPatch(s).settings, { risoReels: { enabled: true } });
    assert.deepEqual(parseFor(defOf('risoReels.enabled'), true), { value: true, error: null });
    assert.deepEqual(parseFor(defOf('risoReels.enabled'), false), { value: false, error: null });
  }
});

test('nothing in this group can turn Series (Riso) on by itself: only an explicit edit of that switch produces the patch', () => {
  const s = createEditStore({ settings: { risoReels: { enabled: false }, backup: { keep: 10 } }, memory: {} });
  s.apply('backup.keep', 12);
  assert.deepEqual(buildPatch(s), { settings: { backup: { keep: 12 } }, memory: null }, 'a save of another field never carries the switch');
  s.apply('risoReels.enabled', true);
  assert.deepEqual(buildPatch(s).settings, { backup: { keep: 12 }, risoReels: { enabled: true } });
  s.apply('risoReels.enabled', false);
  assert.deepEqual(buildPatch(s).settings, { backup: { keep: 12 } }, 'turning it back is no change');
  assert.deepEqual(hiddenErrors(createEditStore({ settings: {}, memory: {} })), [], 'no System field waits on another, so none is dropped');
  assert.ok(SYSTEM_DEFS.every((d) => isShown(d, () => undefined)), 'every System field always shows');
});

// ---------- parsing, patches and limits ----------
test('numbers keep the older limits; a time must be HH:MM; a pick is a pick; a switch is a boolean; a text box is trimmed', () => {
  assert.deepEqual(parseFor(defOf('backup.keep'), '10'), { value: 10, error: null });
  assert.equal(parseFor(defOf('backup.keep'), '61').error, 'range');
  assert.equal(parseFor(defOf('backup.keep'), '0').error, 'range');
  assert.equal(parseFor(defOf('backup.keep'), '').error, 'number');
  assert.equal(parseFor(defOf('backup.keep'), 'abc').error, 'number');
  assert.equal(parseFor(defOf('research.trendingMinHnPoints'), '5001').error, 'range');
  assert.deepEqual(parseFor(defOf('backup.dailyTime'), '02:30'), { value: '02:30', error: null });
  for (const bad of ['2:30', '24:00', '12:60', '', '12:30:15']) assert.equal(parseFor(defOf('backup.dailyTime'), bad).error, 'time', bad);
  assert.deepEqual(parseFor(defOf('aiClips.engine'), 'wan'), { value: 'wan', error: null });
  assert.deepEqual(parseFor(defOf('cloud.enabled'), true), { value: true, error: null });
  assert.deepEqual(parseFor(defOf('backup.copyToDir'), '  G:\\My Drive  ').value, 'G:\\My Drive');
  assert.deepEqual(parseFor(defOf('research.excludeTopics'), ' a \n\n b\r\nc '), { value: ['a', 'b', 'c'], error: null });
});

test('the list of numbers (when to measure a post) must be numbers, one on each line, as in the older screen', () => {
  assert.deepEqual(parseNumbers('1\n6\n24'), { value: [1, 6, 24], error: null });
  assert.deepEqual(parseNumbers(' 1 \r\n\r\n 6 '), { value: [1, 6], error: null });
  assert.equal(parseNumbers('').error, 'itemsFew', 'an empty list is refused here, as the server wants 1 to 6 (test/v5-settings-system-limits.test.js holds every limit to the server)');
  for (const bad of ['1\nsoon', '1,6', 'x', '1\n\u00a0\nNaN', 'Infinity']) assert.equal(parseNumbers(bad).error, 'numbers', bad);
  assert.deepEqual(parseFor(defOf('analytics.snapshotAgesHours'), '1\n6\n24', [1, 6, 24]), { value: [1, 6, 24], error: null });
  assert.equal(parseFor(defOf('analytics.snapshotAgesHours'), '1\nsoon').error, 'numbers');
  assert.equal(parseFor(defOf('research.competitors'), '1\nsoon').error, null, 'a list of words is not held to numbers');
});

test('the save sends only the changed System fields as the older nested patch; typing the saved value back is no change; a changed list replaces the list', () => {
  const settings = { backup: { keep: 10, dailyTime: '02:30', copyToDir: '' }, cloud: { enabled: false }, analytics: { snapshotAgesHours: [1, 6, 24] }, research: { excludeTopics: ['a'] } };
  const store = createEditStore({ settings, memory: {} });
  store.apply('backup.keep', 12);
  store.apply('cloud.enabled', true);
  store.apply('analytics.snapshotAgesHours', [2, 12]);
  assert.equal(store.count(), 3);
  assert.deepEqual(buildPatch(store), { settings: { backup: { keep: 12 }, cloud: { enabled: true }, analytics: { snapshotAgesHours: [2, 12] } }, memory: null });
  store.apply('backup.keep', 10);
  store.apply('analytics.snapshotAgesHours', [1, 6, 24]);
  assert.equal(store.count(), 1);
  store.apply('backup.copyToDir', '');
  store.apply('research.excludeTopics', []);
  assert.equal(store.count(), 2, 'an empty list where the saved list has a word is a change');
  store.discard();
  store.apply('backup.copyToDir', '');
  assert.equal(store.count(), 0, 'an empty folder where the folder is empty is no change');
});

// ---------- words ----------
test('every one of the 31 has its older label, and every pick its older name', () => {
  const F = V2.settingsA.system.fields;
  for (const d of SYSTEM_DEFS) {
    const w = systemWords(d.path);
    assert.equal(w.label, F[d.key].label, d.path);
    assert.equal(w.hint, F[d.key].hint, d.path);
    for (const v of d.options ?? []) assert.ok(systemOptionLabel(d.path, v), `${d.path}=${v}`);
  }
  assert.equal(systemOptionLabel('analytics.weeklyReportDay', 'Mon'), 'Monday');
  assert.equal(systemOptionLabel('cloud.accelerator', 'none'), 'CPU only (uses no GPU hours)');
  assert.equal(systemOptionLabel('aiClips.engine', 'h3fast'), 'MiniMax H3 Flash (480p, faster)');
  assert.equal(systemWords('risoReels.enabled').label, 'Show Series in the menu and enable the Series page');
  assert.equal(systemWords('backup.keep').hint, undefined, 'no hint where the older screen has none');
});

test('a save sentence that names a System field by its path says the field\'s words instead, longest path first; other text is untouched', () => {
  assert.equal(systemLabelsIn('Fix 1 field first: backup.keep.'), 'Fix 1 field first: Backups to keep on this PC.');
  assert.equal(systemLabelsIn('Fix first: contentMix.news, contentMix.tutorial'), 'Fix first: Verified news (%), Tutorials and workflows (%)');
  assert.equal(systemLabelsIn('Saved 2 changes.'), 'Saved 2 changes.');
  assert.equal(systemLabelsIn(undefined), '');
  assert.doesNotMatch(systemLabelsIn(SYSTEM_PATHS.join(' ')), /\b(?:backup|cloud|aiClips|contentMix|research|analytics|risoReels)\.[a-z]/i);
});

test('the words file keeps the rules of plain words: no Hinglish markers, no jargon words in labels', () => {
  const all = JSON.stringify(S);
  assert.doesNotMatch(all, /\b(?:kya|hai|karo|nahi|bahut)\b/i);
  assert.doesNotMatch(all, /\b(?:CSRF|JSON|API|endpoint|payload)\b/);
  assert.ok(Object.isFrozen(S) && Object.isFrozen(S.cards));
});
