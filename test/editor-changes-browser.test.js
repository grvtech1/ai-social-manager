// R5 P5b: the Changes log in a real browser at 390 and 1440 px, on a stand-in server with fixture answers (no app server, no
// network, no AI). The log shows only when the server answers with a draft; it can only read the draft and move it with undo / redo.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/editor-changes-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EDITOR_CHANGES as C } from '../public/js/strings.js';
import { closeAfter, skip, openChanges, threeSteps, step, cutNew, capDiff } from './editor-changes-browser-helpers.js';

closeAfter(test.after);

const text = (sel) => `(document.querySelector('${sel}')?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const calls = (t) => t.evalJs('window.__calls');
const posts = async (t) => (await calls(t)).filter((c) => c.method === 'POST');
const reads = async (t) => (await calls(t)).filter((c) => c.method === 'GET').map((c) => c.url.split('/editor')[1]);
const rows = (t) => t.evalJs('[...document.querySelectorAll("[data-chg-row]")].map((r) => r.dataset.chgRow + ":" + r.dataset.applied)');
const focusKey = (t) => t.evalJs('(() => { const d = document.activeElement.dataset; return Object.keys(d).map((k) => k + "=" + d[k]).join(",") || document.activeElement.tagName; })()');

test('the server has no draft to read: nothing is drawn and nothing else is asked', { skip }, async () => {
  const t = await openChanges({ scenario: { getError: { status: 500, error: { code: 'internal', message: 'boom' } } } });
  await t.waitFor('window.__calls.length >= 1');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await t.evalJs('document.getElementById("host").hidden'), true);
  assert.equal(await t.evalJs('document.getElementById("host").innerHTML.trim()'), '');
  assert.deepEqual(await reads(t), ['']);
});

test('empty log: a labelled region with the plain empty sentence, no list, Redo off', { skip }, async () => {
  const t = await openChanges({ scenario: { rev: 0, cursor: 0, steps: [] } });
  await t.waitFor('!document.getElementById("host").hidden');
  assert.equal(await t.evalJs('document.getElementById("host").tagName'), 'SECTION');
  assert.equal(await t.evalJs('document.getElementById(document.getElementById("host").getAttribute("aria-labelledby")).textContent.replace(/\\s+/g, " ").trim()'), 'Changes (0)');
  assert.equal(await t.evalJs(text('.chg-empty')), C.empty);
  assert.equal(await t.evalJs('document.querySelectorAll("ol, li").length'), 0);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-redo]").disabled'), true);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-status]").getAttribute("role")'), 'status');
  assert.equal(await t.evalJs('document.querySelector("[data-chg-alert]").getAttribute("role")'), 'alert');
});

test('three steps: a real list, newest first, who, why (old rows have none), undone mark, closed rows read nothing yet', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  assert.equal(await t.evalJs('document.querySelector("ol.chg-list").getAttribute("aria-label")'), C.listLabel);
  assert.deepEqual(await rows(t), ['2:true', '1:true', '0:true']);
  const first = await t.evalJs(text('[data-chg-row="2"]'));
  assert.match(first, new RegExp(`2 changes: ${C.actions['line.decision']}`));
  assert.match(first, /AI suggestion/);
  assert.match(first, /10 min ago/);
  assert.match(first, /Why:.*The word matlab is said twice/);
  const old = await t.evalJs(text('[data-chg-row="1"]'));
  assert.match(old, /You/);
  assert.doesNotMatch(old, /Why:/, 'an old row has no why');
  assert.equal(await t.evalJs('document.querySelector("[data-chg-row=\\"2\\"] time").getAttribute("datetime")'), '2026-11-25T11:50:00Z');
  assert.equal(await t.evalJs('[...document.querySelectorAll("[data-chg-toggle]")].every((b) => b.getAttribute("aria-expanded") === "false" && b.tagName === "BUTTON" && b.type === "button")'), true);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").getAttribute("aria-controls")'), 'chg-detail-2');
  assert.deepEqual(await reads(t), [''], 'only the list was read: the diffs wait until a row is opened');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-redo]:not(:disabled)").length'), 0, 'nothing is undone, so nothing to redo');
});

test('an undone step is marked and offers no "Go back"; Redo is on', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), cursor: 2 } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  assert.deepEqual(await rows(t), ['2:false', '1:true', '0:true']);
  assert.match(await t.evalJs(text('[data-chg-row="2"]')), new RegExp(C.undone));
  assert.equal(await t.evalJs('!!document.querySelector("[data-chg-row=\\"2\\"] [data-chg-back]")'), false);
  assert.equal(await t.evalJs('!!document.querySelector("[data-chg-row=\\"1\\"] [data-chg-back]")'), true);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-redo]").disabled'), false);
});

test('open a row: one read of that step at the list rev; diff lines, the "about" marker, removed/added words; closing and re-opening reads nothing new', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-item")');
  assert.deepEqual(await reads(t), ['', '/history/0?rev=3']);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").getAttribute("aria-expanded")'), 'true');
  assert.equal(await t.evalJs('document.getElementById("chg-detail-0").hidden'), false);
  const detail = await t.evalJs(text('#chg-detail-0'));
  assert.match(detail, /Change caption words/);
  assert.match(detail, /Before: "Gemni is free"/);
  assert.match(detail, /removed:\s*Gemni\s*added:\s*Gemini/);
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  const cut = await t.evalJs(text('#chg-detail-2'));
  assert.match(cut, /about -0\.7 s/, 'new-clock numbers say "about"');
  assert.match(cut, new RegExp(C.estimateNote.replace(/"/g, '.')));
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  assert.equal(await t.evalJs('document.getElementById("chg-detail-0").hidden'), true);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").getAttribute("aria-expanded")'), 'false');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  assert.equal(await t.evalJs(text('#chg-detail-0')).then((s) => s.includes('Gemni')), true);
  assert.deepEqual(await reads(t), ['', '/history/0?rev=3', '/history/2?rev=3'], 'cached: no second read of step 0');
});

test('a step with no visible difference and a step whose length is unknown say so plainly', { skip }, async () => {
  const unknown = { id: 'l', kind: 'length', labelKey: 'diff.length.total', lengthBefore: null, lengthAfter: null, lengthComplete: false, estimated: true };
  const t = await openChanges({ scenario: { ...threeSteps(), details: { 0: { total: 0, kinds: {}, items: [] }, 1: { total: 1, kinds: {}, items: [unknown] } } } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .help")');
  assert.equal(await t.evalJs(text('#chg-detail-0')), C.noDiff);
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"1\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-1 .chg-item")');
  assert.match(await t.evalJs(text('#chg-detail-1')), new RegExp(C.lengthUnknown));
});

test('a step that cannot be opened says so (alert) and the row shows it; the rest of the log still works', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), detailError: { status: 500, error: { code: 'internal', message: 'The diff could not be made' } } } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-error")');
  assert.equal(await t.evalJs(text('#chg-detail-0')), C.detailFailed);
  assert.equal(await t.evalJs(text('[data-chg-alert]')), 'The diff could not be made');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-back]").length'), 3);
});

test('a stale list (409 on a step): the draft is read again, rows close, one plain message, no stale diff shown', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), staleDetail: true } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor(`${text('[data-chg-alert]')}.length > 0`);
  assert.equal(await t.evalJs(text('[data-chg-alert]')), C.listChanged);
  assert.deepEqual(await reads(t), ['', '/history/0?rev=3', ''], 'list, the refused step, the list again');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-toggle][aria-expanded=true]").length'), 0);
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-item")');
  assert.deepEqual((await reads(t)).at(-1), '/history/0?rev=4', 'opened again at the new rev');
});

test('Go back before step 1: three undo calls, each with the rev the last answer gave; progress is announced; focus stays on the row', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  assert.match(await t.evalJs(text('[data-chg-row="0"] .help')), /Undoes this step and 2 later ones\./);
  assert.match(await t.evalJs(text('[data-chg-row="2"] .help')), /^Undoes this step\.$/);
  await t.evalJs('document.querySelector("[data-chg-back=\\"0\\"]").click()');
  await t.waitFor('window.__changed.length === 1');
  assert.deepEqual((await posts(t)).map((c) => [c.url.split('/editor/')[1], c.body]), [['undo', { rev: 3 }], ['undo', { rev: 4 }], ['undo', { rev: 5 }]]);
  assert.equal(await t.evalJs(text('[data-chg-status]')), C.wentBack);
  assert.deepEqual(await rows(t), ['2:false', '1:false', '0:false']);
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-back]").length'), 0);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-redo]").disabled'), false);
  assert.deepEqual(await t.evalJs('window.__changed'), [6], 'the workspace was told once, with the final draft');
  assert.equal(await focusKey(t), 'chgToggle=0', 'focus stays on the row he used');
  assert.equal(await t.evalJs('window.__calls.some((c) => /render|apply|version|approve|publish/.test(c.url))'), false, 'draft only');
});

test('progress is said while going back (polite status), one step at a time', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('window.__seen = []; new MutationObserver(() => window.__seen.push(document.querySelector("[data-chg-status]").textContent)).observe(document.querySelector("[data-chg-status]"), { childList: true, characterData: true, subtree: true }); document.querySelector("[data-chg-back=\\"1\\"]").click()');
  await t.waitFor('window.__changed.length === 1');
  const seen = await t.evalJs('[...new Set(window.__seen)]');
  assert.ok(seen.includes('Going back: step 1 of 2.') && seen.includes('Going back: step 2 of 2.'), JSON.stringify(seen));
  assert.equal(seen.at(-1), C.wentBack);
});

test('a conflict on the second undo stops the loop, says how far it got (alert), and shows what is true now', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), conflictOnMove: 2 } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-back=\\"0\\"]").click()');
  await t.waitFor(`${text('[data-chg-alert]')}.length > 0`);
  assert.equal(await t.evalJs(text('[data-chg-alert]')), `Stopped after 1 of 3 steps. ${C.conflict} The list shows what is true now.`);
  assert.equal((await posts(t)).length, 2, 'no third call after the conflict');
  assert.deepEqual(await rows(t), ['2:false', '1:true', '0:true'], 'one step went back; the list was read again');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-back]:disabled").length'), 0, 'the buttons work again');
});

test('a conflict on the very first undo changes nothing and says so', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), conflictOnMove: 1 } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-back=\\"2\\"]").click()');
  await t.waitFor(`${text('[data-chg-alert]')}.length > 0`);
  assert.match(await t.evalJs(text('[data-chg-alert]')), /^Stopped after 0 of 1 steps\./);
  assert.deepEqual(await t.evalJs('window.__changed'), [], 'the step on screen was not disturbed');
  assert.deepEqual(await rows(t), ['2:true', '1:true', '0:true']);
});

test('Redo puts the first undone step back, tells the workspace and moves focus to that row', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), cursor: 1 } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-redo]").click()');
  await t.waitFor('window.__changed.length === 1');
  assert.deepEqual((await posts(t)).map((c) => [c.url.split('/editor/')[1], c.body]), [['redo', { rev: 3 }]]);
  assert.deepEqual(await rows(t), ['2:false', '1:true', '0:true']);
  assert.equal(await t.evalJs(text('[data-chg-status]')), C.redone);
  assert.equal(await focusKey(t), 'chgToggle=1');
});

test('a draft changed by the step on screen (workspace sync): the list follows; the same rev changes nothing', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-item")');
  await t.evalJs('window.__log.sync(window.__draftOf())');
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").getAttribute("aria-expanded")'), 'true', 'same rev: nothing redrawn');
  await t.evalJs('window.__S.steps.push(' + JSON.stringify(step({ type: 'pace.set', commandKinds: ['pace.set'], at: '2026-11-25T11:59:50Z' })) + '); window.__S.cursor = 4; window.__S.rev = 4; window.__log.sync(window.__draftOf()); window.__log.sync({ rev: 9 })');
  assert.deepEqual(await rows(t), ['3:true', '2:true', '1:true', '0:true']);
  assert.equal(await t.evalJs(text('.chg-title')), 'Changes (4)');
  assert.match(await t.evalJs(text('[data-chg-row="3"]')), /just now/);
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").getAttribute("aria-expanded")'), 'false', 'a new rev closes the rows (their diffs belong to the old rev)');
});

test('Preview new part: only with the workspace hook, only for a step with a new range in a point the draft still has', { skip }, async () => {
  const scenario = threeSteps();
  const t = await openChanges({ scenario, mountOptions: { preview: true } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await t.evalJs('document.querySelectorAll("[data-chg-preview]").length'), 1);
  assert.equal(await t.evalJs(text('[data-chg-preview]')), C.previewNew);
  await t.evalJs('document.querySelector("[data-chg-preview]").click()');
  assert.deepEqual(await t.evalJs('window.__previews'), [1], 'the draft index of point s2');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-item")');
  assert.equal(await t.evalJs('document.querySelectorAll("#chg-detail-0 [data-chg-preview]").length'), 0, 'no new range, no button');
  const off = await openChanges({ scenario: threeSteps(), mountOptions: { preview: 'off' } });
  await off.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await off.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await off.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await off.evalJs('document.querySelectorAll("[data-chg-preview]").length'), 0, 'the preview cannot run: no dead button');
  const none = await openChanges({ scenario: threeSteps() });
  await none.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await none.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await none.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await none.evalJs('document.querySelectorAll("[data-chg-preview]").length'), 0, 'no hook given: no button');
  const gone = await openChanges({ scenario: { ...threeSteps(), scenes: [{ id: 's1' }] }, mountOptions: { preview: true } });
  await gone.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await gone.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await gone.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await gone.evalJs('document.querySelectorAll("[data-chg-preview]").length'), 0, 'the point is gone from the draft: no button');
});

test('keyboard only: Tab to a row, Enter opens it, Tab on to Go back, Space goes back; Redo by keyboard; focus lands on the row', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps() });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector(".chg-title").focus()');
  const order = [];
  for (let i = 0; i < 4; i += 1) { await t.press('Tab'); order.push(await focusKey(t)); }
  assert.deepEqual(order, ['chgToggle=2', 'chgBack=2', 'chgToggle=1', 'chgBack=1'], 'toggle then its Go back, row by row (Redo is off: nothing undone)');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").focus()');
  await t.press('Enter');
  await t.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").getAttribute("aria-expanded")'), 'true');
  await t.evalJs('document.querySelector("[data-chg-back=\\"2\\"]").focus()');
  await t.press(' ');
  await t.waitFor('window.__changed.length === 1');
  assert.equal(await focusKey(t), 'chgToggle=2');
  assert.deepEqual(await rows(t), ['2:false', '1:true', '0:true']);
  await t.evalJs('document.querySelector("[data-chg-redo]").focus()');
  await t.press('Enter');
  await t.waitFor('window.__changed.length === 2');
  assert.equal(await focusKey(t), 'chgToggle=2');
  assert.deepEqual(await rows(t), ['2:true', '1:true', '0:true']);
});

test('1440 and 390: no sideways scroll, nothing sticks out of a row, buttons are 44 px high on the phone, long text wraps', { skip }, async () => {
  const long = { ...threeSteps(), steps: threeSteps().steps.map((s, i) => (i === 2 ? { ...s, why: 'w'.repeat(190) } : s)) };
  for (const width of [1440, 390]) {
    const t = await openChanges({ width, scenario: long });
    await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
    await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
    await t.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
    const m = await t.evalJs(`(() => { const h = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect().height);
      return { wide: document.documentElement.scrollWidth, inner: window.innerWidth, btn: h('.ew-changes .btn, .chg-toggle'), out: [...document.querySelectorAll('.chg-row')].some((r) => r.scrollWidth > r.clientWidth + 1) }; })()`);
    assert.ok(m.wide <= m.inner, `${width}: no horizontal scroll (${m.wide} > ${m.inner})`);
    assert.equal(m.out, false, `${width}: nothing sticks out of a row`);
    assert.ok(m.btn.every((x) => x >= (width === 390 ? 44 : 30)), `${width}: targets ${m.btn}`);
  }
});

test('reduced motion: nothing in the log animates or transitions', { skip }, async () => {
  const t = await openChanges({ scenario: threeSteps(), reduced: true });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].every((e) => getComputedStyle(e).animationName === "none") && [...document.querySelectorAll("#host .btn")].every((e) => parseFloat(getComputedStyle(e).transitionDuration) === 0)'), true);
});

test('contrast: every text colour in an open row is at least 4.5:1 on its background, in the light and the dark theme', { skip }, async () => {
  const t = await openChanges({ scenario: { ...threeSteps(), cursor: 2 } });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-0 .chg-item")');
  await t.evalJs('document.querySelector("[data-chg-alert]").textContent = "Stopped after 1 of 3 steps."');
  const ratios = (theme) => t.evalJs(`(() => {
    document.documentElement.dataset.theme = ${JSON.stringify(theme)};
    const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => { const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const backOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/rgba\\(.*, 0\\)$|transparent/.test(c)) return rgb(c); } return [255, 255, 255]; };
    const ratio = (el) => { const a = lum(rgb(getComputedStyle(el).color)); const b = lum(backOf(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const pick = ['.chg-title', '.chg-title span', '.chg-hint', '.chg-label', '.chg-meta', '.chg-who', '.chg-undone', '[data-chg-row="2"] .chg-why', '.chg-lines li', '.chg-words .sg-tag', '.sg-del', '.sg-ins', '.chg-actions .help', '.chg-alert'];
    return pick.map((s) => [s, document.querySelector(s) ? Math.round(ratio(document.querySelector(s)) * 100) / 100 : null]);
  })()`);
  for (const theme of ['light', 'dark']) {
    for (const [selector, ratio] of await ratios(theme)) {
      if (ratio === null) continue;
      assert.ok(ratio >= 4.5, `${theme}: ${selector} is ${ratio}:1`);
    }
  }
  const measured = (await ratios('light')).filter(([, r]) => r !== null).length;
  assert.ok(measured >= 9, `enough of the text was measured (${measured})`);
});

test('hostile why, step detail and error text: shown as text, never markup, no attribute holds it', { skip }, async () => {
  const evil = '<img src=x onerror="window.__xss=9">';
  const hostileDiff = { ...capDiff, before: { text: evil, startMs: 1 }, after: { text: evil, startMs: 1 }, words: [{ op: 'added', text: evil }, { op: 'removed', text: '<script>window.__xss=8</script>' }] };
  const scenario = { ...threeSteps(), steps: threeSteps().steps.map((s, i) => (i === 2 ? { ...s, why: evil } : s)), details: { 2: { total: 1, kinds: {}, items: [hostileDiff] } } };
  const t = await openChanges({ scenario });
  await t.waitFor('document.querySelectorAll("[data-chg-row]").length === 3');
  await t.evalJs('document.querySelector("[data-chg-toggle=\\"2\\"]").click()');
  await t.waitFor('document.querySelector("#chg-detail-2 .chg-item")');
  assert.equal(await t.evalJs('document.querySelectorAll("#host img, #host script, #host svg, #host iframe").length'), 0);
  assert.equal(await t.evalJs('typeof window.__xss'), 'undefined');
  assert.equal(await t.evalJs('[...document.querySelectorAll("#host *")].some((el) => [...el.attributes].some((a) => /^on/i.test(a.name) || a.value.includes("<") || a.value.includes("onerror")))'), false);
  const body = await t.evalJs('document.getElementById("host").textContent');
  assert.ok(body.includes(evil), 'the why is shown as text');
  assert.ok(body.includes('<script>window.__xss=8</script>'), 'a changed word is shown as text');
  await t.evalJs('window.__S.detailError = { status: 500, error: { code: "internal", message: ' + JSON.stringify(evil) + ' } }; document.querySelector("[data-chg-toggle=\\"0\\"]").click()');
  await t.waitFor(`${text('[data-chg-alert]')}.length > 0`);
  assert.equal(await t.evalJs('document.querySelectorAll("#host img").length'), 0);
  assert.equal(await t.evalJs(text('[data-chg-alert]')), evil);
});
