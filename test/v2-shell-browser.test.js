// R4-V2 P3-B3 browser test (integration worktree, run by the merge captain): the shell parts in a real page.
// Tabs at each width (8 / 5 + More / 4 + More / bottom bar), the page bar order, count badges, the system pill, the More sheet,
// and the command bar (combobox, arrows, Enter, 400 ms count, Tab stays inside). Needs the app.js wiring of the P3-B3 report.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-shell-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootShell, shellSkip } from './v2-shell-browser-util.mjs';

let booting = null;
const boot = () => (booting ??= bootShell());
test.after(async () => { if (booting) await (await booting).close(); });

const shown = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; })`;
const visibleNavKeys = (sel) => `JSON.stringify(${shown(sel)}.map((e) => e.dataset.nav))`;

test('tabs by width: 8 tabs at 1440, 5 + More at 1100, 4 + More at 900, the bottom bar at 390', { skip: shellSkip, timeout: 180_000 }, async () => {
  const page = await boot();
  const tabs = '.tabbar #tab-nav a, .tabbar #tab-nav button';
  await page.open('#/today', { width: 1440 });
  assert.deepEqual(JSON.parse(await page.evalJs(visibleNavKeys(tabs))), ['today', 'videos', 'ideas', 'inbox', 'calendar', 'posts', 'stats', 'automations']);
  await page.open('#/today', { width: 1100 });
  assert.deepEqual(JSON.parse(await page.evalJs(visibleNavKeys(tabs))), ['today', 'videos', 'ideas', 'inbox', 'calendar', 'more']);
  await page.open('#/today', { width: 900 });
  assert.deepEqual(JSON.parse(await page.evalJs(visibleNavKeys(tabs))), ['today', 'videos', 'ideas', 'inbox', 'more']);
  await page.open('#/today', { width: 390 });
  assert.equal(await page.evalJs(`${shown('.tabbar')}.length`), 0, 'the tab bar is gone');
  assert.deepEqual(JSON.parse(await page.evalJs(visibleNavKeys('#bottom-nav a, #bottom-nav button'))), ['today', 'videos', 'ideas', 'inbox', 'more-p']);
});

test('one visible Main nav; the open page is aria-current; a page behind More marks More', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/videos', { width: 1440 });
  assert.equal(await page.evalJs(`${shown('nav[aria-label="Main"]')}.length`), 1);
  assert.equal(await page.evalJs('document.querySelector("#tab-nav [aria-current=page]").dataset.nav'), 'videos');
  await page.open('#/settings/system', { width: 1100 });
  assert.equal(await page.evalJs('document.querySelector("#tab-nav .nav-more").getAttribute("aria-current")'), 'page');
});

test('page bar: pill, search, New video, keys, theme, Settings are drawn left to right in DOM order', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  const lefts = JSON.parse(await page.evalJs('JSON.stringify(["[data-sys]", ".searchbtn", "[data-action=newvideo]", "[data-action=keys]", "[data-action=theme]", ".gear"].map((s) => document.querySelector(".tabbar " + s).getBoundingClientRect().left))'));
  assert.deepEqual([...lefts].sort((a, b) => a - b), lefts, `left edges ${lefts}`);
  assert.ok(lefts.every((x) => x > 0));
  await page.open('#/today', { width: 1100 });
  assert.equal(await page.evalJs(`${shown('.tabbar [data-action=keys], .tabbar [data-action=theme]')}.length`), 2, 'keys and theme show from 64rem (1024 px)');
  await page.open('#/today', { width: 900 });
  assert.equal(await page.evalJs(`${shown('.tabbar [data-action=keys], .tabbar [data-action=theme]')}.length`), 0, 'keys and theme hide below 64rem (1024 px)');
  assert.equal(await page.evalJs(`${shown('.tabbar [data-action=newvideo]')}.length`), 1, 'New video stays');
});

test('count badges: shown with words from the app:counts event, hidden at 0', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('window.dispatchEvent(new CustomEvent("app:counts", { detail: { problems: 3, videos: 12, inbox: 0 } }))');
  const badge = (k) => `(() => { const e = document.querySelector('#tab-nav [data-count="${k}"]'); return JSON.stringify({ hidden: e.hidden, text: e.textContent, label: e.getAttribute('aria-label') }); })()`;
  assert.deepEqual(JSON.parse(await page.evalJs(badge('problems'))), { hidden: false, text: '3', label: '3 problems on Today' });
  assert.deepEqual(JSON.parse(await page.evalJs(badge('videos'))), { hidden: false, text: '12', label: '12 videos need you' });
  assert.equal(JSON.parse(await page.evalJs(badge('inbox'))).hidden, true);
});

test('system pill: a word, a link to Automations, one visible per width', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.wait('document.querySelector(".tabbar [data-sys]") && !document.querySelector(".tabbar [data-sys]").hidden');
  assert.match(await page.evalJs('document.querySelector(".tabbar [data-sys]").textContent'), /Running|Paused|Stopped/);
  assert.equal(await page.evalJs('document.querySelector(".tabbar [data-sys]").getAttribute("href")'), '#/automations');
  await page.open('#/today', { width: 390 });
  assert.equal(await page.evalJs(`${shown('[data-sys]')}.length`), 1);
});

test('More sheet on the phone: pages, current page marked, theme and keyboard help; Esc closes and focus returns', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/stats', { width: 390 });
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").focus()');
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet]"))');
  assert.equal(await page.evalJs('document.querySelectorAll("[data-more-sheet] a").length'), 6);
  assert.equal(await page.evalJs('document.querySelector("[data-more-sheet] a[aria-current=page]").getAttribute("href")'), '#/stats');
  assert.ok(await page.evalJs('Boolean(document.querySelector("[data-more-sheet] [data-action=keys]"))'));
  await page.press('Escape');
  await page.wait('!document.querySelector("[data-more-sheet]")');
  assert.equal(await page.evalJs('document.activeElement.dataset.nav'), 'more-p');
});

test('Keyboard help in the More sheet closes the sheet and opens the keys sheet', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 390 });
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet]"))');
  await page.evalJs('document.querySelector("[data-more-sheet] [data-action=keys]").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-keys[open]"))');
  assert.equal(await page.evalJs('Boolean(document.querySelector("[data-more-sheet]"))'), false);
});

test('command bar: empty query shows Do and Go to; typing finds the video; arrows move; Enter opens it', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  const groups = await page.evalJs('JSON.stringify([...document.querySelectorAll(".pp-cmd-group")].map((e) => e.textContent))');
  assert.deepEqual(JSON.parse(groups).slice(0, 2), ['Do', 'Go to']);
  const input = 'document.querySelector(".pp-cmd-input")';
  assert.equal(await page.evalJs(`${input}.getAttribute("aria-controls")`), 'pp-cmd-list');
  assert.equal(await page.evalJs('document.querySelector("#pp-cmd-list").getAttribute("role")'), 'listbox');
  // Arrows: the first option is active when the bar opens; ArrowDown goes to the next one (and wraps from the last to the first).
  await page.type('video'); // New video, Videos and the fixture video: three options
  await page.wait('document.querySelectorAll(".pp-cmd-opt").length >= 3', 10_000);
  const active = `${input}.getAttribute("aria-activedescendant")`;
  assert.equal(await page.evalJs(active), 'pp-cmd-o-0');
  await page.press('ArrowDown');
  assert.equal(await page.evalJs(active), 'pp-cmd-o-1', 'ArrowDown moved to the next option');
  await page.press('ArrowUp');
  assert.equal(await page.evalJs(active), 'pp-cmd-o-0', 'ArrowUp moved back');
  await page.press('ArrowUp');
  assert.equal(await page.evalJs(active), `pp-cmd-o-${(await page.evalJs('document.querySelectorAll(".pp-cmd-opt").length')) - 1}`, 'ArrowUp from the first wraps to the last');
  await page.evalJs(`${input}.select()`);
  await page.type('shell test');
  await page.wait('[...document.querySelectorAll(".pp-cmd-opt")].some((e) => e.textContent === "Shell test video")', 10_000);
  await page.sleep(700);
  assert.match(await page.evalJs('document.getElementById("announce-polite").textContent'), /^\d+ results?$/, 'the count is announced politely after 400 ms');
  await page.evalJs(`document.querySelector('.pp-cmd-opt[aria-selected="true"]')?.textContent`);
  await page.press('Enter');
  await page.wait(`location.hash === "#/videos/${page.item.id}"`);
  assert.equal(await page.evalJs('Boolean(document.querySelector("dialog.pp-cmd[open]"))'), false);
});

test('command bar: Tab and Shift+Tab stay inside the dialog; the page behind is not reachable', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  for (let i = 0; i < 6; i += 1) {
    await page.press('Tab');
    assert.equal(await page.evalJs('Boolean(document.activeElement.closest("dialog.pp-cmd"))'), true, `Tab ${i + 1} stays inside`);
  }
  await page.press('Tab', { shift: true });
  assert.equal(await page.evalJs('Boolean(document.activeElement.closest("dialog.pp-cmd"))'), true);
});

test('command bar: the Close button and a click outside both close it', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  await page.evalJs('document.querySelector("dialog.pp-cmd [data-close]").click()');
  await page.wait('!document.querySelector("dialog.pp-cmd[open]")');
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  await page.evalJs('document.querySelector("dialog.pp-cmd").dispatchEvent(new MouseEvent("click", { bubbles: true }))');
  await page.wait('!document.querySelector("dialog.pp-cmd[open]")');
});

test('theme button cycles Auto to Dark and says so politely', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('localStorage.removeItem("theme"); document.documentElement.removeAttribute("data-theme")');
  await page.evalJs('document.querySelector(".tabbar [data-action=theme]").click()');
  assert.equal(await page.evalJs('document.documentElement.getAttribute("data-theme")'), 'dark');
  assert.equal(await page.evalJs('document.getElementById("announce-polite").textContent'), 'Theme: Dark');
  await page.evalJs('localStorage.removeItem("theme")');
});
