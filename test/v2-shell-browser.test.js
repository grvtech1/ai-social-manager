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

// Real-data preview of wave 4: at 1280 px the eighth tab ("Automations") was drawn on top of the "Stopped" pill. Eight tabs + search + New video + three buttons + the pill need
// about 1,340 px, so the tabs that do not fit go behind More below that width (not below 1280). At every width no tab may touch the pill or a button, and the page never scrolls sideways.
const BAR_OVERLAPS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const sys = document.querySelector('.tabbar [data-sys]');
  if (sys) { sys.hidden = false; sys.querySelector('[data-sys-text]').textContent = 'Stopped'; }
  window.dispatchEvent(new CustomEvent('app:counts', { detail: { problems: 7, videos: 46, inbox: 45, posts: 5 } })); // the badges of real data widen four tabs
  const tabs = [...document.querySelectorAll('.tabbar #tab-nav a, .tabbar #tab-nav button')].filter(vis);
  const rest = [...document.querySelectorAll('.tabbar [data-sys], .tabbar .searchbtn, .tabbar [data-action="newvideo"], .tabbar [data-action="keys"], .tabbar [data-action="theme"], .tabbar a[href="/?ui=3"], .tabbar .gear')].filter(vis);
  const hit = [];
  for (const t of tabs) for (const o of rest) {
    const a = t.getBoundingClientRect();
    const b = o.getBoundingClientRect();
    if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom && b.top < a.bottom) hit.push(t.dataset.nav + ' on ' + (o.dataset.action ?? (o.hasAttribute('data-sys') ? 'pill' : o.className)));
  }
  const last = tabs.at(-1)?.getBoundingClientRect().right ?? 0;
  const first = rest.map((o) => o.getBoundingClientRect().left).reduce((m, v) => Math.min(m, v), Infinity);
  return JSON.stringify({ hit, tabs: tabs.map((t) => t.dataset.nav), gap: Math.round(first - last), sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth });
})()`;

test('top bar: at 390, 900, 1100, 1279, 1280, 1343, 1344, 1366, 1440, 1536 and 1600 px no tab sits on the status pill or a button, there is a gap after the last tab, and the page never scrolls sideways', { skip: shellSkip, timeout: 300_000 }, async () => {
  const page = await boot();
  for (const width of [390, 900, 1100, 1279, 1280, 1343, 1344, 1366, 1440, 1536, 1600]) {
    await page.open('#/today', { width });
    await page.wait('Boolean(document.querySelector(".tabbar [data-sys]"))');
    const got = JSON.parse(await page.evalJs(BAR_OVERLAPS));
    assert.deepEqual(got.hit, [], `${width}: nothing overlaps (${got.tabs.join(', ')})`);
    if (got.tabs.length) assert.ok(got.gap >= 8, `${width}: ${got.gap} px between the last tab and the pill`); // (on a phone the tab bar is gone: the bottom bar has no pill beside it)
    assert.equal(got.sideways, false, `${width}: no sideways scroll`);
  }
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
  // the label of New video is hidden here: the button still has a name
  assert.equal(await page.evalJs('getComputedStyle(document.querySelector(".tabbar [data-action=newvideo] .nv-lbl")).display'), 'none');
  assert.equal(await page.evalJs('document.querySelector(".tabbar [data-action=newvideo]").getAttribute("aria-label")'), 'New video');
  assert.equal(await page.evalJs(`${shown('.tabbar [data-action=newvideo]')}.length`), 1, 'New video stays');
});

// The "New screens" text button is the widest part of the right side: it is drawn only from 1,536 px (at 1,440 it put the eighth tab on the pill), so below that the bar is as it was before the link.
test('page bar: the "New screens" button shows from 1536 px and not below (it would push the tabs onto the status pill)', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  for (const [width, count] of [[1600, 1], [1536, 1], [1535, 0], [1440, 0], [1366, 0], [1280, 0], [1100, 0], [900, 0]]) {
    await page.open('#/today', { width });
    assert.equal(await page.evalJs(`${shown('.tabbar a[href="/?ui=3"]')}.length`), count, `${width}: ${count ? 'shown' : 'hidden'}`);
  }
  await page.open('#/today', { width: 1536 });
  assert.equal(await page.evalJs('document.querySelector(\'.tabbar a[href="/?ui=3"]\').textContent.trim()'), 'New screens');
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
  // the pill is drawn once the status answers (as above for 1440): wait for it, then count, so two at once would still fail
  await page.wait(`${shown('[data-sys]')}.length > 0`);
  assert.equal(await page.evalJs(`${shown('[data-sys]')}.length`), 1);
});

test('More sheet on the phone: pages, current page marked, theme and keyboard help; Esc closes and focus returns', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/stats', { width: 390 });
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").focus()');
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet]"))');
  assert.equal(await page.evalJs('document.querySelectorAll("[data-more-sheet] a").length'), 5);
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
  assert.equal(await page.evalJs('document.querySelectorAll("dialog.pp-cmd [role=status]").length'), 1, 'one status line inside the sheet');
  await page.wait('/^\\d+ results?$/.test(document.querySelector("dialog.pp-cmd [role=status]").textContent)', 5_000);
  assert.equal(await page.evalJs('document.querySelector("dialog.pp-cmd").contains(document.querySelector("dialog.pp-cmd [role=status]"))'), true, 'the count is said inside the modal: the page region is inert behind it');
  await page.evalJs(`document.querySelector('.pp-cmd-opt[aria-selected="true"]')?.textContent`);
  await page.press('Enter');
  await page.wait(`location.hash === "#/videos/${page.item.id}"`);
  assert.equal(await page.evalJs('Boolean(document.querySelector("dialog.pp-cmd[open]"))'), false);
});

test('command bar: typing finds a single setting and links to that exact field; an empty query lists no fields', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  assert.equal(await page.evalJs('[...document.querySelectorAll(".pp-cmd-group")].some((e) => e.textContent === "Setting")'), false, 'no field list before typing');
  await page.type('posting time');
  await page.wait('[...document.querySelectorAll(".pp-cmd-opt")].some((e) => /posting time/i.test(e.textContent))', 10_000);
  assert.equal(await page.evalJs('[...document.querySelectorAll(".pp-cmd-group")].some((e) => e.textContent === "Setting")'), true, 'the field group is labelled');
  await page.evalJs('document.querySelector("dialog.pp-cmd").close()');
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
  // [open]: the first dialog's node is removed on its close event, which can still be pending when the second one opens, and the click must reach the open one
  await page.evalJs('document.querySelector("dialog.pp-cmd[open]").dispatchEvent(new MouseEvent("click", { bubbles: true }))');
  await page.wait('!document.querySelector("dialog.pp-cmd[open]")');
});

test('theme button cycles Auto to Dark and says so politely', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('localStorage.removeItem("theme"); document.documentElement.removeAttribute("data-theme")');
  await page.evalJs('document.querySelector(".tabbar [data-action=theme]").click()');
  assert.equal(await page.evalJs('document.documentElement.getAttribute("data-theme")'), 'dark');
  await page.wait('document.getElementById("announce-polite").textContent === "Theme: Dark"', 5_000);
  await page.evalJs('localStorage.removeItem("theme")');
});

test('More sheet is a real dialog: Tab and Shift+Tab never leave it, Esc closes, focus returns to More', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 390 });
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").focus()');
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-dialog[open] [data-more-sheet]"))');
  for (let i = 0; i < 14; i += 1) {
    await page.press('Tab');
    assert.equal(await page.evalJs('Boolean(document.activeElement.closest("dialog.pp-dialog"))'), true, `Tab ${i + 1} stays inside the sheet`);
  }
  await page.press('Tab', { shift: true });
  assert.equal(await page.evalJs('Boolean(document.activeElement.closest("dialog.pp-dialog"))'), true);
  await page.press('Escape');
  await page.wait('!document.querySelector("dialog.pp-dialog[open]")');
  assert.equal(await page.evalJs('document.activeElement.dataset.nav'), 'more-p');
});

test('More sheet theme button: the new theme is said from a status line inside the sheet', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 390 });
  await page.evalJs('localStorage.removeItem("theme"); document.documentElement.removeAttribute("data-theme")');
  await page.evalJs('document.querySelector("#bottom-nav [data-shell=more]").click()');
  await page.wait('Boolean(document.querySelector("[data-more-sheet] [data-shell=theme]"))');
  await page.evalJs('document.querySelector("[data-more-sheet] [data-shell=theme]").click()');
  await page.wait('document.querySelector("[data-more-sheet] [role=status]").textContent === "Theme: Dark"', 5_000);
  await page.evalJs('localStorage.removeItem("theme"); document.documentElement.removeAttribute("data-theme")');
});

test('keys sheet: the scrolling table is a named region reachable by Tab; Tab does not go from Close to Close', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 900 });
  await page.evalJs('document.querySelector(".tabbar [data-action=keys]").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-keys[open]"))');
  assert.equal(await page.evalJs('document.querySelector(".pp-keys-scroll").getAttribute("role")'), 'region');
  assert.equal(await page.evalJs('document.querySelector(".pp-keys-scroll").getAttribute("aria-labelledby")'), 'pp-keys-title');
  const seen = [];
  for (let i = 0; i < 6; i += 1) {
    await page.press('Tab');
    seen.push(await page.evalJs('document.activeElement.className || document.activeElement.tagName'));
  }
  assert.ok(seen.includes('pp-keys-scroll'), `the table region took focus: ${seen}`);
  assert.ok(new Set(seen).size >= 3, `more than one stop: ${seen}`);
});

test('command bar: choosing the page you are already on closes it and puts focus back on the opener', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").focus(); document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  await page.type('today');
  await page.wait('[...document.querySelectorAll(".pp-cmd-opt")].some((e) => e.textContent === "Today")', 5_000);
  await page.press('Enter');
  await page.wait('!document.querySelector("dialog.pp-cmd[open]")');
  await page.wait('document.activeElement.classList.contains("searchbtn")', 5_000);
});

test('command bar: groups are labelled groups inside the listbox; the arrow keys change attributes only', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await page.open('#/today', { width: 1440 });
  await page.evalJs('document.querySelector(".tabbar .searchbtn").click()');
  await page.wait('Boolean(document.querySelector("dialog.pp-cmd[open]"))');
  assert.ok(await page.evalJs('document.querySelectorAll("#pp-cmd-list [role=group][aria-labelledby]").length') >= 3);
  assert.equal(await page.evalJs('document.querySelectorAll("#pp-cmd-list [role=presentation]").length'), 0);
  assert.equal(await page.evalJs('document.querySelector(".pp-cmd-input").getAttribute("aria-describedby")'), 'pp-cmd-hint');
  await page.evalJs('window.__optionNode = document.getElementById("pp-cmd-o-1")');
  await page.press('ArrowDown');
  assert.equal(await page.evalJs('window.__optionNode === document.getElementById("pp-cmd-o-1")'), true, 'the option element is the same one: the list was not redrawn');
  assert.equal(await page.evalJs('document.getElementById("pp-cmd-o-1").getAttribute("aria-selected")'), 'true');
});
