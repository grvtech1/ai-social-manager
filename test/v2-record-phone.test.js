// R4-V2 wave 4 (phone pass, record page), dependency-free (fake DOM, no browser): the pinned bottom bar, long scripts, the screen wake lock,
// 44 px targets, the last step. Source: R4-PHONE-PASS-PLAN-nov06.md rows R1-R4. Laptop keys (Space, Left, Esc) are tested in v2-record-logic.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const { parseRules, declarations } = await import('./v2-css-util.mjs');
const M = await import('../public/v2/features/record/record.model.js');
const R = await import('../public/v2/features/record/record.route.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const tick = () => new Promise((r) => setImmediate(r));
const many = (n) => Array.from({ length: n }, (_, i) => `Text ${i + 1}`);
const detail = (lines) => ({ item: { id: 'v1', title: 'A video', language: 'en' }, version: { package: { scenes: lines.map((narration) => ({ narration })) } } });

function rig({ lines = many(6), wake } = {}) {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const deps = {
    say: () => {}, paint: (el, m) => { el.markup = String(m); }, go: () => {},
    load: async () => detail(lines),
    wake: wake ?? (async () => ({ release: async () => {} })),
  };
  const key = (k) => doc.dispatchEvent(new FakeEvent('keydown', { key: k }));
  const click = (action) => {
    const ev = new FakeEvent('click');
    ev.target = { closest: (sel) => (sel.includes('data-action') ? { dataset: { action } } : null) };
    pageEl.dispatchEvent(ev);
  };
  return { doc, pageEl, key, click, render: () => R.render(pageEl, ['v1'], {}, deps) };
}
const primaries = (m) => (String(m).match(/class="btn btn-primary/g) ?? []).length;
const frameCount = (m) => (m.match(/class="pp-rec__frame /g) ?? []).length;
const barOf = (m) => /<div class="pp-rec__bar[^"]*">([\s\S]*?)<\/div>/.exec(m)?.[1] ?? '';

const CSS = fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'v2', 'css', 'features', 'record.css'), 'utf8');
const ALL = parseRules(CSS);
const PHONE = ALL.filter((r) => r.at.includes('max-width: 47.99rem'));
const BASE = ALL.filter((r) => r.at === '');
const find = (rules, sel) => rules.find((r) => r.sel.split(',').map((s) => s.trim()).includes(sel));
const decl = (rule, prop) => (rule ? declarations(rule.body).find((d) => d.prop === prop)?.value ?? null : null);

// ---------- long scripts ----------
test('film or bar: up to 24 lines one frame per line; above 24 a counter with a thin progress bar', async () => {
  assert.equal(M.FILM_MAX, 24);
  assert.deepEqual([1, 24, 25, 0].map(M.filmMode), ['frames', 'frames', 'bar', 'frames']);
  const a = rig({ lines: many(24) });
  await a.render();
  assert.equal(frameCount(a.pageEl.markup), 24);
  assert.doesNotMatch(a.pageEl.markup, /<progress/);
  const b = rig({ lines: many(25) });
  await b.render();
  assert.equal(frameCount(b.pageEl.markup), 0);
  assert.match(b.pageEl.markup, /<progress[^>]*value="0"[^>]*max="25"/);
  assert.match(b.pageEl.markup, /Line 1 of 25/, 'the counter stays in words');
});

test('a 40 line script: the bar follows the line, is full at the end, and shows no frames', async () => {
  const c = rig({ lines: many(40) });
  await c.render();
  for (let i = 0; i < 12; i++) c.key(' ');
  assert.match(c.pageEl.markup, /Line 13 of 40/);
  assert.match(c.pageEl.markup, /<progress[^>]*value="12"[^>]*max="40"/);
  assert.equal(frameCount(c.pageEl.markup), 0);
  for (let i = 0; i < 28; i++) c.key(' ');
  assert.match(c.pageEl.markup, /<progress[^>]*value="40"[^>]*max="40"/, 'done: the bar is full');
});

test('a frame is never narrower than 6 px: a floor in the CSS, and 24 frames fit a 360 px phone', () => {
  assert.equal(decl(find(BASE, '[data-kind="v2"] .pp-rec__frame'), 'min-width'), 'var(--pp-space-1-5)', '--pp-space-1-5 is 6 px');
  const room = 360 - 2 * 16 - 23 * 2; // 360 px phone, page padding 16, gap 2 px
  assert.ok(room / 24 >= 6, `${(room / 24).toFixed(1)} px per frame`);
});

// ---------- the pinned bar ----------
test('on a phone the bar is pinned to the bottom: sticky, safe-area padding, 56 px buttons; the page is a column so a short line still leaves it at the bottom', () => {
  const bar = find(PHONE, '[data-kind="v2"] .pp-rec__bar');
  assert.ok(bar, 'a phone rule for .pp-rec__bar');
  assert.equal(decl(bar, 'position'), 'sticky');
  assert.equal(decl(bar, 'bottom'), '0');
  assert.match(decl(bar, 'padding-bottom') ?? '', /env\(safe-area-inset-bottom\)/);
  assert.equal(decl(find(PHONE, '[data-kind="v2"] .pp-rec__bar .btn'), 'min-height'), 'calc(var(--pp-target) + var(--pp-space-3)) !important', '44 + 12 = 56 px (!important: the look\'s .btn rule would otherwise make it 44)');
  const page = find(BASE, '[data-kind="v2"] .pp-rec');
  assert.equal(decl(page, 'display'), 'flex');
  assert.equal(decl(page, 'flex-direction'), 'column');
  assert.equal(decl(find(BASE, '[data-kind="v2"] .pp-rec__main'), 'flex'), '1 1 auto', 'the line area takes the space above the bar');
});

test('every control is at least 44 px: the Leave button and the bar buttons', () => {
  assert.equal(decl(find(BASE, '[data-kind="v2"] .pp-rec__leave .btn'), 'min-height'), 'var(--pp-target)');
  assert.equal(decl(find(BASE, '[data-kind="v2"] .pp-rec__actions .btn'), 'min-height'), 'var(--pp-target)');
});

test('the markup: Back and Next line (one primary) sit in the bar; Leave is a quiet button in the header, away from the thumb', async () => {
  const r = rig();
  await r.render();
  r.key(' ');
  const m = r.pageEl.markup;
  assert.match(barOf(m), /data-action="back"/);
  assert.match(barOf(m), /data-action="next"/);
  assert.doesNotMatch(barOf(m), /Leave recording/);
  assert.match(/<header class="pp-rec__head">([\s\S]*?)<\/header>/.exec(m)?.[1] ?? '', /href="#\/videos\/v1"[^>]*>[^<]*Leave recording/);
  assert.equal(primaries(m), 1);
  assert.match(m, /class="pp-rec__main"/);
});

test('the last step: the bar holds "Read the last line again" and the one primary "Add the takes" (a link to the takes tab)', async () => {
  const r = rig({ lines: many(3) });
  await r.render();
  for (let i = 0; i < 3; i++) r.key(' ');
  assert.match(barOf(r.pageEl.markup), /data-action="back"[^>]*>[^<]*Read the last line again/);
  assert.match(barOf(r.pageEl.markup), /href="#\/videos\/v1\?tab=takes"[^>]*>[^<]*Add the takes/);
  assert.equal(primaries(r.pageEl.markup), 1);
  r.click('back');
  assert.match(r.pageEl.markup, /Line 3 of 3/);
});

// ---------- the screen wake lock ----------
const wakeNote = (m) => /data-wake="(on|off)"[^>]*>([^<]*)</.exec(m)?.slice(1) ?? null;
function lockRig(wake) {
  const log = { requests: 0, released: 0, fire: [] };
  const mk = () => ({ release: async () => { log.released += 1; }, addEventListener: (type, fn) => { if (type === 'release') log.fire.push(fn); } });
  const r = rig({ wake: wake ?? (async () => { log.requests += 1; return mk(); }) });
  return { r, log };
}
const visible = (r, state) => {
  r.doc.visibilityState = state;
  r.doc.dispatchEvent(new FakeEvent('visibilitychange', { bubbles: false }));
};

test('wake lock: asked when the lines appear; the note says "Screen stays on" while it is held', async () => {
  const { r, log } = lockRig();
  await r.render();
  await tick();
  assert.equal(log.requests, 1);
  assert.deepEqual(wakeNote(r.pageEl.markup), ['on', 'Screen stays on']);
});

test('wake lock: not supported or refused shows "Screen may turn off", and recording mode still works', async () => {
  for (const wake of [async () => undefined, async () => { throw new Error('not allowed'); }]) {
    const { r } = lockRig(wake);
    await r.render();
    await tick();
    assert.deepEqual(wakeNote(r.pageEl.markup), ['off', 'Screen may turn off']);
    r.key(' ');
    assert.match(r.pageEl.markup, /Line 2 of 6/);
  }
});

test('wake lock: a refused first request is tried again on the next user action (a gesture); a held lock is not asked for again', async () => {
  let calls = 0;
  const { r } = lockRig(async () => { calls += 1; if (calls === 1) throw new Error('needs a gesture'); return { release: async () => {} }; });
  await r.render();
  await tick();
  assert.equal(wakeNote(r.pageEl.markup)?.[0], 'off');
  r.key(' ');
  await tick();
  assert.equal(calls, 2);
  assert.deepEqual(wakeNote(r.pageEl.markup), ['on', 'Screen stays on']);
  r.click('next');
  await tick();
  assert.equal(calls, 2);
});

test('wake lock: the browser lets go when the tab is hidden; when it is visible again the lock is asked for again, once', async () => {
  const { r, log } = lockRig();
  await r.render();
  await tick();
  for (const fn of log.fire) fn(); // the browser releases the lock
  assert.equal(wakeNote(r.pageEl.markup)?.[0], 'off');
  visible(r, 'hidden');
  await tick();
  assert.equal(log.requests, 1, 'not while hidden');
  visible(r, 'visible');
  visible(r, 'visible');
  await tick();
  assert.equal(log.requests, 2, 'once, even if the event fires twice');
  assert.deepEqual(wakeNote(r.pageEl.markup), ['on', 'Screen stays on']);
});

test('wake lock: destroy releases it and removes the visibility listener; a late visible event does nothing', async () => {
  const { r, log } = lockRig();
  const page = await r.render();
  await tick();
  assert.equal(r.doc.listenerCount('visibilitychange'), 1);
  page.destroy();
  await tick();
  assert.equal(log.released, 1);
  assert.equal(r.doc.listenerCount('visibilitychange'), 0);
  visible(r, 'visible');
  await tick();
  assert.equal(log.requests, 1);
});

test('the new strings are plain English', () => {
  assert.equal(STRINGS.record.wakeOn, 'Screen stays on');
  assert.equal(STRINGS.record.wakeOff, 'Screen may turn off');
});

// ---------- text size buttons ----------
test('Smaller text and Larger text buttons appear in the page when lines are shown (phone users need them)', async () => {
  const r = rig();
  await r.render();
  assert.match(r.pageEl.markup, /Smaller text/, '"Smaller text" button present');
  assert.match(r.pageEl.markup, /Larger text/, '"Larger text" button present');
  assert.match(r.pageEl.markup, /data-action="sizeDown"/, 'sizeDown action on smaller button');
  assert.match(r.pageEl.markup, /data-action="sizeUp"/, 'sizeUp action on larger button');
});

test('clicking Smaller text / Larger text updates the data-size attribute', async () => {
  const r = rig();
  await r.render();
  r.click('sizeUp');
  const after = Number(/data-size="(\d+)"/.exec(r.pageEl.markup)?.[1] ?? '-1');
  assert.equal(after, M.DEFAULT_SIZE_STEP + 1);
  r.click('sizeDown');
  const reset = Number(/data-size="(\d+)"/.exec(r.pageEl.markup)?.[1] ?? '-1');
  assert.equal(reset, M.DEFAULT_SIZE_STEP);
});

test('the size buttons are not shown on the done screen or the empty-script screen', async () => {
  const done = rig({ lines: ['a', 'b'] });
  await done.render();
  done.key(' ');
  done.key(' '); // done screen
  assert.doesNotMatch(done.pageEl.markup, /data-action="sizeUp"/, 'no size buttons on done screen');
  const empty = rig({ lines: [] });
  await empty.render();
  assert.doesNotMatch(empty.pageEl.markup, /data-action="sizeUp"/, 'no size buttons on empty-script screen');
});

// ---------- CSS: custom property for the line font size ----------
test('CSS: .pp-rec__line uses var(--pp-rec-line-size) for font-size, not a literal value', () => {
  const lineRule = find(BASE, '[data-kind="v2"] .pp-rec__line');
  assert.ok(lineRule, '.pp-rec__line rule exists');
  const fontSize = decl(lineRule, 'font-size');
  assert.equal(fontSize, 'var(--pp-rec-line-size)', 'font-size is the size custom property');
});

test('CSS: the .pp-rec container defines --pp-rec-line-size as the default; data-size steps override it', () => {
  const container = find(BASE, '[data-kind="v2"] .pp-rec');
  assert.ok(container, '.pp-rec base rule exists');
  const defaultProp = decl(container, '--pp-rec-line-size');
  assert.ok(defaultProp, '--pp-rec-line-size defined on the container');
  // at least two data-size rules exist (the steps on each side of the default)
  const sizeRules = BASE.filter((rx) => /pp-rec\[data-size=/.test(rx.sel));
  assert.ok(sizeRules.length >= 2, `at least 2 data-size rules; got ${sizeRules.length}`);
});

test('CSS: .pp-rec__next uses a muted text colour token (not a literal hex)', () => {
  const nextRule = find(BASE, '[data-kind="v2"] .pp-rec__next');
  assert.ok(nextRule, '.pp-rec__next rule exists');
  const color = decl(nextRule, 'color');
  assert.ok(color && color.startsWith('var(--pp-text'), `color uses a text token; got "${color}"`);
});

// Review 29 Nov (HIGH): the phone block used to set .pp-rec__line { font-size: 2rem } and won the tie, so the size buttons did nothing on a phone.
test('CSS phone: the line still takes its size from the custom property, the phone default is 2rem and every step is redefined for phones', () => {
  assert.equal(decl(find(PHONE, '[data-kind="v2"] .pp-rec__line'), 'font-size'), 'var(--pp-rec-line-size)');
  assert.equal(decl(find(PHONE, '[data-kind="v2"] .pp-rec'), '--pp-rec-line-size'), '2rem', 'phones keep the 2rem default they had');
  const steps = [0, 1, 3, 4].map((n) => decl(find(PHONE, `[data-kind="v2"] .pp-rec[data-size="${n}"]`), '--pp-rec-line-size'));
  assert.ok(steps.every(Boolean), `a phone value for every step: ${steps}`);
  const rem = steps.map((v) => parseFloat(v));
  assert.ok(rem[0] < rem[1] && rem[1] < 2 && 2 < rem[2] && rem[2] < rem[3], `phone steps grow around 2rem: ${steps}`);
});

// Review 29 Nov (MEDIUM): four buttons in the pinned bar left ~57 px each at 320 px. The bar keeps Back and Next only.
test('the size buttons sit in their own small group, not in the pinned bar; short visible labels, full names for screen readers', async () => {
  const r = rig();
  await r.render();
  r.key(' '); // line 2: Back is shown too
  const bar = barOf(r.pageEl.markup);
  assert.doesNotMatch(bar, /data-action="size(Up|Down)"/, 'no size button in the bar');
  const group = /<div class="pp-rec__size"[^>]*>([\s\S]*?)<\/div>/.exec(r.pageEl.markup)?.[1] ?? '';
  assert.match(group, /aria-label="Smaller text"[^>]*>A−</);
  assert.match(group, /aria-label="Larger text"[^>]*>A\+</);
  assert.equal(primaries(r.pageEl.markup), 1, 'still one primary button');
});

test('the transition property on .pp-rec__line does not include "all" (to prevent width/height animation)', () => {
  const lineRule = find(BASE, '[data-kind="v2"] .pp-rec__line');
  const transition = decl(lineRule, 'transition');
  if (transition) assert.doesNotMatch(transition, /\ball\b/, 'transition: all is forbidden');
});
