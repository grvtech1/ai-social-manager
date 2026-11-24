// R5 review fixes for the Suggest edits panel and the Changes log, in a real browser on the stand-in server (no app server, no
// network, no AI): a probe or poll failure never draws the form, a network drop never shows the browser's own words, the status
// regions stay in the layout (so a screen reader hears them), the tick box is described by its diff, Ask is off while a job runs,
// polling stops after a cap, a flag switched off mid-session hides the panel, long word lists say so, and a word cannot flip the page.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-suggest-review.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_SUGGEST as S, EDITOR_CHANGES as C } from '../public/js/strings.js';
import { boot, closeAfter, skip, cutDiff, capDiff, ready, error } from './editor-suggest-browser-helpers.js';
import { openChanges, threeSteps } from './editor-changes-browser-helpers.js';

closeAfter(test.after);

const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const calls = (t) => t.evalJs('window.__calls');
const gets = async (t) => (await calls(t)).filter((c) => c.method === 'GET').length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot1(opts) {
  const t = await boot();
  await t.open(opts);
  return t;
}

test('a probe that fails (500, a dropped connection) never draws the Ask form: the panel stays hidden or says one plain line', { skip }, async () => {
  for (const scenario of [{ getError: error(500, 'internal', 'boom') }, { getError: error(401, 'phone_unpaired', 'Pair this phone first') }, { drop: ['GET proposal'] }]) {
    const t = await boot1({ width: 1440, scenario });
    await t.waitFor('window.__calls.length >= 1');
    await sleep(300);
    assert.equal(await t.evalJs('document.querySelectorAll("textarea, form, [data-sg-ask]").length'), 0, JSON.stringify(scenario));
    const hidden = await t.evalJs('document.getElementById("host").hidden');
    if (!hidden) assert.equal(await t.evalJs(text('#host')), `${S.heading} ${S.unavailable}`.trim());
    assert.doesNotMatch(await t.evalJs(text('#host')), /Failed to fetch|boom|Pair this phone/);
  }
});

test('a dropped connection while asking shows the plain fallback sentence, never "Failed to fetch"', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { drop: ['POST propose'] } });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('document.querySelector("[data-sg-request]").value = "tighten the middle"; document.querySelector("[data-sg-ask]").click()');
  await t.waitFor('document.querySelector("[data-sg-alert]").textContent.length > 0');
  assert.equal(await t.evalJs(text('[data-sg-alert]')), S.errors.fallback);
});

test('a poll that fails after the flag was switched off (404) hides the panel; Try again on a 404 hides it too', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'j', status: 'running', request: 'x', at: 'x' } }, mountOptions: { pollMs: 400 } });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('window.__S.getError = { status: 500, error: { code: "internal", message: "boom" } }');
  await t.waitFor('document.querySelector("[data-sg-retry]")');
  await t.evalJs('window.__S.getError = null; window.__S.enabled = false; document.querySelector("[data-sg-retry]").click()');
  await t.waitFor('document.getElementById("host").hidden === true');
  const polls = await gets(t);
  await sleep(500);
  assert.equal(await gets(t), polls, 'no more requests once it is hidden');
});

test('a tick answered with 404 (the flag was switched off) hides the panel at once', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'j', status: 'running', request: 'x', at: 'x' } }, mountOptions: { pollMs: 400 } });
  await t.waitFor('!document.getElementById("host").hidden');
  await t.evalJs('window.__S.enabled = false');
  await t.waitFor('document.getElementById("host").hidden === true');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-retry]")'), null);
});

test('the status regions stay in the layout (not display: none) so a polite live region is heard; the layout is as slim as before', { skip }, async () => {
  const t = await boot1({ width: 1440 });
  await t.waitFor('!document.getElementById("host").hidden');
  const m = await t.evalJs(`(() => { const p = document.querySelector('.sg-statusline'); const s = getComputedStyle(p);
    return { display: s.display, rects: p.getClientRects().length, height: p.getBoundingClientRect().height, role: document.querySelector('[data-sg-status]').getAttribute('role') }; })()`);
  assert.notEqual(m.display, 'none');
  assert.ok(m.rects > 0, 'it has a box in the layout');
  assert.ok(m.height <= 1, `empty, it takes no room (${m.height})`);
  assert.equal(m.role, 'status');
  const c = await openChanges({ scenario: threeSteps() });
  await c.waitFor('!document.getElementById("host").hidden');
  const k = await c.evalJs(`(() => { const p = document.querySelector('.chg-statusline'); return { display: getComputedStyle(p).display, rects: p.getClientRects().length, height: p.getBoundingClientRect().height }; })()`);
  assert.notEqual(k.display, 'none');
  assert.ok(k.rects > 0);
  assert.ok(k.height <= 1, `empty, it takes no room (${k.height})`);
});

test('the status region keeps its normal look once it has words', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  const m = await t.evalJs('(() => { const p = document.querySelector(".sg-statusline"); return { display: getComputedStyle(p).display, height: p.getBoundingClientRect().height, text: p.textContent.trim() }; })()');
  assert.equal(m.display, 'flex');
  assert.ok(m.height > 10, `visible (${m.height})`);
  assert.equal(m.text, S.summary.many.replace('{n}', 3) + S.summary.skipped.replace('{n}', 2));
});

test('the tick box is described by the reason, the diff lines and the removed and added words (all three exist)', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready() } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  const m = await t.evalJs(`(() => { const box = document.querySelector('[data-sg-card="1"] [data-sg-pick]');
    const nodes = box.getAttribute('aria-describedby').split(/\\s+/).map((id) => document.getElementById(id));
    return { found: nodes.every(Boolean), classes: nodes.map((n) => n?.className ?? ''), text: nodes.map((n) => n?.textContent ?? '').join(' ') }; })()`);
  assert.equal(m.found, true, 'every id in aria-describedby exists');
  assert.ok(m.classes.some((c) => c.includes('sg-why')) && m.classes.some((c) => c.includes('sg-lines')) && m.classes.some((c) => c.includes('sg-words')), m.classes.join(' | '));
  assert.match(m.text, /Gemni/);
  assert.match(m.text, /Gemini/);
  const noWords = await t.evalJs(`(() => { const box = document.querySelector('[data-sg-card="2"] [data-sg-pick]'); return box.getAttribute('aria-describedby').split(/\\s+/).every((id) => document.getElementById(id)); })()`);
  assert.equal(noWords, true, 'a card with no diff lines or words never points at a missing id');
});

test('Ask is off while a job is being watched, on again when it settles', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'j', status: 'running', request: 'x', at: 'x' }, next: ready(), afterPolls: 3 }, mountOptions: { pollMs: 100 } });
  await t.waitFor('document.querySelector("[data-sg-ask]")');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-ask]").disabled'), true, 'while asking');
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 3');
  assert.equal(await t.evalJs('document.querySelector("[data-sg-ask]").disabled'), false, 'settled');
});

test('polling stops at the cap with a plain message and a Check again button that reads once more', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: { id: 'j', status: 'running', request: 'x', at: 'x' } }, mountOptions: { pollMs: 60, capMs: 500, backoffAfterMs: 5000 } });
  await t.waitFor('document.querySelector("[data-sg-check]")', 8000);
  assert.equal(await t.evalJs(text('[data-sg-status]')), S.timedOut);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-spin]").hidden'), true);
  assert.equal(await t.evalJs('document.querySelector("[data-sg-ask]").disabled'), false, 'he can ask again');
  const stopped = await gets(t);
  await sleep(500);
  assert.equal(await gets(t), stopped, 'no polling after the cap');
  await t.evalJs('document.querySelector("[data-sg-check]").click()');
  await t.waitFor(`window.__calls.filter((c) => c.method === "GET").length > ${stopped}`);
  await t.waitFor(`${text('[data-sg-status]')} === ${JSON.stringify(S.asking)}`);
});

const hostileItems = () => {
  const manyWords = Array.from({ length: 45 }, (_, i) => ({ text: `w${i}`, start: i, end: i + 0.5 }));
  return [
    { index: 0, kind: 'caption.override', why: 'Spelling', flags: [], command: { type: 'caption.override', cueIndex: 4, text: 'x' },
      diff: [{ ...capDiff, words: [{ op: 'removed', text: '‮evil' }, { op: 'added', text: 'good' }, { op: 'same', text: 'is' }, { op: 'same', text: '‮free' }] }] },
    { index: 1, kind: 'line.decision', why: 'Long', flags: [], command: { type: 'line.decision', lineId: 's2:1', decision: 'drop' }, diff: [{ ...cutDiff, words: manyWords }] },
  ];
};

test('a right-to-left override inside a word cannot reverse the rest of the card: each run of words is isolated in a bdi', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready({}, { items: hostileItems() }) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 2');
  const m = await t.evalJs(`(() => { const words = document.querySelector('[data-sg-card="0"] .sg-words');
    const runs = [...words.querySelectorAll('del, ins')].map((n) => n.firstElementChild?.tagName ?? 'none');
    const tags = [...words.querySelectorAll('.sg-tag')].map((n) => n.closest('bdi') !== null);
    const plain = [...words.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).length;
    return { runs, tags, plain, bdi: [...words.querySelectorAll('bdi')].map((b) => getComputedStyle(b).unicodeBidi), text: words.textContent }; })()`);
  assert.deepEqual(m.runs, ['BDI', 'BDI'], 'the removed and the added run');
  assert.deepEqual(m.tags, [false, false], 'the removed: and added: tags stay outside the isolated text');
  assert.equal(m.plain, 0, 'the unchanged words are isolated as well');
  assert.ok(m.bdi.length >= 3 && m.bdi.every((v) => v === 'isolate'), m.bdi.join(','));
  assert.ok(m.text.includes('‮evil'), 'the word is still shown as given');
});

test('more than 40 words: the card says how many more there are', { skip }, async () => {
  const t = await boot1({ width: 1440, scenario: { view: ready({}, { items: hostileItems() }) } });
  await t.waitFor('document.querySelectorAll("[data-sg-card]").length === 2');
  assert.match(await t.evalJs(text('[data-sg-card="1"] .sg-words')), /\+5 more words$/);
  assert.doesNotMatch(await t.evalJs(text('[data-sg-card="0"] .sg-words')), /more word/);
});

test('the Changes log shows a step with more than 40 words with its marker, and isolates the words', { skip }, async () => {
  const manyWords = Array.from({ length: 43 }, (_, i) => ({ text: i === 0 ? '‮evil' : `w${i}`, start: i, end: i + 0.5 }));
  const t = await openChanges({ scenario: { ...threeSteps(), details: { 2: { total: 1, kinds: { cut: 1 }, items: [{ ...cutDiff, words: manyWords }] } } } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-2 .chg-words")');
  assert.match(await t.evalJs(text('#chg-detail-2 .chg-words')), /\+3 more words$/);
  assert.ok((await t.evalJs('document.querySelectorAll("#chg-detail-2 .chg-words bdi").length')) >= 1);
});

test('a network drop or a server hiccup in the Changes log shows a plain sentence, never the browser\'s own words', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('window.__S.passthrough = false; const real = window.fetch; window.fetch = async (u, o = {}) => { if ((o.method ?? "GET") === "POST") throw new TypeError("Failed to fetch"); return real(u, o); }');
  await t.evalJs('document.querySelector("[data-chg-back=\\"2\\"]").click()');
  await t.waitFor('document.querySelector("[data-chg-alert]").textContent.length > 0');
  const said = await t.evalJs(text('[data-chg-alert]'));
  assert.doesNotMatch(said, /Failed to fetch/);
  assert.ok(said.includes(C.failed), said);
});
