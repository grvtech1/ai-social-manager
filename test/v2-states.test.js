// v2 "5 states" coverage without changing a look (loading, empty, error, populated, edge). Pure Node (fake DOM, no browser):
//  1. empty: the two views that had no empty state (Automations, the "More tools" bridge) now say so and name the next action;
//  2. announcements: #announce-polite is a role=status; a page that is still loading says "Loading…" once through it; every feature that draws the
//     shared error box also says it through the assertive region (role=alert); only the two page regions exist (test/v2-live-regions.test.js);
//  3. copy: no generic "Something went wrong" in the v2 strings; the replaced sentences say what happened, why (if known) and what to do, in plain words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, documentElement: { dataset: {} }, createElement: () => ({}) };
globalThis.window ??= globalThis;
globalThis.location ??= { hash: '' };
globalThis.localStorage ??= { getItem: () => null, setItem() {} };

const { createDocument, shellDocument, fakeTimers, FakeEvent } = await import('./v2-fake-dom.mjs');
const { STRINGS } = await import('../public/v2/strings/en.js');
const auto = await import('../public/v2/features/automations/automations.model.js');
const autoView = await import('../public/v2/features/automations/automations.view.js');
const { mountLegacyView } = await import('../public/v2/features/bridges/legacy-mount.js');
const { createLoadingSayer, LOADING_SAY_MS } = await import('../public/v2/core/loading-say.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const V2 = path.join(ROOT, 'public/v2');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sentences = (text) => (text.match(/[.!?](\s|$)/g) ?? []).length;
const tick = () => new Promise((r) => setImmediate(r));

// ---------- 1. empty ----------
const settings = { publishing: { timezone: 'Asia/Kolkata' }, research: { dailyTime: '09:00' }, backup: { dailyTime: '02:30' }, analytics: { weeklyReportDay: 'Mon', weeklyReportTime: '09:00' }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' }, community: { fetchComments: true, keywordDm: { enabled: true, pollMinutes: 5 } }, production: { autoDraftDaysAhead: 2 }, imagePosts: { autoDraftPerDay: 1 } };
const ops = { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } };
const model = auto.buildAutomations({ settings, ops, jobs: [], videos: [], now: Date.parse('2026-11-05T12:00:00.000Z') });

test('automations: with no routines the page says so and offers Settings; with routines nothing changes', () => {
  const none = String(autoView.automationsHtml({ ...model, routines: [], groups: [] }));
  assert.match(none, /class="pp-empty"/);
  assert.ok(none.includes(STRINGS.automations.empty.title));
  assert.ok(none.includes(STRINGS.automations.empty.body));
  assert.match(none, /href="#\/settings"/);
  assert.match(none, new RegExp(`>${STRINGS.automations.empty.action}<`));
  const full = String(autoView.automationsHtml(model));
  assert.doesNotMatch(full, /pp-empty/, 'a normal page has no empty state');
  assert.match(full, /id="au-body"/);
});

function bridgeRig({ observer = true } = {}) {
  const doc = createDocument();
  const host = doc.createElement('div');
  doc.body.append(host);
  const made = [];
  class FakeObserver {
    constructor(cb) { this.cb = cb; made.push(this); }
    observe() {}
    disconnect() {}
  }
  const deps = { say: () => {}, paint: (el, markup) => { el.markup = String(markup); }, Observer: observer ? FakeObserver : null };
  return { doc, host, deps, made };
}
const stateMarkup = (host) => host.querySelector('.pp-bridge__state')?.markup ?? '';

test('bridge: an older page that draws nothing gets a plain note with Try again', async () => {
  const { host, deps } = bridgeRig();
  const m = mountLegacyView(host, { name: 'x', load: async () => ({ render: async () => ({}) }) }, deps);
  await m.ready;
  const markup = stateMarkup(host);
  assert.match(markup, /pp-empty/);
  assert.ok(markup.includes(STRINGS.bridges.empty.title));
  assert.match(markup, /data-action="retry"/);
  assert.ok(markup.includes(STRINGS.bridges.empty.action));
});

test('bridge: a page that drew something has no empty note; one that draws later loses the note', async () => {
  const drawn = bridgeRig();
  const a = mountLegacyView(drawn.host, { name: 'x', load: async () => ({ render: async (el) => { const p = el.ownerDocument.createElement('p'); p.textContent = 'Hello'; el.append(p); } }) }, drawn.deps);
  await a.ready;
  assert.equal(stateMarkup(drawn.host), '', 'no empty note');

  const late = bridgeRig();
  let pageEl = null;
  const b = mountLegacyView(late.host, { name: 'x', load: async () => ({ render: async (el) => { pageEl = el; } }) }, late.deps);
  await b.ready;
  assert.match(stateMarkup(late.host), /pp-empty/);
  const p = pageEl.ownerDocument.createElement('p');
  p.textContent = 'Late';
  pageEl.append(p);
  late.made.at(-1).cb([]); // the page changed: the observer runs
  assert.equal(stateMarkup(late.host), '', 'the note goes when the page draws');
});

test('bridge: Try again on the empty note loads the page again', async () => {
  const { host, deps } = bridgeRig();
  let renders = 0;
  const m = mountLegacyView(host, { name: 'x', load: async () => ({ render: async () => { renders += 1; } }) }, deps);
  await m.ready;
  assert.equal(renders, 1);
  const ev = new FakeEvent('click');
  ev.target = { closest: (sel) => (sel.includes('retry') ? {} : null) };
  host.querySelector('.pp-bridge').dispatchEvent(ev);
  await tick();
  await tick();
  assert.equal(renders, 2);
});

// ---------- 2. announcements ----------
test('#announce-polite is a role=status (and still aria-live polite); #alert-region is the role=alert', () => {
  const index = read('public/v2/index.html');
  assert.match(index, /<div id="announce-polite"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(index, /<div id="alert-region"[^>]*role="alert"[^>]*aria-live="assertive"/);
});

function fakeObserverClass() {
  const made = [];
  class FakeObserver {
    constructor(cb) { this.cb = cb; this.connected = false; made.push(this); }
    observe(target, options) { this.target = target; this.options = options; this.connected = true; }
    disconnect() { this.connected = false; }
    deliver() { if (this.connected) this.cb([]); }
  }
  return { FakeObserver, made };
}

function sayerRig() {
  const { doc, view } = shellDocument();
  const timers = fakeTimers();
  const said = [];
  const { FakeObserver, made } = fakeObserverClass();
  const sayer = createLoadingSayer({ doc, say: (kind, text) => said.push([kind, text]), Observer: FakeObserver, timers });
  return { doc, view, timers, said, sayer, observer: () => made.at(-1) };
}

test('loading: a page still loading after a moment says "Loading…" once, politely', () => {
  const r = sayerRig();
  assert.equal(r.sayer.start(), true);
  assert.deepEqual(r.observer().options, { attributes: true, attributeFilter: ['aria-busy'], childList: true, subtree: true });
  r.view.setAttribute('aria-busy', 'true');
  r.observer().deliver();
  r.timers.advance(LOADING_SAY_MS - 1);
  assert.deepEqual(r.said, [], 'not yet: a page that loads at once says nothing');
  r.timers.advance(1);
  assert.deepEqual(r.said, [['polite', STRINGS.shell.loading]]);
  r.observer().deliver(); // more changes in the same episode
  r.timers.advance(5000);
  assert.equal(r.said.length, 1, 'once per episode');
  r.view.removeAttribute('aria-busy');
  r.observer().deliver();
  r.view.setAttribute('aria-busy', 'true');
  r.observer().deliver();
  r.timers.advance(LOADING_SAY_MS);
  assert.equal(r.said.length, 2, 'the next slow page says it again');
});

test('loading: a page that finishes before the moment says nothing; a skeleton inside the page counts', () => {
  const r = sayerRig();
  r.sayer.start();
  r.view.setAttribute('aria-busy', 'true');
  r.observer().deliver();
  r.timers.advance(LOADING_SAY_MS - 100);
  r.view.removeAttribute('aria-busy');
  r.observer().deliver();
  r.timers.advance(5000);
  assert.deepEqual(r.said, []);
  assert.equal(r.timers.pending(), 0, 'the timer was cleared');

  const sk = r.doc.createElement('div');
  sk.className = 'sk-wrap';
  r.view.append(sk);
  r.observer().deliver();
  r.timers.advance(LOADING_SAY_MS);
  assert.deepEqual(r.said, [['polite', STRINGS.shell.loading]]);
});

test('loading: stop() disconnects and cancels; start() twice watches once; no #view means nothing to watch', () => {
  const r = sayerRig();
  r.sayer.start();
  assert.equal(r.sayer.start(), true);
  r.view.setAttribute('aria-busy', 'true');
  r.observer().deliver();
  r.sayer.stop();
  r.timers.advance(5000);
  assert.deepEqual(r.said, []);
  assert.equal(r.sayer.running(), false);
  const bare = createLoadingSayer({ doc: createDocument(), say: () => {}, Observer: fakeObserverClass().FakeObserver });
  assert.equal(bare.start(), false);
});

test('loading: the real app starts it on a v2 route and stops it on a legacy one', () => {
  const app = read('public/v2/app.js');
  assert.match(app, /createLoadingSayer\(\{ doc: document \}\)/);
  assert.match(app, /loadingSayer\.start\(\)/);
  assert.match(app, /loadingSayer\.stop\(\)/);
});

test('errors: every feature that draws the shared error box also says it through the assertive region', () => {
  const features = path.join(V2, 'features');
  const bare = [];
  for (const dir of fs.readdirSync(features)) {
    const files = fs.readdirSync(path.join(features, dir)).filter((f) => f.endsWith('.js')).map((f) => read(`public/v2/features/${dir}/${f}`));
    const draws = files.some((s) => /import \{[^}]*\berror\b[^}]*\} from '\.\.\/\.\.\/ui\/state\.js'/.test(s));
    const says = files.some((s) => /say\('assertive'|announceError\(|announce\('assertive'|\.say\('assertive'/.test(s));
    if (draws && !says) bare.push(dir);
  }
  assert.deepEqual(bare, [], 'these features draw an error box without saying it');
});

test('errors: the shared error box has no role of its own (the page says it once, in the one assertive region)', () => {
  const state = read('public/v2/ui/state.js');
  assert.doesNotMatch(state.replace(/\/\/.*$/gm, ''), /role="(?:alert|status|log)"|aria-live/);
});

// ---------- 3. copy ----------
const stringFiles = () => fs.readdirSync(path.join(V2, 'strings')).filter((f) => f.endsWith('.js')).map((f) => [f, read(`public/v2/strings/${f}`)]);

test('copy: no generic "Something went wrong" is left in the v2 strings or views', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  const hits = walk(V2).filter((f) => /something went wrong/i.test(fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n')));
  assert.deepEqual(hits.map((f) => path.relative(ROOT, f)), []);
  assert.ok(stringFiles().length >= 2);
});

test('copy: the replaced sentences say what happened, why (if known) and what to do, in plain words', () => {
  const replaced = [
    ['settingsA.plain.other', STRINGS.settingsA.plain.other],
    ['settingsA.accounts.errorGeneric', STRINGS.settingsA.accounts.errorGeneric],
    ['posts.actions.unknown', STRINGS.posts.actions.unknown],
  ];
  for (const [name, text] of replaced) {
    assert.ok(sentences(text) >= 3, `${name}: three parts (${text})`);
    assert.match(text, /try again|sign in again|read the technical/i, `${name}: names the next step`);
    assert.doesNotMatch(text, /something went wrong|oops|exception|stack/i, name);
  }
});

// ---------- 4. a write that lost its connection may have gone through: no page may call it "not saved" ----------
const dropped = () => Object.assign(new Error(STRINGS.errors.offlineWrite), { code: 'offline', status: 0 });

test('dropped write: the Settings save bar says only that it may not have been saved, and keeps the change', async () => {
  const logic = await import('../public/v2/features/settings/settings-b.logic.js');
  const { createSaveController } = await import('../public/v2/features/settings/settings-b.save.js');
  for (const failOn of ['/api/settings', '/api/brand-memory']) {
    const store = logic.createEditStore({ settings: { brand: { name: 'AI PopUp' } }, memory: { doList: [], avoidList: [], vocabulary: [], notes: '' } });
    const shown = [];
    const said = [];
    const ctl = createSaveController({
      store, api: async (m, p, body) => { if (p === failOn) throw dropped(); return body; },
      say: (kind, text) => said.push([kind, text]), paint: () => {}, showStatus: (text) => shown.push(text),
    });
    if (failOn === '/api/settings') store.apply('brand.name', 'N'); else store.apply('memory.notes', 'x');
    assert.equal(await ctl.save(), 'failed');
    assert.equal(shown.at(-1), STRINGS.errors.offlineWrite, failOn);
    assert.deepEqual(said.at(-1), ['assertive', STRINGS.errors.offlineWrite]);
    assert.equal(store.count(), 1, 'the change is still there');
  }
});

test('dropped write: saving a key does not claim the old key is still in use', async () => {
  const secrets = await import('../public/v2/features/settings/ai.secrets.js');
  const doc = createDocument();
  const panel = doc.createElement('div');
  const row = doc.createElement('li');
  row.setAttribute('data-secret-row', 'groq_api_key');
  row.setAttribute('data-problem-host', '');
  row.setAttribute('data-secret-set', 'true');
  const input = doc.createElement('input');
  input.setAttribute('data-secret', 'groq_api_key');
  input.value = 'sk-NEW';
  const button = doc.createElement('button');
  row.append(input, button);
  panel.append(row);
  const deps = { save: async () => { throw dropped(); }, confirm: async () => true, done: () => {}, problem: () => {} };
  const act = secrets.secretActions({ panel, redraw: async () => {}, changed: () => {} }, deps)['secret-save'];
  await assert.rejects(act(button), (e) => e.message === STRINGS.errors.offlineWrite);
});

// Every place that puts its own "it failed / was not saved" words around a write goes through failText(), so a dropped write shows only its own sentence.
const WRITE_FAILURES = {
  'automations/automations.route.js': ['T.toasts.toggleFailed', 'T.toasts.startFailed', 'T.toasts.resumeFailed', 'T.toasts.stopFailed'],
  'calendar/calendar.route.js': ['T.toasts.makeFailed', 'T.toasts.planFailed'],
  'calendar/calendar.sheets.js': ['fmt(failed,'],
  'ideas/ideas.own-sheet.js': ['T.failed'],
  'ideas/ideas.route.js': ['T.toasts.dropFailed', 'T.toasts.startFailed', 'T.actions.researchFailed'],
  'inbox/inbox.actions.js': ['T.said.draftFailed', 'T.said.sendFailed', 'how.failed,', 'T.said.undoFailed'],
  'inbox/inbox.route.js': ['T.fetchFailed'],
  'posts/posts.route.js': ['T.make.failed', 'T.actions.failed'],
  'settings/ai.secrets.js': ['S.notSaved'],
  'settings/brand.view.js': ['P.failed', 'P.removeFailed'],
  'settings/voice.view.js': ['C.err[key]', 'C.refRemoveFailed'],
  'today/today.route.js': ['T.done.failed'],
  'videos/actions.view.js': ['A.failed', 'R.tooLate'],
  'videos/videos.route.js': ['fmt(failed,'],
};

test('dropped write: every "it failed" sentence around a write gives way to the connection sentence', () => {
  const bare = [];
  for (const [file, keys] of Object.entries(WRITE_FAILURES)) {
    const lines = read(`public/v2/features/${file}`).split('\n');
    for (const key of keys) {
      const uses = lines.filter((l) => l.includes(key));
      assert.ok(uses.length > 0, `${file}: ${key} is still used`);
      if (uses.some((l) => !l.includes('failText('))) bare.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(bare, []);
});
