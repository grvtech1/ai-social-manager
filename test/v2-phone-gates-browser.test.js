// R4-V2 P3-B3 browser test (integration worktree, run by the merge captain): the phone gates for the SHELL at 390 px.
// Port of the phone part of C:\tmp\r4-proto-v3\check.js, limited to what this package draws (top bar, bottom bar, the More sheet,
// the command bar, the keys sheet): 0 touch targets under 44 px, smallest text 12 px or more, no sideways overflow.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-phone-gates-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootShell, shellSkip } from './v2-shell-browser-util.mjs';

let booting = null;
const boot = () => (booting ??= bootShell());
test.after(async () => { if (booting) await (await booting).close(); });

const MIN_TARGET = 44;
const MIN_TEXT_PX = 12;
const visible = '(el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; }';

/** Targets under 44 px high inside the chrome `roots`, as "tag.class:height". */
const smallTargets = (roots) => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(roots)})]
  .flatMap((root) => [...root.querySelectorAll("button, a, input, select, summary")])
  .map((el) => (el.type === "checkbox" && el.closest("label")) || el)
  .filter(${visible}).filter((el) => el.getBoundingClientRect().height < ${MIN_TARGET})
  .map((el) => (el.className || el.tagName) + ":" + Math.round(el.getBoundingClientRect().height)))`;

/** Smallest computed font size of any visible text node's element inside `roots`. */
const smallestText = (roots) => `(() => {
  let min = 999, who = "";
  for (const root of document.querySelectorAll(${JSON.stringify(roots)})) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!(${visible})(el) || el.closest(".u-sr-only")) continue;
      const f = parseFloat(getComputedStyle(el).fontSize);
      if (f < min) { min = f; who = el.className || el.tagName; }
    }
  }
  return JSON.stringify({ min, who });
})()`;

const overflow = '({ scroll: document.documentElement.scrollWidth, width: window.innerWidth })';
const settleDialog = (page, selector) => page.evalJs(`Promise.allSettled(document.querySelector(${JSON.stringify(selector)}).getAnimations().map((animation) => animation.finished))`);

test('phone shell: top bar and bottom bar have 0 targets under 44 px and no text under 12 px', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 390 });
  await page.evalJs('window.dispatchEvent(new CustomEvent("app:counts", { detail: { problems: 3, videos: 120, inbox: 2 } }))');
  assert.deepEqual(JSON.parse(await page.evalJs(smallTargets('.topbar, .bottomnav'))), []);
  const text = JSON.parse(await page.evalJs(smallestText('.topbar, .bottomnav')));
  assert.ok(text.min >= MIN_TEXT_PX, `smallest text ${text.min}px in ${text.who}`);
});

test('phone shell: no sideways overflow on Today, Videos and Stats, with the badges on', { skip: shellSkip, timeout: 180_000 }, async () => {
  const page = await boot();
  for (const hash of ['#/today', '#/videos', '#/stats']) {
    await page.open(hash, { width: 390 });
    await page.evalJs('window.dispatchEvent(new CustomEvent("app:counts", { detail: { problems: 99, videos: 120, inbox: 5 } }))');
    const o = await page.evalJs(`JSON.stringify(${overflow})`);
    const { scroll, width } = JSON.parse(o);
    assert.ok(scroll <= width, `${hash}: scrollWidth ${scroll} > ${width}`);
  }
});

test('phone shell: the More sheet, the command bar and the keys sheet meet the same gates', { skip: shellSkip, timeout: 180_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 390 });

  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet]"))');
  await settleDialog(page, 'dialog.pp-dialog[open]');
  assert.deepEqual(JSON.parse(await page.evalJs(smallTargets('dialog.pp-dialog'))), [], 'More sheet targets (links, theme, keyboard help, close)');
  assert.ok(JSON.parse(await page.evalJs(smallestText('dialog.pp-dialog'))).min >= MIN_TEXT_PX, 'More sheet text');
  await page.press('Escape');
  await page.wait('!document.querySelector("[data-more-sheet]")');

  await page.evalJs('document.querySelector(".topbar [data-action=cmd]").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  await settleDialog(page, 'dialog.pp-cmd[open]');
  assert.deepEqual(JSON.parse(await page.evalJs(smallTargets('dialog.pp-cmd'))), [], 'command bar targets');
  assert.ok(JSON.parse(await page.evalJs(smallestText('dialog.pp-cmd'))).min >= MIN_TEXT_PX, 'command bar text');
  const o1 = JSON.parse(await page.evalJs(`JSON.stringify(${overflow})`));
  assert.ok(o1.scroll <= o1.width, 'no overflow with the command bar open');
  await page.press('Escape');
  await page.wait('!document.querySelector("dialog.pp-cmd[open]")');

  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet]"))');
  await page.evalJs('document.querySelector("[data-more-sheet] [data-action=keys]").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-keys[open]"))');
  await settleDialog(page, 'dialog.pp-keys[open]');
  assert.deepEqual(JSON.parse(await page.evalJs(smallTargets('dialog.pp-keys'))), [], 'keys sheet targets');
  assert.ok(JSON.parse(await page.evalJs(smallestText('dialog.pp-keys'))).min >= MIN_TEXT_PX, 'keys sheet text');
  const o2 = JSON.parse(await page.evalJs(`JSON.stringify(${overflow})`));
  assert.ok(o2.scroll <= o2.width, 'no overflow with the keys sheet open');
});
