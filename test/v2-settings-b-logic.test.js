// R4-V2 P7-S2: Settings part 2 (Voice and video, Brand and look, Publishing rules, the save bar, the route). Dependency-free: node built-ins only.
// The pure rules live in public/v2/features/settings/settings-b.logic.js (paths, values, the edit store, the patch, the phone rule);
// the field tables in settings-b.fields.js; the words in strings/en.js block `settingsB`. The views import html through core/dom.js, which
// pulls in the v1 lib.js; lib.js reads `document` once when it loads, so a tiny stub stands in for it (same trick as v2-ui-primitives.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEATURE = path.join(ROOT, 'public', 'v2', 'features', 'settings');
const L = await import('../public/v2/features/settings/settings-b.logic.js');
const F = await import('../public/v2/features/settings/settings-b.fields.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const T = STRINGS.settingsB;

// ---------- paths: read and write without touching the original ----------
test('getPath reads a dotted path and gives undefined for a missing one', () => {
  const s = { a: { b: { c: 1 } }, list: [1, 2] };
  assert.equal(L.getPath(s, 'a.b.c'), 1);
  assert.equal(L.getPath(s, 'a.x.c'), undefined);
  assert.deepEqual(L.getPath(s, 'list'), [1, 2]);
  assert.equal(L.getPath(null, 'a'), undefined);
});

test('setPath returns a new object, shares what did not change and never mutates the input', () => {
  const s = Object.freeze({ a: Object.freeze({ b: Object.freeze({ c: 1 }), keep: Object.freeze({ k: 1 }) }) });
  const next = L.setPath(s, 'a.b.c', 2);
  assert.equal(next.a.b.c, 2);
  assert.equal(s.a.b.c, 1);
  assert.equal(next.a.keep, s.a.keep, 'a branch that did not change is shared');
  assert.deepEqual(L.setPath({}, 'x.y.z', 'v'), { x: { y: { z: 'v' } } });
});

test('setPath refuses names that would reach the prototype', () => {
  assert.throws(() => L.setPath({}, '__proto__.polluted', 1), /path/i);
  assert.throws(() => L.setPath({}, 'a.constructor.b', 1), /path/i);
  assert.equal({}.polluted, undefined);
});

// ---------- sections and the legacy tabs ----------
test('sectionOf: the six sections, Accounts first, anything else opens Accounts', () => {
  assert.deepEqual(L.SECTIONS, ['accounts', 'brand', 'voice', 'ai', 'rules', 'system']);
  assert.equal(L.sectionOf([]), 'accounts');
  assert.equal(L.sectionOf(['voice']), 'voice');
  assert.equal(L.sectionOf(['nope']), 'accounts');
  assert.equal(L.sectionOf(['constructor']), 'accounts');
});

test('legacyTabFor sends a section the v1 page still draws to the tab F2 maps it to; ?tab= of the same section survives', () => {
  assert.equal(L.legacyTabFor('accounts', {}), 'connections');
  assert.equal(L.legacyTabFor('accounts', { tab: 'phone' }), 'phone');
  assert.equal(L.legacyTabFor('ai', { tab: 'secrets' }), 'secrets');
  assert.equal(L.legacyTabFor('system', { tab: 'advanced' }), 'advanced');
  assert.equal(L.legacyTabFor('system', { tab: 'phone' }), 'operations', 'a tab of another section is ignored');
  assert.equal(L.legacyTabFor('ai', {}), 'ai');
});

test('S1 owns accounts, ai and system; S2 owns brand, voice and rules', () => {
  assert.deepEqual(L.OWN_SECTIONS, ['brand', 'voice', 'rules']);
  assert.ok(L.isOwn('voice') && !L.isOwn('accounts') && !L.isOwn('constructor'));
});

// ---------- a control's text becomes a value ----------
test('parseControl: numbers must be numbers, inside the limits', () => {
  assert.deepEqual(L.parseControl('number', '1.1'), { value: 1.1, error: null });
  assert.deepEqual(L.parseControl('number', ' 12 '), { value: 12, error: null });
  assert.equal(L.parseControl('number', '').error, 'number', 'empty is not zero');
  assert.equal(L.parseControl('number', 'abc').error, 'number');
  assert.equal(L.parseControl('number', 'Infinity').error, 'number');
  assert.equal(L.parseControl('number', '2', { min: 0.7, max: 1.4 }).error, 'range');
  assert.equal(L.parseControl('number', '0.5', { min: 0.7, max: 1.4 }).error, 'range');
  assert.equal(L.parseControl('number', '0.7', { min: 0.7, max: 1.4 }).error, null);
});

test('parseControl: time, colour, lines, text, switch, multi', () => {
  assert.equal(L.parseControl('time', '18:30').value, '18:30');
  assert.equal(L.parseControl('time', '6:30 pm').error, 'time');
  assert.equal(L.parseControl('time', '').error, 'time');
  assert.equal(L.parseControl('color', '#aabbcc').value, '#aabbcc');
  assert.equal(L.parseControl('color', 'blue').error, 'colour');
  assert.deepEqual(L.parseControl('lines', ' one \n\n two\r\nthree ').value, ['one', 'two', 'three']);
  assert.deepEqual(L.parseControl('lines', '').value, []);
  assert.equal(L.parseControl('text', '  keep my spaces ').value, '  keep my spaces ');
  assert.equal(L.parseControl('switch', true).value, true);
  assert.deepEqual(L.parseControl('multi', ['instagram', 'youtube'], { options: ['youtube', 'instagram', 'facebook'] }).value, ['youtube', 'instagram'], 'canonical order');
});

test('parseControl: an always-blur list keeps lines of 2 to 60 characters', () => {
  assert.equal(L.parseControl('lines', 'a', { lineMin: 2, lineMax: 60 }).error, 'lineLength');
  assert.equal(L.parseControl('lines', 'x'.repeat(61), { lineMin: 2, lineMax: 60 }).error, 'lineLength');
  assert.deepEqual(L.parseControl('lines', 'ab\ncd', { lineMin: 2, lineMax: 60 }).value, ['ab', 'cd']);
});

test('formatControl is the reverse of parseControl for lines and null', () => {
  assert.equal(L.formatControl('lines', ['a', 'b']), 'a\nb');
  assert.equal(L.formatControl('lines', undefined), '');
  assert.equal(L.formatControl('number', 0), '0');
  assert.equal(L.formatControl('text', null), '');
});

test('sameValue compares arrays by content and ignores nothing else', () => {
  assert.ok(L.sameValue(['a', 'b'], ['a', 'b']));
  assert.ok(!L.sameValue(['a', 'b'], ['b', 'a']));
  assert.ok(L.sameValue(1, 1) && !L.sameValue(1, '1') && L.sameValue('', '') && !L.sameValue(null, ''));
  assert.ok(L.sameValue(undefined, undefined));
});

// ---------- the edit store: what the save bar counts ----------
const BASE = () => ({
  settings: { brand: { name: 'AI PopUp', handles: { instagram: 'aipop_up' } }, production: { voice: { kokoroSpeed: 1.1 }, sfx: { enabled: true } }, publishing: { platforms: ['youtube', 'instagram'] } },
  memory: { doList: ['be clear'], avoidList: [], vocabulary: [], notes: '' },
});

test('the store starts empty and counts only fields that differ from what was saved', () => {
  const st = L.createEditStore(BASE());
  assert.equal(st.count(), 0);
  assert.equal(st.apply('brand.name', 'New name'), 1);
  assert.equal(st.apply('production.voice.kokoroSpeed', 1.2), 2);
  assert.equal(st.apply('brand.name', 'New name too'), 2, 'the same field twice is still one change');
  assert.equal(st.apply('brand.name', 'AI PopUp'), 1, 'typing the old value back removes the change');
  assert.equal(st.apply('production.sfx.enabled', true), 1, 'a switch left as it was is not a change');
});

test('an empty text or list where nothing was saved is not a change (type and delete leaves the page clean), but emptying a saved value is', () => {
  const st = L.createEditStore(BASE());
  assert.equal(st.apply('brand.promise', 'x'), 1);
  assert.equal(st.apply('brand.promise', ''), 0);
  assert.equal(st.apply('audience.segments', []), 0);
  assert.equal(st.apply('brand.name', ''), 1);
});

test('the store compares lists by content, so a re-ordered or equal list is judged right', () => {
  const st = L.createEditStore(BASE());
  assert.equal(st.apply('publishing.platforms', ['youtube', 'instagram']), 0);
  assert.equal(st.apply('publishing.platforms', ['youtube']), 1);
  assert.equal(st.apply('memory.doList', ['be clear']), 1);
  assert.equal(st.apply('memory.doList', ['be clear', 'be kind']), 2);
});

test('a value that cannot be read (a number that is not a number) is a change with an error until it is fixed', () => {
  const st = L.createEditStore(BASE());
  st.apply('production.voice.kokoroSpeed', 'abc', 'number');
  assert.equal(st.count(), 1);
  assert.deepEqual(st.errors(), [{ path: 'production.voice.kokoroSpeed', error: 'number' }]);
  st.apply('production.voice.kokoroSpeed', 1.1);
  assert.equal(st.count(), 0, 'fixed back to the saved value');
  assert.deepEqual(st.errors(), []);
});

test('entries() is a copy: changing it changes nothing in the store', () => {
  const st = L.createEditStore(BASE());
  st.apply('brand.name', 'X');
  const e = st.entries();
  e.clear();
  assert.equal(st.count(), 1);
});

test('subscribers hear every count change with the count before it', () => {
  const st = L.createEditStore(BASE());
  const heard = [];
  const off = st.subscribe((n, prev) => heard.push([prev, n]));
  st.apply('brand.name', 'A');
  st.apply('brand.name', 'B'); // same count: nothing to say
  st.apply('brand.name', 'AI PopUp');
  off();
  st.apply('brand.name', 'C');
  assert.deepEqual(heard, [[0, 1], [1, 0]]);
});

test('discard empties the store; rebase takes the saved values as the new truth and drops edits that now equal them', () => {
  const st = L.createEditStore(BASE());
  st.apply('brand.name', 'A');
  st.apply('production.voice.kokoroSpeed', 1.3);
  const saved = BASE();
  saved.settings.brand.name = 'A';
  st.rebase(saved);
  assert.equal(st.count(), 1, 'only the speed is still different');
  st.discard();
  assert.equal(st.count(), 0);
  assert.equal(st.baselineValue('brand.name'), 'A');
});

test('the store does not keep the objects it was given (a later change to them does not leak in)', () => {
  const base = BASE();
  const st = L.createEditStore(base);
  base.settings.brand.name = 'changed behind its back';
  assert.equal(st.baselineValue('brand.name'), 'AI PopUp');
});

test('a path with a dangerous name is refused', () => {
  const st = L.createEditStore(BASE());
  assert.throws(() => st.apply('__proto__.x', 1), /path/i);
});

// ---------- the patch the save sends ----------
test('buildPatch sends only the changed fields, nested; lists whole; brand memory as one full object', () => {
  const st = L.createEditStore(BASE());
  st.apply('brand.handles.instagram', 'new_handle');
  st.apply('publishing.platforms', ['youtube']);
  st.apply('memory.notes', 'hello');
  const patch = L.buildPatch(st);
  assert.deepEqual(patch.settings, { brand: { handles: { instagram: 'new_handle' } }, publishing: { platforms: ['youtube'] } });
  assert.deepEqual(patch.memory, { doList: ['be clear'], avoidList: [], vocabulary: [], notes: 'hello' }, 'the whole memory, because the server replaces it');
});

test('buildPatch gives null for the part that did not change', () => {
  const st = L.createEditStore(BASE());
  assert.deepEqual(L.buildPatch(st), { settings: null, memory: null });
  st.apply('memory.notes', 'x');
  assert.equal(L.buildPatch(st).settings, null);
});

test('buildPatch: changing publishing.mode to auto sets auto.enabled=true; to export_only sets auto.enabled=false', () => {
  const st = L.createEditStore(BASE());
  st.apply('publishing.mode', 'auto');
  const patch = L.buildPatch(st);
  assert.deepEqual(patch.settings.publishing, { mode: 'auto', auto: { enabled: true } });

  const st2 = L.createEditStore(BASE());
  st2.apply('publishing.mode', 'export_only');
  const patch2 = L.buildPatch(st2);
  assert.deepEqual(patch2.settings.publishing, { mode: 'export_only', auto: { enabled: false } });
});

test('isShown: no showIf → always visible; showIf.in matches → visible; does not match → hidden', () => {
  const plain = { path: 'brand.name', kind: 'text' };
  const conditional = { path: 'publishing.auto.maxPerDay', kind: 'number', showIf: { path: 'publishing.mode', in: ['auto'] } };
  assert.ok(L.isShown(plain, () => undefined), 'no showIf → always shown');
  assert.ok(L.isShown(conditional, (p) => (p === 'publishing.mode' ? 'auto' : undefined)), 'mode=auto → shown');
  assert.ok(!L.isShown(conditional, (p) => (p === 'publishing.mode' ? 'export_only' : undefined)), 'mode=export_only → hidden');
  assert.ok(!L.isShown(conditional, () => undefined), 'mode undefined → hidden');
});

test('buildPatch: an old "auto mode but switched off" state is repaired by any automatic-rule save, not only a mode change', () => {
  const base = BASE();
  const stuck = { ...base, settings: { ...base.settings, publishing: { ...base.settings.publishing, mode: 'auto', auto: { ...(base.settings.publishing?.auto ?? {}), enabled: false, maxPerDay: 1 } } } };
  const st = L.createEditStore(stuck);
  st.apply('publishing.auto.maxPerDay', 2);
  assert.equal(L.buildPatch(st).settings.publishing.auto.enabled, true, 'the switch follows the saved mode (auto)');
  // Not auto: an automatic-rule edit keeps the switch off.
  const manual = { ...base, settings: { ...base.settings, publishing: { ...base.settings.publishing, mode: 'publish_approved', auto: { ...(base.settings.publishing?.auto ?? {}), enabled: false, maxPerDay: 1 } } } };
  const st2 = L.createEditStore(manual);
  st2.apply('publishing.auto.maxPerDay', 3);
  assert.equal(L.buildPatch(st2).settings.publishing.auto.enabled, false);
  // An edit outside publishing leaves publishing out of the patch entirely.
  const st3 = L.createEditStore(stuck);
  st3.apply('production.ideasPerDay', 2);
  assert.equal(L.buildPatch(st3).settings.publishing, undefined);
});

test('retired fields are not in FIELDS (production.style, brand.positioning, publishing.auto.enabled)', () => {
  const all = new Map(Object.values(F.FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => [d.path, d]));
  const RETIRED = ['production.style', 'brand.positioning', 'publishing.auto.enabled'];
  for (const p of RETIRED) {
    assert.ok(!all.has(p), `${p} must be retired from FIELDS`);
  }
});

// ---------- what the server says about an upload, in our words ----------
test('uploadErrorKey maps the server messages of the clip and photo uploads to a plain-English key; anything else is "other"', () => {
  assert.equal(L.uploadErrorKey('Confirm that this is your own voice (voice_consent=1 is required)'), 'consent');
  assert.equal(L.uploadErrorKey('A transcript of the reference clip is required (transcript must not be empty)'), 'transcriptNeeded');
  assert.equal(L.uploadErrorKey('Transcript is too long (max 500 characters; got 600)'), 'transcriptLong');
  assert.equal(L.uploadErrorKey('Voice reference must be a .wav or .mp3 file (got: txt)'), 'fileType');
  assert.equal(L.uploadErrorKey('The file content does not match its extension'), 'fileContent');
  for (const other of ['Unexpected response (500)', '', undefined, null, 'EPERM: rmSync failed']) assert.equal(L.uploadErrorKey(other), 'other', String(other));
  for (const key of ['consent', 'transcriptNeeded', 'transcriptLong', 'fileType', 'fileContent', 'other']) assert.ok(T.voiceCard.err[key], `a sentence for ${key}`);
});

// ---------- the phone ----------
test('isLaptopHost: only this PC may change settings; any other host (the phone address) is read-only', () => {
  for (const h of ['127.0.0.1', 'localhost', '[::1]', '::1']) assert.equal(L.isLaptopHost(h), true, h);
  for (const h of ['laptop.tail1234.ts.net', '192.168.1.5', '', undefined, null, 'localhost.evil.com']) assert.equal(L.isLaptopHost(h), false, String(h));
});

// ---------- field tables ----------
test('every field in the tables has a kind the form can draw, a label in strings and no duplicate path', () => {
  const kinds = new Set(['text', 'textarea', 'number', 'time', 'select', 'seg', 'switch', 'color', 'lines', 'multi']);
  const seen = new Set();
  for (const [section, tabs] of Object.entries(F.FIELDS)) {
    assert.ok(L.isOwn(section), `${section} is one of ours`);
    for (const [tab, defs] of Object.entries(tabs)) {
      for (const d of defs) {
        assert.ok(kinds.has(d.kind), `${d.path}: kind ${d.kind}`);
        assert.ok(T.f[d.path]?.label, `${d.path}: label`);
        assert.ok(!seen.has(d.path), `${d.path} appears twice`);
        seen.add(d.path);
        if (['select', 'seg', 'multi'].includes(d.kind)) {
          assert.ok(Array.isArray(d.options) && d.options.length >= 2, `${d.path}: options`);
          for (const o of d.options) assert.ok(T.opt[d.path]?.[o] || d.optionsFromServer, `${d.path}: label for option ${o}`);
        }
      }
      assert.ok(T.tabs[section]?.[tab], `${section}/${tab}: tab name`);
    }
  }
  assert.ok(seen.size > 100, `the tables carry the settings (${seen.size})`);
});

test('the tabs of each section: legacy tab names that F2 maps into a section open the matching tab', () => {
  assert.ok(F.TAB_ORDER.brand.includes('creator') && F.TAB_ORDER.brand.includes('memory'), 'brand has creator and memory');
  assert.equal(F.TAB_ORDER.brand.includes('theme'), false, 'theme tab removed from brand; it moved to the page-bar button');
  assert.ok(F.TAB_ORDER.rules.includes('publishing') && F.TAB_ORDER.rules.includes('comment-dm'));
  assert.deepEqual(F.TAB_ORDER.voice.slice(0, 1), ['voice']);
});

// Nothing the v1 Settings page could change is lost: every field v1 draws for these tabs is in our tables, with the same kind and the same options.
const setupSrc = fs.existsSync(path.join(ROOT, 'public', 'js', 'views', 'setup.js')) ? fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'setup.js'), 'utf8') : null;
// Fields intentionally removed from FIELDS: no server reader exists or the coupling is handled automatically.
const RETIRED = Object.freeze({
  'production.style': 'no server reader; presenter engine selection is the real control',
  'brand.positioning': 'no server reader (generate.js only uses promise and tone); PENDING row for owner',
  'publishing.auto.enabled': 'coupling: buildPatch sets it from publishing.mode automatically',
});
test('coverage: every v1 field of the brand, presenter, production, screen, reel engine, publishing, automation and comment tabs exists here (kind and options match)', { skip: !setupSrc }, () => {
  const body = setupSrc.slice(setupSrc.indexOf('const SECTIONS = {'), setupSrc.indexOf('\n};\n', setupSrc.indexOf('const SECTIONS = {')) + 3);
  const legacy = new Function(`const CARD_STYLES = [{ value: 'blue' }, { value: 'pink' }, { value: 'neo' }]; const AI_PROVIDER_FIELDS = []; ${body}; return SECTIONS;`)();
  const mine = new Map(Object.values(F.FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => [d.path, d]));
  const KIND = { number: ['number'], checkbox: ['switch'], select: ['select', 'seg'], lines: ['lines', 'multi'], time: ['time'], color: ['color'], textarea: ['textarea'], text: ['text'] };
  const missing = [];
  const wrong = [];
  for (const group of ['brand', 'presenter', 'production', 'screenTutorial', 'reelEngine', 'publishing', 'automation', 'community']) {
    for (const [p, , type = 'text', , options] of legacy[group]) {
      if (group === 'community' && !p.startsWith('community.')) continue; // analytics and backup belong to System (S1)
      if (Object.prototype.hasOwnProperty.call(RETIRED, p)) continue; // explicitly retired
      const d = mine.get(p);
      if (!d) { missing.push(p); continue; }
      if (!KIND[type].includes(d.kind)) wrong.push(`${p}: ${type} -> ${d.kind}`);
      if (type === 'select') {
        const want = options.map((o) => (typeof o === 'string' ? o : o.value)).sort();
        const have = [...d.options].sort();
        if (JSON.stringify(want) !== JSON.stringify(have)) wrong.push(`${p}: options ${have} vs ${want}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'v1 fields with no home here');
  assert.deepEqual(wrong, []);
});

test('the also-blur list, the brand memory fields and the platforms switches are in the tables', () => {
  const all = new Map(Object.values(F.FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => [d.path, d]));
  assert.equal(all.get('production.screenTutorial.alwaysBlur').kind, 'lines');
  assert.equal(all.get('production.screenTutorial.alwaysBlur').lineMin, 2);
  for (const k of ['doList', 'avoidList', 'vocabulary', 'notes']) assert.ok(all.has(`memory.${k}`), k);
  assert.equal(all.get('publishing.platforms').kind, 'multi');
  assert.deepEqual(all.get('publishing.platforms').options, ['youtube', 'instagram', 'facebook']);
});

// ---------- words ----------
test('the words: simple English, no leftover placeholders, every hint short enough to read at a glance', () => {
  const walk = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? walk(v, `${p}.${k}`) : [[`${p}.${k}`, String(v)]]));
  for (const [where, text] of walk(T)) {
    assert.ok(text.trim() !== '', `${where} is empty`);
    assert.ok(!/\b(TODO|lorem)\b/i.test(text), where);
  }
  for (const [p, f] of Object.entries(T.f)) assert.ok((f.hint ?? '').length <= 260, `${p}: hint is ${(f.hint ?? '').length} characters`);
});

test('the words about keys and secrets never ask for one here', () => {
  const all = JSON.stringify(T).toLowerCase();
  assert.ok(!/paste (your|the) (api )?(key|token|secret)/.test(all), 'this part of Settings takes no secret');
});

// ---------- the files ----------
test('files stay small (400 lines), the route file exists and no file calls confirm( or uses an inline style', () => {
  const files = fs.readdirSync(FEATURE).filter((f) => f.endsWith('.js') && (/^(voice|brand|rules)\.view|^settings\.route|^settings-b\./.test(f)));
  assert.ok(files.length >= 6, files.join(', '));
  for (const f of files) {
    const src = fs.readFileSync(path.join(FEATURE, f), 'utf8');
    assert.ok(src.split('\n').length <= 400, `${f} is ${src.split('\n').length} lines`);
    assert.ok(!/(?<![\w$])confirm\s*\(/.test(src), `${f}: confirm(`);
    assert.ok(!/\bstyle\s*=|\.style\s*[.=[]|\b(?:const|let|var) style\b/.test(src.replace(/\/\/.*$/gm, '')), `${f}: inline style`);
    assert.ok(!/innerHTML\s*=/.test(src), `${f}: innerHTML`);
    assert.ok(!/\bgroup\s*:\s*'more'/.test(src), `${f}: must use level: 'more', not group: 'more'`);
  }
});

test('phase 3: each tab has at most 6 basic (non-more) fields visible at first glance', () => {
  for (const [section, tabs] of Object.entries(F.FIELDS)) {
    for (const [tab, defs] of Object.entries(tabs)) {
      const basicCount = defs.filter((d) => d.level !== 'more').length;
      assert.ok(basicCount <= 6, `${section}/${tab} has ${basicCount} basic fields (max 6)`);
    }
  }
});
