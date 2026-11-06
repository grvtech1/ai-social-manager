// R4-V2 P3-B1: the v2 primitives (public/v2/ui/*.js). Dependency-free: node built-ins only.
// The primitives import html/raw/esc through core/dom.js, which pulls in the v1 lib.js; lib.js reads `document` once when
// it loads, so a tiny stub stands in for it here (the same trick as test/alert-region.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const UI = (name) => import(`../public/v2/ui/${name}.js`);
const [btn, tagM, countM, fieldM, optM, segM, swM, progM, posterM, headM, bandM, nextM, filmM, trkM, rowM, boxM, stateM, saveM] = await Promise.all([
  'button', 'tag', 'count', 'field', 'option-card', 'segmented', 'switch', 'progress', 'poster', 'page-header', 'problems-band', 'next-action',
  'film-strip', 'stage-tracker', 'list-row', 'status-box', 'state', 'save-bar',
].map(UI));

const S = (x) => String(x);
const EVIL = '<img src=x onerror=alert(1)>"\'&';
const assertEscaped = (out, label) => {
  assert.ok(!out.includes('<img'), `${label}: raw <img> must not appear`);
  assert.ok(out.includes('&lt;img'), `${label}: the text is shown escaped`);
};

// ---------- button ----------
test('button: label, aria-label and data-action are escaped', () => {
  assertEscaped(S(btn.button({ label: EVIL, action: EVIL })), 'label+action');
  assertEscaped(S(btn.button({ variant: 'icon', icon: 'x', ariaLabel: EVIL })), 'ariaLabel');
});

test('button: disabled is aria-disabled + a visible reason linked by aria-describedby, never the disabled attribute', () => {
  const out = S(btn.button({ label: 'Approve', action: 'approve', disabledReason: 'Tick the checks first' }));
  assert.match(out, /aria-disabled="true"/);
  assert.doesNotMatch(out, /\sdisabled[\s>=]/);
  const id = out.match(/aria-describedby="([^"]+)"/)?.[1];
  assert.ok(id, 'describedby id present');
  assert.match(out, new RegExp(`id="${id}"[^>]*>Tick the checks first<`), 'the reason is visible text with that id');
  assertEscaped(S(btn.button({ label: 'A', disabledReason: EVIL })), 'disabledReason');
});

test('button: variants, sizes, busy, keyshortcuts and links', () => {
  assert.match(S(btn.button({ label: 'Go', variant: 'primary' })), /class="btn btn-primary"/);
  assert.match(S(btn.button({ label: 'Go', variant: 'neo', size: 'lg' })), /class="btn btn-neo btn-lg"/);
  assert.match(S(btn.button({ label: 'Go', variant: 'nonsense', size: 'huge' })), /class="btn"/, 'unknown variant and size fall back to plain');
  const busy = S(btn.button({ label: 'Save', busyLabel: 'Saving…', busy: true }));
  assert.match(busy, /aria-busy="true"/);
  assert.match(busy, />Saving…</);
  assert.doesNotMatch(busy, />Save</);
  assert.match(S(btn.button({ label: 'Search', keyshortcuts: 'Control+K' })), /aria-keyshortcuts="Control\+K"/);
  const link = S(btn.button({ label: 'Open', href: '#/videos/a1' }));
  assert.match(link, /^<a /);
  assert.match(link, /href="#\/videos\/a1"/);
  assert.match(S(btn.button({ label: 'Open' })), /type="button"/);
});

test('button: an icon-only button needs an aria-label; an unsafe href is refused', () => {
  assert.throws(() => btn.button({ variant: 'icon', icon: 'x' }), /ariaLabel/);
  assert.throws(() => btn.button({ label: 'Evil', href: 'javascript:alert(1)' }), /href/);
  assert.throws(() => btn.button({ label: 'Evil', href: '//evil.example/x' }), /href/);
});

test('button: the disabled guard stops a click on an aria-disabled button and says the reason politely', () => {
  const heard = [];
  const listeners = [];
  const root = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  btn.bindDisabledGuard(root, (kind, text) => heard.push([kind, text]));
  assert.equal(listeners[0].type, 'click');
  assert.equal(listeners[0].capture, true, 'capture phase, so no other handler runs first');
  const calls = [];
  const why = { textContent: 'Tick the checks first' };
  const el = { getAttribute: (k) => ({ 'aria-disabled': 'true', 'aria-describedby': 'why1' })[k] ?? null, ownerDocument: { getElementById: (id) => (id === 'why1' ? why : null) } };
  const ev = { target: { closest: () => el }, preventDefault: () => calls.push('prevent'), stopImmediatePropagation: () => calls.push('stop') };
  listeners[0].fn(ev);
  assert.deepEqual(calls, ['prevent', 'stop']);
  assert.deepEqual(heard, [['polite', 'Tick the checks first']]);
  heard.length = 0;
  listeners[0].fn({ target: { closest: () => null }, preventDefault: () => assert.fail('must not touch other clicks'), stopImmediatePropagation: () => assert.fail('no') });
  assert.deepEqual(heard, []);
});

// ---------- tag ----------
const STAGES12 = ['idea', 'writing', 'record', 'editing', 'review', 'ready', 'scheduled', 'publishing', 'live', 'learned', 'fix', 'wait'];

test('tag: all 12 stages show an icon AND a word (colour is never the only signal)', () => {
  assert.deepEqual([...tagM.STAGES], STAGES12);
  const words = new Set();
  for (const stage of STAGES12) {
    const out = S(tagM.tag({ stage }));
    assert.match(out, /^<span class="tag t-[a-z]+"/, stage);
    assert.match(out, /<svg class="i"[^>]*aria-hidden="true"[^>]*><use href="#i-[a-z-]+"\/><\/svg>/, `${stage}: icon`);
    const word = out.replace(/<svg[\s\S]*?<\/svg>/, '').replace(/<[^>]+>/g, '').trim();
    assert.ok(word.length >= 3, `${stage}: word "${word}"`);
    words.add(word);
  }
  assert.equal(words.size, 12, 'twelve different words');
  assert.throws(() => tagM.tag({ stage: 'nope' }), /stage/);
});

// ---------- count ----------
test('count: hidden at 0, unknown and negative; a number with words for a screen reader otherwise', () => {
  for (const n of [0, undefined, null, NaN, -3, '', 'abc']) assert.equal(S(countM.count({ n, label: 'x' })), '', String(n));
  const out = S(countM.count({ n: 3, tone: 'you', label: '3 videos need you' }));
  assert.match(out, /class="count c-you"/);
  assert.match(out, /aria-label="3 videos need you"/);
  assert.match(out, />3</);
  assert.match(S(countM.count({ n: 2, tone: 'bad', label: 'l' })), /class="count c-bad"/);
  assert.match(S(countM.count({ n: 2, tone: 'neutral', label: 'l' })), /class="count"/);
  assert.match(S(countM.count({ n: 150, label: 'many' })), />99\+</);
  assertEscaped(S(countM.count({ n: 1, label: EVIL })), 'label');
});

// ---------- field ----------
test('field: label always visible, hint and error linked by aria-describedby, text escaped', () => {
  const out = S(fieldM.field({ id: 'cap', label: 'Caption', type: 'text', value: EVIL, hint: 'Short and clear', placeholder: EVIL }));
  assert.match(out, /<label[^>]*for="cap"[^>]*>Caption/);
  assert.match(out, /aria-describedby="cap-hint"/);
  assert.match(out, /id="cap-hint"[^>]*>Short and clear</);
  assertEscaped(out, 'value+placeholder');
  const bad = S(fieldM.field({ id: 'cap', label: 'Caption', error: EVIL, hint: 'h', required: true }));
  assert.match(bad, /aria-invalid="true"/);
  assert.match(bad, /aria-describedby="cap-hint cap-err"/);
  assert.match(bad, /id="cap-err"/);
  assert.match(bad, /required/);
  assertEscaped(bad, 'error');
  assert.doesNotMatch(S(fieldM.field({ id: 'a', label: 'A' })), /aria-invalid/);
});

test('field: textarea, max + counter, lang, and only safe extra attributes', () => {
  const ta = S(fieldM.field({ id: 'c', label: 'C', type: 'textarea', value: '<b>x</b>', max: 100, counter: true, lang: 'hi-Latn' }));
  assert.match(ta, /<textarea/);
  assert.match(ta, /maxlength="100"/);
  assert.match(ta, /lang="hi-Latn"/);
  assert.match(ta, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(ta, /id="c-count"[^>]*>8 \/ 100</);
  assert.match(S(fieldM.field({ id: 'c', label: 'C', attrs: { 'data-dirty': '', name: 'cap' } })), /data-dirty/);
  for (const attrs of [{ onclick: 'x()' }, { style: 'color:red' }, { 'on-x': '1' }, { 'bad name': '1' }]) {
    assert.throws(() => fieldM.field({ id: 'c', label: 'C', attrs }), /attribute/);
  }
  assert.throws(() => fieldM.field({ id: 'bad id', label: 'C' }), /id/);
});

test('field: the counter says something to a screen reader only at the limit', () => {
  assert.equal(fieldM.counterText(8, 100), '8 / 100');
  assert.equal(fieldM.counterAnnouncement(50, 100), null);
  assert.equal(fieldM.counterAnnouncement(89, 100), null);
  assert.match(fieldM.counterAnnouncement(90, 100), /10 characters left/);
  assert.match(fieldM.counterAnnouncement(100, 100), /limit/i);
  assert.equal(fieldM.counterAnnouncement(5, 0), null);
});

// ---------- option card, segmented, switch, progress ----------
test('optionCard: a native input inside a label; radio or checkbox only; escaped', () => {
  const out = S(optM.optionCard({ type: 'radio', name: 'where', value: 'now', title: EVIL, sub: EVIL, checked: true, describedBy: 'why' }));
  assert.match(out, /^<label class="opt"/);
  assert.match(out, /<input type="radio" name="where" value="now" checked/);
  assert.match(out, /aria-describedby="why"/);
  assertEscaped(out, 'title+sub');
  assert.match(S(optM.optionCard({ type: 'checkbox', name: 'p', value: 'yt', title: 'YouTube', disabled: true })), /type="checkbox"[^>]* disabled/);
  assert.throws(() => optM.optionCard({ type: 'text', name: 'n', value: 'v', title: 't' }), /type/);
});

test('segmented: a native radio group with a legend, one option checked, 44 px work is CSS', () => {
  const out = S(segM.segmented({ name: 'view', label: 'View as', options: [{ value: 'list', label: 'List' }, { value: 'grid', label: EVIL }, { value: 'x', label: 'X', disabled: true }], value: 'grid' }));
  assert.match(out, /<fieldset class="seg"/);
  assert.match(out, /<legend class="u-sr-only">View as<\/legend>/);
  assert.equal((out.match(/type="radio"/g) ?? []).length, 3);
  assert.equal((out.match(/ checked/g) ?? []).length, 1);
  assert.match(out, /value="grid" checked/);
  assert.match(out, /value="x"[^>]* disabled/);
  assertEscaped(out, 'label');
});

test('switchControl: role=switch, aria-checked and a visible On/Off word', () => {
  const on = S(swM.switchControl({ id: 'one-day', labelledBy: 'lbl-one-day', on: true }));
  assert.match(on, /role="switch"/);
  assert.match(on, /aria-checked="true"/);
  assert.match(on, /aria-labelledby="lbl-one-day"/);
  assert.match(on, />On</);
  const off = S(swM.switchControl({ id: 'one-day', labelledBy: 'l', on: false }));
  assert.match(off, /aria-checked="false"/);
  assert.match(off, />Off</);
});

test('switch: toggling flips aria-checked and the word and tells the caller', () => {
  const attrs = { 'aria-checked': 'false' };
  const word = { textContent: 'Off' };
  const el = { getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; }, querySelector: () => word };
  assert.equal(swM.toggleSwitch(el), true);
  assert.equal(attrs['aria-checked'], 'true');
  assert.equal(word.textContent, 'On');
  assert.equal(swM.toggleSwitch(el), false);
  assert.equal(word.textContent, 'Off');
});

test('progressBar: native <progress>, value clamped, paused says so in words', () => {
  const out = S(progM.progressBar({ value: 3, max: 4, label: 'Setup' }));
  assert.match(out, /<progress[^>]* value="3" max="4"/);
  assert.match(out, /Setup/);
  assert.match(S(progM.progressBar({ value: 9, max: 4, label: 'S' })), /value="4"/);
  assert.match(S(progM.progressBar({ value: -1, max: 4, label: 'S' })), /value="0"/);
  const paused = S(progM.progressBar({ value: 1, max: 4, label: 'Render', paused: true }));
  assert.match(paused, /Paused/);
  assert.match(paused, /data-state="paused"/);
  assertEscaped(S(progM.progressBar({ value: 1, max: 2, label: EVIL })), 'label');
});

// ---------- poster ----------
test('poster: only the blue, pink and neo card styles exist; anything else is blue', () => {
  assert.deepEqual([...posterM.POSTER_STYLES], ['blue', 'pink', 'neo']);
  for (const style of posterM.POSTER_STYLES) assert.match(S(posterM.poster({ video: { short: 'Hi', style }, size: 'md' })), new RegExp(`class="poster ps-${style}`));
  for (const style of ['night', 'x" onmouseover="alert(1)', undefined, null]) {
    const out = S(posterM.poster({ video: { short: 'Hi', style }, size: 'md' }));
    assert.match(out, /class="poster ps-blue/, String(style));
    assert.doesNotMatch(out, /onmouseover/);
  }
});

test('poster: decorative (aria-hidden), four stills for md/lg, one for sm, text escaped, caption emphasis safe', () => {
  const lg = S(posterM.poster({ video: { short: EVIL, hook: `*${EVIL}* tail` }, size: 'lg' }));
  assert.match(lg, /aria-hidden="true"/);
  assert.match(lg, /data-frame="0"/);
  assert.equal((lg.match(/class="fr fr[0-3]"/g) ?? []).length, 4);
  assertEscaped(lg, 'short+hook');
  assert.match(lg, /<mark>/);
  const sm = S(posterM.poster({ video: { short: 'Hi' }, size: 'sm' }));
  assert.equal((sm.match(/class="fr fr/g) ?? []).length, 1);
  assert.match(sm, /class="poster poster-sm ps-blue"/);
  assert.doesNotMatch(sm, /data-frame/);
  assert.match(S(posterM.poster({ video: { short: 'Hi' }, size: 'md', live: true })), /data-live="true"/);
  assert.doesNotMatch(S(posterM.poster({ video: { short: 'Hi' }, size: 'md' })), /data-live/);
});

test('poster: the pointer scrub maps x to one of four stills and puts frame 0 back on leave', () => {
  assert.equal(posterM.frameAt(0, 0, 400), 0);
  assert.equal(posterM.frameAt(99, 0, 400), 0);
  assert.equal(posterM.frameAt(100, 0, 400), 1);
  assert.equal(posterM.frameAt(399, 0, 400), 3);
  assert.equal(posterM.frameAt(900, 0, 400), 3, 'clamped');
  assert.equal(posterM.frameAt(-5, 0, 400), 0, 'clamped');
  assert.equal(posterM.frameAt(10, 0, 0), 0, 'zero width');
});

// ---------- page header ----------
test('pageHeader: strip, h1 (focusable by script, not by Tab), accent word, summary; text escaped, summary markup only when raw', async () => {
  const out = S(headM.pageHeader({ strip: 'Today · Thu', title: 'Your videos', accentWord: 'videos', summaryHtml: 'plain <b>text</b>' }));
  assert.match(out, /<h1 class="title" tabindex="-1">Your <em>videos<\/em><\/h1>/);
  assert.match(out, /Today · Thu/);
  assert.match(out, /plain &lt;b&gt;text&lt;\/b&gt;/, 'a plain string is text');
  const { raw } = await import('../public/v2/core/dom.js');
  assert.match(S(headM.pageHeader({ title: 'T', summaryHtml: raw('<strong>2</strong> problems') })), /<strong>2<\/strong> problems/);
  assertEscaped(S(headM.pageHeader({ title: EVIL, strip: EVIL, accentWord: 'zzz' })), 'title+strip');
  assert.doesNotMatch(S(headM.pageHeader({ title: 'Videos' })), /<em>/);
});

// ---------- problems band ----------
const row = (i, extra = {}) => ({ severity: 'danger', icon: 'alert', short: `Problem ${i}`, detail: `Detail ${i}`, button: { label: `Fix ${i}`, action: `fix${i}` }, ...extra });

test('problemsBand: hidden at 0 rows; closed on every load; one compact row per problem with its one action', () => {
  assert.equal(S(bandM.problemsBand({ rows: [] })), '');
  assert.equal(S(bandM.problemsBand({ rows: undefined })), '');
  const out = S(bandM.problemsBand({ rows: [row(1), row(2)], jobsLine: '3 jobs failed in the last 24 h' }));
  assert.match(out, /class="pband"/);
  assert.match(out, /data-open="false"/);
  assert.match(out, /aria-expanded="false"/);
  assert.match(out, /2 problems/);
  assert.equal((out.match(/class="pitem/g) ?? []).length, 2);
  assert.match(out, /data-action="fix1"/);
  assert.match(out, /Fix 2/);
  assert.match(out, /3 jobs failed in the last 24 h/);
  assert.doesNotMatch(out, /pband-all/, 'no Show all button for 3 rows or fewer');
  assert.match(S(bandM.problemsBand({ rows: [row(1)] })), /1 problem</);
});

test('problemsBand: from the 4th row the phone shows 3 and a "Show all N" button; nothing is dropped from the markup', () => {
  const rows = [1, 2, 3, 4, 5].map((i) => row(i));
  const out = S(bandM.problemsBand({ rows }));
  assert.equal((out.match(/class="pitem/g) ?? []).length, 5, 'every problem is in the page');
  assert.equal((out.match(/pitem pmore/g) ?? []).length, 2);
  assert.match(out, /class="pband pband-more"/);
  assert.match(out, /Show all 5/);
  assert.match(out, /data-all="false"/);
});

test('problemsBand: severity is danger or warning only; all text is escaped', () => {
  const out = S(bandM.problemsBand({ rows: [row(1, { severity: 'warning', short: EVIL, detail: EVIL, button: { label: EVIL, action: EVIL } }), row(2, { severity: 'x" onclick="y' })], jobsLine: EVIL }));
  assert.match(out, /sev-warning/);
  assert.doesNotMatch(out, /onclick/);
  assertEscaped(out, 'row text');
});

test('problemsBand: the toggle opens and closes the details and keeps the aria state in step', () => {
  const state = { 'data-open': 'false' };
  const band = { getAttribute: (k) => state[k] ?? null, setAttribute: (k, v) => { state[k] = v; } };
  const toggle = { getAttribute: (k) => state[`t-${k}`] ?? null, setAttribute: (k, v) => { state[`t-${k}`] = v; }, closest: () => band, dataset: { action: 'pband-details' }, querySelector: () => null, firstChild: { textContent: 'Details' } };
  assert.equal(bandM.togglePbandDetails(toggle, band), true);
  assert.equal(state['data-open'], 'true');
  assert.equal(state['t-aria-expanded'], 'true');
  assert.equal(toggle.firstChild.textContent, 'Hide details');
  assert.equal(bandM.togglePbandDetails(toggle, band), false);
  assert.equal(state['data-open'], 'false');
  assert.equal(toggle.firstChild.textContent, 'Details');
});

// ---------- next action ----------
test('nextActionCard: marker, title with the accent word, context, facts, one primary button, escaped', () => {
  const out = S(nextM.nextActionCard({
    marker: 'Your turn', title: 'Publish the ready video.', accentWord: 'ready', contextHtml: EVIL,
    facts: [{ icon: 'check', text: '0 failed', tone: 'good' }, { icon: 'alert', text: EVIL, tone: 'warn' }],
    primary: { label: 'Publish or schedule…', action: 'publish' }, secondary: { label: 'Open the video', href: '#/videos/a1', variant: 'quiet' },
  }));
  assert.match(out, /<section class="next"/);
  assert.match(out, /class="marker mono"/);
  assert.match(out, /Publish the <em>ready<\/em> video\./);
  assert.match(out, /class="fact fact-good"/);
  assert.match(out, /class="fact fact-warn"/);
  assert.match(out, /btn btn-neo btn-lg/);
  assert.match(out, /Open the video/);
  assert.match(out, /class="jobline"/);
  assert.doesNotMatch(out, /role="status"/, 'the jobline is not a third live region');
  assertEscaped(out, 'context+facts');
});

test('nextActionCard: the poster slot is optional; publishedMoment stamps "Live now" and names the platforms', () => {
  const withPoster = S(nextM.nextActionCard({ marker: 'm', title: 't', primary: { label: 'p', action: 'a' }, poster: '<b>poster</b>' }));
  assert.doesNotMatch(withPoster, /<b>poster<\/b>/, 'a plain string is text, not markup');
  const moment = S(nextM.publishedMoment({ video: { title: EVIL, short: 'Hi' }, platforms: ['YouTube', 'Instagram'], next: { id: 'b2', short: 'Next one' } }));
  assert.match(moment, /class="marker mono live stamp"/);
  assert.match(moment, /It is <em>live<\/em>\./);
  assert.match(moment, /YouTube/);
  assert.match(moment, /href="#\/videos\/b2"/);
  assert.match(moment, /Next one/);
  assertEscaped(moment, 'title');
  assert.match(S(nextM.publishedMoment({ video: { title: 'T', short: 'T' }, platforms: [], next: null })), /data-action="ackpub"/);
});

// ---------- film strip ----------
test('filmStrip: 8 frames 01-08 linking to the stage list; numbers are text; YOU chip only on Record/Review/Ready above 0', () => {
  const counts = { idea: 4, writing: 0, record: 2, editing: 1, review: 3, ready: 0, scheduled: 1, live: 12 };
  const out = S(filmM.filmStrip({ counts, needsYou: 5, flash: { review: true } }));
  assert.equal((out.match(/class="frame/g) ?? []).length, 8);
  for (const key of Object.keys(counts)) assert.match(out, new RegExp(`href="#/videos\\?stage=${key}"`));
  assert.match(out, />01</);
  assert.match(out, />08</);
  assert.equal((out.match(/class="chip"/g) ?? []).length, 2, 'record and review');
  assert.match(out, /frame st-writing zero/);
  assert.match(out, /frame st-review you flash/);
  assert.match(out, /aria-label="Review: 3, needs you"/);
  assert.match(out, /aria-label="Idea: 4"/);
  assert.match(out, /data-pn="live"[^>]*>12</);
  assert.match(out, /23 videos/, '4+0+2+1+3+0+1+12');
  assert.match(out, /5 need you/);
});

test('filmStrip: bad counts become 0; countTo ends on the final number even when frames never run', () => {
  assert.match(S(filmM.filmStrip({ counts: { idea: -2, writing: 'x' }, needsYou: 0 })), /aria-label="Idea: 0"/);
  const el = { textContent: '' };
  filmM.countTo(el, 2, 9, { reduced: true });
  assert.equal(el.textContent, '9');
  const timers = [];
  const frames = [];
  const el2 = { textContent: '' };
  filmM.countTo(el2, 2, 9, { reduced: false, now: () => 0, raf: (fn) => frames.push(fn), setTimeoutFn: (fn, ms) => timers.push({ fn, ms }) });
  assert.equal(el2.textContent, '2', 'starts at the old number');
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 300, 'the guard timer is not earlier than the count-up');
  timers[0].fn();
  assert.equal(el2.textContent, '9', 'the final value lands');
  const el3 = { textContent: '5' };
  filmM.countTo(el3, 5, 5, { reduced: false });
  assert.equal(el3.textContent, '5');
});

// ---------- stage tracker ----------
test('stageTracker: "Stage 5 of 8 · Review" in text, frames marked done / now / later', () => {
  const out = S(trkM.stageTracker({ stage: 'review' }));
  assert.match(out, /Stage 5 of 8 · Review/);
  assert.equal((out.match(/<li class="trk-done"/g) ?? []).length, 4);
  assert.equal((out.match(/<li class="trk-now"/g) ?? []).length, 1);
  assert.equal((out.match(/<li class="trk-later"/g) ?? []).length, 3);
  assert.match(S(trkM.stageTracker({ stage: 'publishing' })), /Stage 7 of 8 · Scheduled/);
  assert.match(S(trkM.stageTracker({ stage: 'learned' })), /Stage 8 of 8 · Live/);
  assert.equal(S(trkM.stageTracker({ stage: 'fix' })), '');
});

// ---------- list rows ----------
test('listRow: thumb, 2-line title with lang, meta, at most one button; escaped', () => {
  const out = S(rowM.listRow({ thumbHtml: '<b>t</b>', title: EVIL, lang: 'hi-Latn', metaHtml: EVIL, button: { label: 'Review', href: '#/videos/a1', size: 'sm' } }));
  assert.match(out, /class="row-t" lang="hi-Latn"/);
  assert.match(out, /Review/);
  assert.equal((out.match(/class="btn/g) ?? []).length, 1);
  assert.doesNotMatch(out, /<b>t<\/b>/);
  assertEscaped(out, 'title+meta');
  assert.doesNotMatch(S(rowM.listRow({ title: 'x', lang: 'x" onclick="y' })), /onclick/);
});

test('videoRow: a link to the video; selected = aria-current="true"; stage tag inside; poster is decorative', () => {
  const v = { id: 'a1', title: EVIL, short: 'S', style: 'pink', stage: 'review', lang: 'hi-Latn' };
  const off = S(rowM.videoRow({ video: v, selected: false }));
  assert.match(off, /^<a class="vrow" href="#\/videos\/a1"/);
  assert.doesNotMatch(off, /aria-current/);
  assert.match(S(rowM.videoRow({ video: v, selected: true })), /aria-current="true"/);
  assert.match(off, /class="tag t-review"/);
  assert.match(off, /class="poster poster-sm ps-pink"/);
  assert.match(off, /lang="hi-Latn"/);
  assertEscaped(off, 'title');
  assert.match(S(rowM.videoRow({ video: { ...v, id: 'a/b c?' } })), /href="#\/videos\/a%2Fb%20c%3F"/);
});

// ---------- status box ----------
test('statusBox: one tag, one sentence, one button; the tone follows the stage or the fix / wait overlay', () => {
  const out = S(boxM.statusBox({ stage: 'ready', line: EVIL, sub: 'sub', primary: { label: 'Publish', action: 'publish' } }));
  assert.match(out, /<div class="statusbox" data-tone="accent"/);
  assert.match(out, /class="tag t-ready"/);
  assert.match(out, /class="status-line"/);
  assert.equal((out.match(/class="btn/g) ?? []).length, 1);
  assertEscaped(out, 'line');
  assert.match(S(boxM.statusBox({ stage: 'review', overlay: 'fix', line: 'l', sub: 's' })), /data-tone="fix"[\s\S]*t-fix/);
  assert.match(S(boxM.statusBox({ stage: 'review', overlay: 'wait', line: 'l', sub: 's' })), /data-tone="wait"/);
  assert.match(S(boxM.statusBox({ stage: 'writing', line: 'l', sub: 's' })), /data-tone="app"/);
  assert.match(S(boxM.statusBox({ stage: 'live', line: 'l', sub: 's' })), /data-tone="done"/);
  assert.doesNotMatch(S(boxM.statusBox({ stage: 'writing', line: 'l', sub: 's' })), /class="btn/);
});

// ---------- states ----------
test('state: loading is aria-busy with a hidden skeleton and a word for screen readers; shapes are fixed', () => {
  for (const shape of ['list', 'card', 'page']) {
    const out = S(stateM.loading({ shape }));
    assert.match(out, /aria-busy="true"/, shape);
    assert.match(out, new RegExp(`data-shape="${shape}"`));
    assert.match(out, /Loading/);
  }
  assert.match(S(stateM.loading({ shape: 'x" onclick="y' })), /data-shape="page"/);
});

test('state: empty says what and what next; error says what failed and offers one retry; offline shows since', () => {
  const empty = S(stateM.empty({ title: EVIL, body: EVIL, action: { label: 'Start a video', action: 'newvideo' } }));
  assert.match(empty, /class="pp-empty"/);
  assert.match(empty, /data-action="newvideo"/);
  assertEscaped(empty, 'empty');
  assert.doesNotMatch(S(stateM.empty({ title: 't', body: 'b' })), /class="btn/);
  const err = S(stateM.error({ what: EVIL, retryAction: 'retryload' }));
  assert.match(err, /class="errbox"/);
  assert.match(err, /data-action="retryload"/);
  assert.match(err, /Try again/);
  assert.doesNotMatch(err, /role="alert"/, 'errors reach the one assertive region through announce');
  assertEscaped(err, 'error');
  const off = S(stateM.offlineBanner({ since: '6:02 PM' }));
  assert.match(off, /class="offline" role="note"/);
  assert.match(off, /You are offline/);
  assert.match(off, /6:02 PM/);
});

test('state: announceError writes the assertive region', () => {
  const heard = [];
  stateM.announceError('The list did not load.', (kind, text) => heard.push([kind, text]));
  assert.deepEqual(heard, [['assertive', 'The list did not load.']]);
});

// ---------- save bar ----------
test('saveBar: appears only after a change; Save says the count; Discard is quiet', () => {
  assert.equal(S(saveM.saveBar({ count: 0 })), '');
  assert.equal(S(saveM.saveBar({ count: -1 })), '');
  const one = S(saveM.saveBar({ count: 1 }));
  assert.match(one, /role="region" aria-label="Unsaved changes"/);
  assert.match(one, /1 unsaved change</);
  assert.match(one, /Save 1 change</);
  assert.match(one, /btn-quiet/);
  const many = S(saveM.saveBar({ count: 3 }));
  assert.match(many, /3 unsaved changes</);
  assert.match(many, /Save 3 changes</);
  assert.match(many, /data-action="discard"/);
  assert.match(many, /data-action="save"/);
});

// ---------- hygiene of the files this package owns ----------
const OWN = ['button', 'tag', 'count', 'field', 'option-card', 'segmented', 'switch', 'progress', 'poster', 'page-header', 'problems-band', 'next-action', 'film-strip', 'stage-tracker', 'list-row', 'status-box', 'state', 'save-bar'];

test('the primitives are 18 small files with no inline style, handler, confirm(, console or v1 import', () => {
  for (const name of OWN) {
    const file = path.resolve(import.meta.dirname, '..', 'public', 'v2', 'ui', `${name}.js`);
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(src.split('\n').length < 400, `${name}.js is under 400 lines`);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\sstyle=["'$\\]|setAttribute\(\s*['"]style|<style|\.style\.|\.style\s*=[^=]|\son[a-z]+=["'$\\]/i, `${name}: no inline style or handler`);
    assert.doesNotMatch(code, /\bconfirm\(|console\.|\.innerHTML\s*=|\/js\/lib\.js/, `${name}: no confirm(, console, innerHTML write or v1 import`);
  }
});

// ---------- plurals and whole-sentence words (P3-B1 small fix from the integrated review) ----------
test('text helpers: fmt fills {placeholders}, plural picks one / other, fmtHtml escapes text and passes raw() values', async () => {
  const { raw } = await import('../public/v2/core/dom.js');
  assert.equal(btn.fmt('Stage {i} of {total}', { i: 5, total: 8 }), 'Stage 5 of 8');
  assert.equal(btn.fmt('Keep {unknown}', {}), 'Keep {unknown}', 'an unknown placeholder is left as written');
  const forms = { one: '{n} video', other: '{n} videos' };
  assert.deepEqual([0, 1, 2].map((n) => btn.plural(n, forms)), ['0 videos', '1 video', '2 videos']);
  assert.equal(S(btn.fmtHtml('{who} went on {where}.', { who: raw('<q>A</q>'), where: EVIL })).includes('<img'), false);
  assert.equal(S(btn.fmtHtml('{who} went on {where}.', { who: raw('<q>A</q>'), where: 'X' })), '<q>A</q> went on X.');
  assert.equal(S(btn.fmtHtml('a {x} b', { x: '<b>' })), 'a &lt;b&gt; b');
});

test('filmStrip: the title and the needs-you line use the right singular and plural (1 video, 1 needs you)', () => {
  const one = S(filmM.filmStrip({ counts: { idea: 1 }, needsYou: 1 }));
  assert.match(one, /Your pipeline · 1 video</);
  assert.doesNotMatch(one, /1 videos/);
  assert.match(one, />1 needs you</);
  assert.match(S(filmM.filmStrip({ counts: {}, needsYou: 0 })), /Your pipeline · 0 videos</);
  assert.match(S(filmM.filmStrip({ counts: { idea: 2 }, needsYou: 2 })), />2 need you</);
  assert.match(S(filmM.filmStrip({ counts: { review: 1 } })), /aria-label="Review: 1, needs you"/);
  assert.match(S(filmM.filmStrip({ counts: { review: 1 } })), />05</);
});

test('publishedMoment: one whole sentence per case (1, 2, 3 platforms, none); the platform facts use fact-good', () => {
  const sentence = (platforms) => S(nextM.publishedMoment({ video: { title: 'Hi', short: 'Hi' }, platforms, next: null })).match(/<p class="hero-ctx">([\s\S]*?)<\/p>/)[1];
  assert.equal(sentence(['YouTube']), '<q>Hi</q> went out on YouTube.');
  assert.equal(sentence(['YouTube', 'Instagram']), '<q>Hi</q> went out on YouTube and Instagram.');
  assert.equal(sentence(['YouTube', 'Instagram', 'Facebook']), '<q>Hi</q> went out on YouTube, Instagram, and Facebook.');
  assert.equal(sentence([]), '<q>Hi</q> went out.');
  const out = S(nextM.publishedMoment({ video: { title: 'Hi', short: 'Hi' }, platforms: ['YouTube'], next: null }));
  assert.match(out, /class="fact fact-good"/);
  assert.match(out, /YouTube · done/);
});

test('progressBar, offlineBanner, stageTracker, field counter, saveBar, problemsBand: whole sentences with the right plural', () => {
  assert.match(S(progM.progressBar({ value: 1, max: 2, label: 'Render', paused: true })), />Render · Paused</);
  assert.match(S(stateM.offlineBanner({ since: '6:02 PM' })), /<strong>You are offline\.<\/strong> <span>Showing what was loaded at 6:02 PM\.<\/span>/);
  assert.match(S(stateM.offlineBanner({})), /<span>Showing what was loaded earlier\.<\/span>/);
  assert.match(S(trkM.stageTracker({ stage: 'ready' })), />Stage 6 of 8 · Ready</);
  assert.equal(fieldM.counterAnnouncement(99, 100), '1 character left');
  assert.equal(fieldM.counterAnnouncement(95, 100), '5 characters left');
  assert.match(S(saveM.saveBar({ count: 1 })), /Save 1 change</);
  assert.match(S(bandM.problemsBand({ rows: [row(1)] })), /<span>1 problem<\/span>/);
  assert.match(S(bandM.problemsBand({ rows: [row(1), row(2)] })), /<span>2 problems<\/span>/);
});

test('poster: the brand name is a prop (the app name from the strings file), defaulting to the built-in one', () => {
  assert.match(S(posterM.poster({ video: { short: 'Hi' }, size: 'md' })), /AI PopUp/);
  const own = S(posterM.poster({ video: { short: 'Hi' }, size: 'md', brand: 'My <App>' }));
  assert.match(own, /My &lt;App&gt;/);
  assert.doesNotMatch(own, /AI PopUp/);
  assert.match(S(posterM.poster({ video: { short: 'Hi' }, size: 'sm', brand: 'Zed' })), /Zed/);
});

test('words: no string in a TEXT / WORD block is a sentence fragment (starts or ends with a space or a separator); no " and " / " · " glue in code', () => {
  const bad = [];
  for (const name of OWN) {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'v2', 'ui', `${name}.js`), 'utf8');
    for (const block of src.matchAll(/const (?:TEXT|WORD)\s*=\s*Object\.freeze\(\{([\s\S]*?)\n?\}\);/g)) {
      for (const lit of block[1].matchAll(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)) {
        const s = lit[1] ?? lit[2];
        if (/^\s|\s$|^[·,.:;]/.test(s)) bad.push(`${name}: "${s}"`);
      }
    }
    for (const lit of src.matchAll(/'( and |[^']* · |· [^']*)'/g)) bad.push(`${name}: "${lit[1]}"`);
  }
  assert.deepEqual(bad, []);
});

