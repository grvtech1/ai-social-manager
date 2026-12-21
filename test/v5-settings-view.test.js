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
    ai: { local: { baseUrl: `http://${FAKE_SECRET}` } },
    backup: { copyToDir: FAKE_PRIVATE },
    secrets: { anthropic_api_key: FAKE_SECRET },
  },
  memory: { doList: ['Short lines'], avoidList: [], vocabulary: [], notes: 'Keep it plain' },
});
const open = (hostname = 'localhost', extra = {}) => openModel({ data: { ...saved(), problems: [], ...extra }, hostname });
const page = (hostname, current) => String(pageView(open(hostname), { current }));
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i);
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));

test('the page has one h1, the four groups in order in the menu, and the first group is the one shown', () => {
  const out = page('localhost');
  assert.equal(out.match(/<h1\b/g).length, 1);
  assert.match(out, new RegExp(`<h1[^>]*>${W.title}</h1>`));
  const nav = [...out.matchAll(/<button[^>]*data-go="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(nav, ['reel-engine', 'brand', 'voice', 'rules']);
  const panels = [...out.matchAll(/<section class="set-panel"([^>]*)>/g)].map((m) => attrs(m[1]));
  assert.deepEqual(panels.map((p) => p.id), ['set-p-reel-engine', 'set-p-brand', 'set-p-voice', 'set-p-rules']);
  assert.deepEqual(panels.map((p) => 'hidden' in p || /\shidden\b/.test(out.match(new RegExp(`<section class="set-panel"[^>]*id="${p.id}"[^>]*>`))[0])), [false, true, true, true]);
  assert.match(out, /data-go="reel-engine"[^>]*aria-current="true"/);
  assert.doesNotMatch(out.match(/data-go="brand"[^>]*>/)[0], /aria-current/);
  noStyle(out);
});

test('a link to a field opens its group: that panel is shown, the others are hidden', () => {
  const out = page('localhost', 'voice');
  assert.match(out.match(/<section class="set-panel"[^>]*id="set-p-voice"[^>]*>/)[0], /^(?:(?!hidden).)*$/s);
  assert.match(out.match(/<section class="set-panel"[^>]*id="set-p-reel-engine"[^>]*>/)[0], /\shidden\b/);
  assert.match(out, /data-go="voice"[^>]*aria-current="true"/);
});

test('the Reel engine and sound group draws the two reel switches, Sound design and the cold open, and the Voice group has no cold open', () => {
  const out = page('localhost');
  const panel = (id) => out.match(new RegExp(`<section class="set-panel"[^>]*id="set-p-${id}"[\\s\\S]*?</section>\\s*(?=<section class="set-panel"|</div>)`))?.[0] ?? '';
  const first = panel('reel-engine');
  for (const p of ['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled', 'production.coldOpen']) assert.match(first, new RegExp(`data-path="${p.replaceAll('.', '\\.')}"`), p);
  assert.doesNotMatch(panel('voice'), /data-path="production\.coldOpen"/);
  assert.match(first, />Reel engine</);
  assert.match(first, />Sound and cuts</);
});

test('all 141 fields are drawn once each, whatever the group', () => {
  const out = page('localhost');
  const paths = [...out.matchAll(/class="set-ctl[^"]*"[^>]*data-path="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(paths.length, 141);
  assert.equal(new Set(paths).size, 141);
  const phone = page('192.168.0.9');
  assert.equal([...phone.matchAll(/class="set-ro[^"]*"[^>]*data-path="([^"]+)"/g)].length, 141, 'the phone draws the same fields as rows');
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
  assert.match(on, new RegExp(`aria-describedby="${id}-hint"`));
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

test('every one of the 141 fields has its words, and every choice of a pick has a name (so no dotted key is ever shown)', () => {
  const defs = CARDS.flatMap((c) => c.defs);
  assert.equal(defs.length, 141);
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

test('on the laptop the page offers the save shortcut and does not say the laptop line', () => {
  const out = page('localhost');
  assert.match(out, new RegExp(W.saveHint.replace('+', '\\+')));
  assert.doesNotMatch(out, new RegExp(W.phoneLine));
});

// ---------- secrets and other values the screen does not draw ----------
test('nothing outside the 141 fields reaches the markup: no key, no private folder, no local address', () => {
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
test('the bar shows the count, Discard and Save with the count; nothing when nothing changed; a status line when there is one', () => {
  assert.equal(String(barView({ count: 0, status: null })).trim(), '');
  const out = String(barView({ count: 2, status: null }));
  assert.match(out, /role="region"[^>]*aria-label="Unsaved changes"/);
  assert.match(out, /2 unsaved changes/);
  assert.match(out, /<button type="button"[^>]*data-act="discard"[^>]*>Discard<\/button>/);
  assert.match(out, /<button type="button"[^>]*data-act="save"[^>]*>Save 2 changes<\/button>/);
  assert.match(String(barView({ count: 1, status: null })), /Save 1 change</);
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
  const out = String(navView(GROUPS, 'voice'));
  assert.match(out, /aria-label="Settings sections"/);
  assert.match(out, /data-go="voice"[^>]*aria-current="true"[^>]*>Voice and video</);
  assert.equal((out.match(/aria-current/g) ?? []).length, 1);
});

test('"Older screens": one quiet line with a link to the older look, and the page does not say "go to Settings"', () => {
  const out = page('localhost');
  assert.match(out, /class="set-older"[^>]*>[\s\S]*?Older screens/);
  assert.equal((out.match(/href="\/\?ui=2"/g) ?? []).length, 1);
  assert.match(out, /<a [^>]*href="\/\?ui=2"[^>]*>Open the older screens<\/a>/);
});
