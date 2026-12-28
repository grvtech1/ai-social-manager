// App v5 (UI3 parity, slice A): the Settings screen as markup (strings in, HTML out; no DOM). The controls come from the older field
// definitions, the words from the older screens' settingsB block and the new v5 words file. Every value is escaped, nothing carries a
// style attribute (the CSP blocks it), every control has a name, and the phone gets words only, no controls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { openModel, GROUPS, CARDS, defOf } from '../public/v5/features/settings/settings.model.js';
import {
  pageView, controlView, cardView, navView, barView, idFor, errorText, loadingView, failedView, problemsNote,
} from '../public/v5/features/settings/settings.view.js';

const T = V2.settingsB;
const FAKE_SECRET = 'fake-secret-token-12345';
const FAKE_PRIVATE = 'FAKE_PRIVATE_FOLDER';

// A saved state like the server's, with values this screen must never draw mixed in (fake ones only).
const saved = () => ({
  settings: {
    production: { coldOpen: 'auto', motion: 'dynamic', voice: { provider: 'kokoro', kokoroVoice: 'af_heart', kokoroSpeed: 1.1 }, sfx: { enabled: true }, tighten: { enabled: false, maxPause: 0.6 } },
    engineReels: { enabled: true, shotPromotion: false },
    publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram'], postTimes: { youtube: '18:30' } },
    brand: { name: 'Demo <b>Channel</b>', colors: { primary: '#3b63ff' } },
    audience: { language: 'hinglish' },
    ai: { debugToken: FAKE_SECRET }, // a value the screen never draws (the AI fields it does draw are held by v5-settings-ai-view)
    risoReels: { workDir: FAKE_PRIVATE }, // a laptop-only folder the server will not change over the web: no field draws it (the backup folder, a System field, is drawn and held by v5-settings-system-view)
    secrets: { anthropic_api_key: FAKE_SECRET },
  },
  memory: { doList: ['Short lines'], avoidList: [], vocabulary: [], notes: 'Keep it plain' },
});
const open = (hostname = 'localhost', extra = {}) => openModel({ data: { ...saved(), problems: [], ...extra }, hostname });
const page = (hostname, current) => String(pageView(open(hostname), { current }));
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i);
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

test('the page has one h1, the start and the ten sections in order in the drawer; it opens at the start, with no section open', () => {
  const out = page('localhost');
  assert.equal(out.match(/<h1\b/g).length, 1);
  assert.match(out, new RegExp(`<h1[^>]*>${W.title}</h1>`));
  const nav = [...out.matchAll(/<button[^>]*data-go="([\w-]+)"/g)].map((m) => m[1]);
  const ids = ['brand', 'voice', 'reel-engine', 'personal', 'accounts', 'rules', 'safety', 'ai', 'system', 'operations'];
  assert.deepEqual(nav, ids);
  assert.equal(out.match(/data-go=""/g).length, 2, 'the first card, and the way back on a phone');
  const panels = [...out.matchAll(/<section class="set-panel"([^>]*)>/g)].map((m) => attrs(m[1]));
  assert.deepEqual(panels.map((p) => p.id), ids.map((id) => `set-p-${id}`));
  assert.deepEqual(panels.map((p) => 'hidden' in p || /\shidden\b/.test(out.match(new RegExp(`<section class="set-panel"[^>]*id="${p.id}"[^>]*>`))[0])), panels.map(() => true));
  assert.match(out, /data-go=""[^>]*aria-current="true"/);
  assert.doesNotMatch(out.match(/<div class="set-start"[^>]*>/)[0], /hidden/);
  assert.match(page('localhost', 'brand').match(/<div class="set-start"[^>]*>/)[0], /hidden/, 'an open section takes the place of the start');
  assert.doesNotMatch(out.match(/data-go="brand"[^>]*>/)[0], /aria-current/);
  noStyle(out);
});

test('the Safety panel leaves one slot for its own file, with the group name and a line about it, and no field control', () => {
  const out = page('localhost');
  const safety = out.match(/<section class="set-panel"[^>]*id="set-p-safety"[\s\S]*?<\/section>/)[0];
  assert.match(safety, /<h2 id="set-g-safety" tabindex="-1">Stop and pause<\/h2>/);
  assert.match(safety, /<div class="saf-slot" data-slot="safety"><\/div>/);
  assert.doesNotMatch(safety, /class="set-ctl|class="set-ro/);
  assert.equal(out.match(/data-slot="safety"/g).length, 1);
  assert.doesNotMatch(out, /data-slot="(?!safety|ai"|ai-more"|accounts"|keys"|personal"|operations"|series"|reel-check"|word-fixes")/, 'no other slot than the live groups (AI has two: its question, and the part inside More options), the Series list, the 3D check and the words he corrected');
  assert.match(out, /<div class="ops-slot" data-slot="operations"><\/div>/, 'the Operations group leaves its own slot');
  const ai = out.match(/<section class="set-panel"[^>]*id="set-p-ai"[\s\S]*?<\/section>/)[0];
  assert.match(ai, /<div class="ai-slot" data-slot="ai"><\/div>/, 'the AI group leaves its own slot above its cards');
  assert.equal(out.match(/data-slot="ai"/g).length, 1);
  const accounts = out.match(/<section class="set-panel"[^>]*id="set-p-accounts"[\s\S]*?<\/section>/)[0];
  assert.match(accounts, /<h2 id="set-g-accounts" tabindex="-1">Accounts<\/h2>/);
  assert.match(accounts, /<div class="acc-slot" data-slot="accounts"><\/div>/, 'the Accounts group leaves its own slot');
  assert.doesNotMatch(accounts, /class="set-ctl|class="set-ro/);
  assert.match(accounts, /<div class="keys-slot" data-slot="keys"><\/div>/, 'and a second one for its keys');
  assert.equal(out.match(/data-slot="accounts"/g).length, 1);
  assert.equal(out.match(/data-slot="keys"/g).length, 1);
  assert.equal(String(pageView(open('192.168.0.9'), { current: 'accounts' })).match(/data-slot="accounts"/g).length, 1, 'a phone has the Accounts slot too: it shows words only');
  assert.equal(String(pageView(open('192.168.0.9'), { current: 'accounts' })).match(/data-slot="keys"/g).length, 1, 'and the keys slot');
  assert.equal(String(pageView(open('192.168.0.9'), { current: 'ai' })).match(/data-slot="ai"/g).length, 1, 'a phone has the AI slot too: it shows words only');
  assert.equal(String(pageView(open('192.168.0.9'), { current: 'safety' })).match(/data-slot="safety"/g).length, 1, 'a phone has the slot too: it may stop and pause');
});

test('a link to a field opens its group: that panel is shown, the others are hidden', () => {
  const out = page('localhost', 'voice');
  assert.match(out.match(/<section class="set-panel"[^>]*id="set-p-voice"[^>]*>/)[0], /^(?:(?!hidden).)*$/s);
  assert.match(out.match(/<section class="set-panel"[^>]*id="set-p-reel-engine"[^>]*>/)[0], /\shidden\b/);
  assert.match(out, /data-go="voice"[^>]*aria-current="true"/);
});

test('3D and paper reels draws the switches of the two drawn kinds; Voice and sound has the sound design and the cold open', () => {
  const out = page('localhost');
  const panel = (id) => out.match(new RegExp(`<section class="set-panel"[^>]*id="set-p-${id}"[\\s\\S]*?</section>\\s*(?=<section class="set-panel"|</div>)`))?.[0] ?? '';
  const first = panel('reel-engine');
  for (const p of ['engineReels.enabled', 'engineReels.shotPromotion', 'risoReels.enabled']) assert.match(first, new RegExp(`data-path="${p.replaceAll('.', '\\.')}"`), p);
  for (const p of ['sfx\\.enabled', 'coldOpen']) assert.match(panel('voice'), new RegExp(`data-path="production\\.${p}"`), p);
  assert.match(first, />Reel engine</);
  assert.match(panel('voice'), />Sound and cuts</);
});

test('all 201 fields (138 older, 32 AI and 31 System) are drawn once each, whatever the group', () => {
  const out = page('localhost');
  const paths = [...out.matchAll(/class="set-(?:ctl|ro)[^"]*"[^>]*data-path="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(paths.length, 201);
  assert.equal(new Set(paths).size, 201);
  const words = [...out.matchAll(/class="set-ro[^"]*"[^>]*data-path="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(words, ['ai.local.baseUrl'], 'on the laptop one setting is words: the address of the AI on this PC (only the laptop file may change it)');
  const phone = page('192.168.0.9');
  assert.equal([...phone.matchAll(/class="set-ro[^"]*"[^>]*data-path="([^"]+)"/g)].length, 201, 'the phone draws the same fields as rows');
});

// ---------- the kinds of control ----------
test('a switch is a real switch button: name from its label, state in aria-checked, and the saved value', () => {
  const m = open();
  const on = String(controlView(defOf('engineReels.enabled'), true, { store: m.store }));
  const off = String(controlView(defOf('engineReels.shotPromotion'), false, { store: m.store }));
  const btn = (s) => attrs(s.match(/<button[^>]*role="switch"[^>]*>/)[0]);
  assert.equal(btn(on)['aria-checked'], 'true');
  assert.equal(btn(off)['aria-checked'], 'false');
  const id = idFor('engineReels.enabled');
  assert.equal(btn(on)['aria-labelledby'], `${id}-l`);
  assert.match(on, new RegExp(`id="${id}-l"[^>]*>${rx(T.f['engineReels.enabled'].label)}<`));
  assert.match(on, new RegExp(`aria-describedby="${id}-hint ${id}-all"`), 'the hint and the all-videos line');
  assert.match(on, new RegExp(`id="${id}-hint"[^>]*>${rx(T.f['engineReels.enabled'].hint.slice(0, 20))}`));
  assert.match(on, /data-kind="switch"/);
});

test('a number is a number input with its limits, tied to its label, and shows the saved value', () => {
  const out = String(controlView(defOf('production.voice.kokoroSpeed'), 1.1, { store: open().store }));
  const input = attrs(out.match(/<input[^>]*>/)[0]);
  assert.equal(input.type, 'number');
  assert.equal(input.min, '0.7');
  assert.equal(input.max, '1.4');
  assert.equal(input.step, 'any');
  assert.equal(input.value, '1.1');
  assert.match(out, new RegExp(`<label[^>]*for="${input.id}"[^>]*>Kokoro speed</label>`));
});

test('a select lists the older choices with the saved one selected; an odd saved value is kept as its own choice', () => {
  const out = String(controlView(defOf('production.motion'), 'dynamic', { store: open().store }));
  assert.match(out, /<select[^>]*id="set-production-motion"/);
  assert.match(out, /<option value="dynamic" selected>Dynamic<\/option>/);
  assert.match(out, /<option value="subtle">Subtle<\/option>/);
  assert.match(out, /<label[^>]*for="set-production-motion"/);
  const odd = String(controlView(defOf('production.motion'), 'wild', { store: open().store }));
  assert.match(odd, /<option value="wild" selected>wild<\/option>/);
});

test('a short pick is a group of radio buttons in a fieldset with a legend, one checked', () => {
  const out = String(controlView(defOf('production.coldOpen'), 'auto', { store: open().store }));
  assert.match(out, /<fieldset[^>]*>\s*<legend[^>]*>Show a clip from later during the hook<\/legend>/);
  const radios = [...out.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map((m) => attrs(m[0]));
  assert.deepEqual(radios.map((r) => r.value), ['auto', 'off']);
  assert.ok(radios.every((r) => r.name === 'production.coldOpen'));
  assert.deepEqual(radios.map((r) => 'checked' in r || /\schecked\b/.test(out.match(new RegExp(`<input[^>]*value="${r.value}"[^>]*>`))[0])), [true, false]);
  assert.match(out, /Auto<\/span>|>Auto</);
});

test('a list is a text area with one item per line; a picker of many is a group of checkboxes in option order', () => {
  const lines = String(controlView(defOf('memory.doList'), ['Short lines', 'Second'], { store: open().store }));
  assert.match(lines, /<textarea[^>]*>Short lines\nSecond<\/textarea>/);
  const multi = String(controlView(defOf('publishing.platforms'), ['youtube', 'instagram'], { store: open().store }));
  const boxes = [...multi.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map((m) => m[0]);
  assert.equal(boxes.length, 3);
  assert.equal(boxes.filter((b) => /\schecked\b/.test(b)).length, 2);
  assert.match(multi, /<legend[^>]*>Platforms<\/legend>/);
});

test('a colour, a time and a text field use the matching input type', () => {
  const m = open();
  assert.match(String(controlView(defOf('brand.colors.primary'), '#3b63ff', { store: m.store })), /<input[^>]*type="color"[^>]*value="#3b63ff"/);
  assert.match(String(controlView(defOf('publishing.postTimes.youtube'), '18:30', { store: m.store })), /<input[^>]*type="time"[^>]*value="18:30"/);
  const text = String(controlView(defOf('brand.name'), 'Demo <b>Channel</b>', { store: m.store }));
  assert.match(text, /type="text"/);
  assert.match(text, /value="Demo &lt;b&gt;Channel&lt;\/b&gt;"/, 'a value from the data is escaped');
  assert.doesNotMatch(text, /<b>Channel/);
  assert.match(String(controlView(defOf('community.keywordDm.captionCta'), '', { store: m.store })), /maxlength="150"/);
});

test('a field that belongs to another voice engine is drawn hidden, and shows for its own engine', () => {
  const m = open();
  const hidden = String(controlView(defOf('production.voice.openaiModel'), '', { store: m.store, hidden: true }));
  assert.match(hidden, /class="set-ctl[^"]*"[^>]*\shidden\b/);
  const out = page('localhost', 'voice');
  assert.match(out, /data-path="production\.voice\.openaiModel"[^>]*\shidden|\shidden[^>]*data-path="production\.voice\.openaiModel"/);
  assert.doesNotMatch(out.match(/<div class="set-ctl[^"]*"[^>]*data-path="production\.voice\.kokoroSpeed"[^>]*>/)[0], /\shidden\b/);
});

test('the optional fields sit in a "More options" fold with their count, closed unless one has a change', () => {
  const m = open();
  const card = CARDS.find((c) => c.section === 'voice' && c.tab === 'captions');
  const out = String(cardView(card, { store: m.store, readOnly: false }));
  assert.match(out, /<details class="set-more">\s*<summary>More options \((\d+)\)<\/summary>/);
  const n = Number(out.match(/More options \((\d+)\)/)[1]);
  assert.equal(n, card.defs.filter((d) => d.level === 'more').length);
  m.store.apply('production.captions.maxLines', 3);
  assert.match(String(cardView(card, { store: m.store, readOnly: false })), /<details class="set-more" open>/);
});

test('a card whose fields all wait on another choice says so', () => {
  const card = CARDS.find((c) => c.tab === 'auto');
  const out = String(cardView(card, { store: open().store, readOnly: false }));
  assert.match(out, /data-when-empty/);
  assert.match(out, /Post by itself/);
});

// ---------- names, errors, order of reading ----------
test('every id that a label, a description or a control group points at exists, and every input has a name', () => {
  const out = page('localhost');
  const ids = new Set([...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  assert.equal(ids.size, [...out.matchAll(/\sid="([^"]+)"/g)].length, 'no id twice');
  for (const m of out.matchAll(/\s(?:for|aria-labelledby|aria-controls)="([^"]+)"/g)) for (const id of m[1].split(' ')) assert.ok(ids.has(id), `missing id ${id}`);
  for (const m of out.matchAll(/\saria-describedby="([^"]+)"/g)) for (const id of m[1].split(' ')) assert.ok(ids.has(id), `missing id ${id}`);
  for (const m of out.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    const a = attrs(m[2]);
    if (a.type === 'radio' || a.type === 'checkbox') continue; // named by the legend of their fieldset
    assert.ok(new RegExp(`<label[^>]*for="${a.id}"`).test(out), `the ${a.id} control has a label`);
  }
  assert.equal([...out.matchAll(/<fieldset/g)].length, [...out.matchAll(/<legend/g)].length, 'every group of choices has a legend');
});

test('every one of the 138 fields has its words, and every choice of a pick has a name (so no dotted key is ever shown)', () => {
  const defs = CARDS.filter((c) => c.group !== 'ai' && c.section !== 'system').flatMap((c) => c.defs); // the 32 AI fields have their words in v5-settings-ai-view, the 31 System fields in v5-settings-system-view
  assert.equal(defs.length, 138);
  for (const d of defs) {
    assert.ok(T.f[d.path]?.label, `${d.path} has a label`);
    // The voice list is the one pick with no names: ui=2 shows each voice by its own id too (the server list replaces it on the older page).
    if (d.path === 'production.voice.kokoroVoice') continue;
    if (['select', 'seg', 'multi'].includes(d.kind)) for (const v of d.options) assert.ok(T.opt[d.path]?.[v], `${d.path} = ${v} has a name`);
  }
  const kinds = new Set(defs.map((d) => d.kind));
  assert.deepEqual([...kinds].sort(), ['color', 'lines', 'multi', 'number', 'seg', 'select', 'switch', 'text', 'textarea', 'time'], 'all ten kinds are drawn by the generic controls');
});

test('a button that is not a submit button says so, so no control sends a form', () => {
  for (const tag of page('localhost').match(/<button\b[^>]*>/g)) assert.match(tag, /type="button"/, tag);
});

test('each control has an empty, hidden error line tied to it by its id', () => {
  const out = String(controlView(defOf('production.voice.kokoroSpeed'), 1.1, { store: open().store }));
  assert.match(out, /<p class="set-err"[^>]*id="set-production-voice-kokoroSpeed-err"[^>]*\shidden/);
  assert.equal(errorText('number', {}), T.errors.number);
  assert.equal(errorText('range', { min: 0.7, max: 1.4 }), 'Enter a number from 0.7 to 1.4.');
  assert.equal(errorText('time', {}), T.errors.time);
  assert.equal(errorText('unknown-code', {}), T.errors.number);
});

// ---------- the phone ----------
test('a phone gets words and values only: no input, select, text area, switch or radio, and the one line about the laptop', () => {
  const out = page('192.168.0.9');
  assert.doesNotMatch(out, /<(input|select|textarea)\b/);
  assert.doesNotMatch(out, /role="switch"/);
  assert.equal(out.split(W.phoneLine).length - 1, 1, 'said once');
  assert.match(out, new RegExp(`class="set-note"[^>]*>${W.phoneLine}<`));
  assert.match(out, />Reel engine \(3D reels\)</);
  assert.match(out, /class="set-ro-v">On</, 'the saved switch value is shown as a word');
  assert.match(out, /class="set-ro-v">Dynamic</, 'a pick is shown by its name');
  assert.match(out, /class="set-ro-v">YouTube, Instagram</);
  noStyle(out);
});

test('on the laptop the page says nothing about saving until there is something to save, and does not say the laptop line', () => {
  const out = page('localhost');
  assert.doesNotMatch(out, /Ctrl\+S|press Save|changes? not saved/);
  assert.doesNotMatch(out, new RegExp(W.phoneLine));
});

// ---------- secrets and other values the screen does not draw ----------
test('nothing outside the drawn fields reaches the markup: no key, no private folder, no local address', () => {
  for (const host of ['localhost', '192.168.0.9']) {
    const out = page(host);
    assert.doesNotMatch(out, new RegExp(FAKE_SECRET));
    assert.doesNotMatch(out, new RegExp(FAKE_PRIVATE));
    assert.doesNotMatch(out, /type="password"/);
    assert.doesNotMatch(out, /anthropic_api_key/);
  }
});

test('a value from the data is escaped everywhere, also in the phone rows', () => {
  const out = page('192.168.0.9');
  assert.match(out, /Demo &lt;b&gt;Channel&lt;\/b&gt;/);
  assert.doesNotMatch(out, /<b>Channel/);
});

// ---------- the bar, the notes and the states ----------
test('the bar shows the count, Undo and one black Save; nothing when nothing changed; a status line when there is one', () => {
  assert.equal(String(barView({ count: 0, status: null })).trim(), '');
  const out = String(barView({ count: 2, status: null }));
  assert.match(out, /role="region"[^>]*aria-label="Unsaved changes"/);
  assert.match(out, /2 changes not saved/);
  assert.match(out, /<button type="button"[^>]*data-act="discard"[^>]*>Undo them<\/button>/);
  assert.match(out, /<button type="button"[^>]*data-act="save"[^>]*>Save<\/button>/);
  assert.match(String(barView({ count: 1, status: null })), /1 change not saved<[\s\S]*>Undo it</);
  assert.equal(out.match(/class="btn k"/g).length, 1);
  assert.match(out, /<span class="set-keys">or press Ctrl\+S<\/span>/);
  const said = String(barView({ count: 0, status: { text: 'Saved 2 changes.', tone: 'ok' } }));
  assert.match(said, /<p class="set-status"[^>]*data-tone="ok"[^>]*>Saved 2 changes\.<\/p>/);
  assert.doesNotMatch(said, /data-act="save"/);
  noStyle(out + said);
});

test('the server refusal is shown in plain words in the status line, and its words are escaped', () => {
  const out = String(barView({ count: 1, status: { text: W.refusal.laptop, tone: 'error' } }));
  assert.match(out, new RegExp(`data-tone="error"[^>]*>${W.refusal.laptop}<`));
  assert.match(String(barView({ count: 0, status: { text: '<i>x</i>', tone: 'error' } })), /&lt;i&gt;x&lt;\/i&gt;/);
});

test('problems the server reset are named in plain words, once each, never as a dotted path', () => {
  const note = String(problemsNote([{ path: 'production.coldOpen' }, { path: 'production.coldOpen' }, { path: 'brand.nope' }, {}]));
  assert.match(note, /Show a clip from later during the hook/);
  assert.match(note, /Brand/);
  assert.equal(note.split('Show a clip from later during the hook').length - 1, 1);
  assert.doesNotMatch(note, /brand\.nope|production\.coldOpen/);
  assert.equal(String(problemsNote([])), '');
  assert.equal(String(problemsNote(undefined)), '');
});

test('the loading and failed states: one sentence each, and a retry button only on failure', () => {
  assert.match(String(loadingView()), new RegExp(W.loading));
  const failed = String(failedView(W.loadFailed));
  assert.match(failed, new RegExp(W.loadFailed));
  assert.match(failed, /<button type="button"[^>]*data-act="retry"[^>]*>Try again<\/button>/);
  assert.doesNotMatch(String(loadingView()), /<button/);
});

test('the menu lists the groups with their names; the current one is marked', () => {
  const out = String(navView('voice'));
  assert.match(out, /aria-label="Settings sections"/);
  assert.match(out, /data-go="voice"[^>]*aria-current="true"[^>]*><b>Voice and sound<\/b><span>Voice, sound effects, recordings</);
  assert.equal((out.match(/aria-current/g) ?? []).length, 1);
});

test('"Older screens": one quiet line with a link to the older look, and the page does not say "go to Settings"', () => {
  const out = page('localhost');
  assert.match(out, /class="set-older"[^>]*>[\s\S]*?Older screens/);
  assert.equal((out.match(/href="\/\?ui=2&amp;to=settings"/g) ?? []).length, 1);
  assert.match(out, /<a [^>]*href="\/\?ui=2&amp;to=settings"[^>]*>Open the older screens<\/a>/);
});

// ---------- fix round ----------
test('F5: a saved value that is the name of an object function ("constructor", "toString") is shown as itself, never as a function', () => {
  const data = saved();
  data.settings.production.coldOpen = 'constructor';
  data.settings.production.motion = 'toString';
  data.settings.production.voice.provider = 'valueOf';
  data.settings.publishing.platforms = ['__proto__', 'hasOwnProperty'];
  const model = openModel({ data: { ...data, problems: [] }, hostname: 'localhost' });
  const out = String(pageView(model, { current: 'voice' }));
  assert.match(out, /<option value="valueOf" selected>valueOf<\/option>/, 'an odd saved pick is kept as its own choice, named by itself');
  assert.doesNotMatch(out, /function|\[native code\]|\[object/i);
  const phone = String(pageView(openModel({ data: { ...data, problems: [] }, hostname: '192.168.1.20' }), { current: 'voice' }));
  assert.doesNotMatch(phone, /function|\[native code\]|\[object/i);
  assert.match(phone, /set-ro-v">constructor</, 'the phone shows the word too');
  assert.match(phone, /set-ro-v">toString</);
  assert.match(phone, /set-ro-v">valueOf</);
  assert.match(phone, /set-ro-v">__proto__, hasOwnProperty</);
});

test('F7: the three switches that change every video each say so in one plain line; no other switch does', () => {
  const out = page('localhost', 'reel-engine');
  const lines = out.match(/This changes it for all your videos\./g) ?? [];
  assert.equal(lines.length, 3);
  assert.equal(W.allVideos, 'This changes it for all your videos.');
  for (const path of ['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled']) {
    const box = String(controlView(defOf(path), true, {}));
    assert.match(box, new RegExp(`id="${idFor(path)}-all"[^>]*>${rx(W.allVideos)}<`), path);
    assert.match(box, new RegExp(`aria-describedby="[^"]*${idFor(path)}-all`), `${path}: the switch is described by the line`);
  }
  assert.doesNotMatch(String(controlView(defOf('production.tighten.enabled'), false, {})), /all your videos/);
  assert.doesNotMatch(page('localhost', 'voice'), /set-production-tighten-enabled-all/);
});

test('F6b: a colour with no saved colour says "Not set", has no empty hex, and sends nothing until one is picked', () => {
  const data = saved();
  data.settings.brand.colors.primary = 'not-a-colour';
  delete data.settings.brand.colors.secondary;
  const box = String(controlView(defOf('brand.colors.primary'), 'not-a-colour', {}));
  assert.match(box, /<code class="set-hex">Not set<\/code>/);
  assert.doesNotMatch(box, /<code class="set-hex"><\/code>/);
  assert.doesNotMatch(box, /<input[^>]*type="color"[^>]*\svalue=/, 'no value is written into the picker');
  const set = String(controlView(defOf('brand.colors.primary'), '#3b63ff', {}));
  assert.match(set, /<code class="set-hex">#3b63ff<\/code>/);
  assert.equal(W.notSet, 'Not set');
});

test('B-7: a phone is told once that it only reads; nothing about saving is said there', () => {
  const phone = page('192.168.1.20');
  assert.doesNotMatch(phone, /Ctrl\+S/);
  assert.equal(phone.match(/Change this at the laptop/g).length, 1);
});

test('B-7: the note on the automatic rules names the setting it waits for and leads to it', () => {
  const out = page('localhost', 'rules');
  assert.match(out, /These rules work only when[^<]*<button type="button" class="tlink" data-find="publishing\.mode">Open that setting<\/button>/);
  const waits = CARDS.filter((c) => c.defs.length > 0 && c.defs.every((d) => d.showIf));
  assert.ok(waits.length >= 1, 'at least one card waits on the mode');
});

test('the bar: the status sits inside the save bar under the buttons (one small bar), and alone it is one quiet line', () => {
  const both = String(barView({ count: 2, status: { text: 'Settings were not saved. It failed.', tone: 'error' } }));
  const bar = both.match(/<div class="set-savebar"[\s\S]*<\/div>$/)?.[0] ?? '';
  assert.match(bar, /<p class="set-status" id="set-status" tabindex="-1" data-tone="error">Settings were not saved\. It failed\.<\/p><\/div>$/, 'the status is the last thing inside the bar');
  assert.ok(bar.indexOf('data-act="save"') < bar.indexOf('id="set-status"'), 'under the buttons');
  assert.doesNotMatch(both.replace(bar, ''), /set-status/, 'not above the bar');
  const alone = String(barView({ count: 0, status: { text: 'Saved 2 changes.', tone: 'ok' } }));
  assert.match(alone, /^<p class="set-status" id="set-status" tabindex="-1" data-tone="ok">Saved 2 changes\.<\/p>$/);
  assert.equal(String(barView({ count: 0, status: null })), '');
});

test('F8: a read-only page has no save control at all, even with changes waiting; only the status line shows', () => {
  const out = String(barView({ count: 3, status: { text: W.refusal.laptop, tone: 'error' }, readOnly: true }));
  assert.doesNotMatch(out, /<button|data-act|set-savebar/);
  assert.match(out, /set-status[^>]*>Change this at the laptop\.</);
  assert.equal(String(barView({ count: 3, status: null, readOnly: true })), '');
});

test('F8: a page that turned read-only after a typed change still shows the typed values, as words', () => {
  const model = open('localhost');
  model.store.apply('production.coldOpen', 'off', null);
  model.store.apply('brand.name', 'Typed name', null);
  const out = String(pageView({ ...model, readOnly: true }, { current: 'brand' }));
  assert.doesNotMatch(out, /<input|<select|<textarea|role="switch"|set-ctl/);
  assert.match(out, /Typed name/);
  const first = String(pageView({ ...model, readOnly: true }, { current: 'reel-engine' }));
  assert.match(first, /set-ro-v">Off</, 'the cold open the user chose is the value shown');
  assert.equal(first.match(/Change this at the laptop/g).length, 1);
});

test('the failed state without a Try again button, for a refusal that retrying cannot fix', () => {
  assert.match(String(failedView('x')), /data-act="retry"/);
  const out = String(failedView(W.phoneLine, { retry: false }));
  assert.doesNotMatch(out, /button|retry/);
  assert.match(out, /role="alert"[^>]*><span>Change this at the laptop</);
});
