// R4-V2 P3-B3 browser test (integration worktree, run by the merge captain): the global keys with real key events.
// Ctrl+K opens the command bar and Esc closes it; "/" and "?" open the bar and the keys sheet; G then a letter changes page;
// no key fires while typing in a field or while a dialog is open. The logic itself is covered in test/v2-keys.test.js.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-keys-browser.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootShell, shellSkip } from './v2-shell-browser-util.mjs';

let booting = null;
const boot = () => (booting ??= bootShell());
test.after(async () => { if (booting) await (await booting).close(); });

const cmdOpen = 'Boolean(document.querySelector("dialog.pp-cmd[open]"))';
const keysOpen = 'Boolean(document.querySelector("dialog.pp-keys[open]"))';
const hash = 'location.hash';
// N opens the New video sheet (public/v2/ui/new-video-chooser.js); its first choice asks which script, and "Write a new script" goes to Ideas
const chooserOpen = 'Boolean(document.querySelector("dialog[open] [data-chooser-target]"))';
async function newVideoToIdeas(page) {
  await page.wait(chooserOpen);
  await page.evalJs('document.querySelector("dialog[open] [data-chooser-target=recording]").click(); document.querySelector("dialog[open] [data-go-ideas]").click()');
  await page.wait(`${hash} === "#/ideas"`);
  await page.wait('!document.querySelector("dialog[open]")');
}

async function fresh(page) {
  await page.open('#/today');
  await page.evalJs('document.activeElement && document.activeElement.blur()');
}

test('Ctrl+K opens the command bar with the input focused; Esc closes it and focus goes back', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.evalJs('document.querySelector(".tabbar .searchbtn").focus()');
  await page.press('k', { ctrl: true });
  await page.wait(cmdOpen);
  assert.equal(await page.evalJs('document.activeElement.classList.contains("pp-cmd-input")'), true, 'the input has focus');
  assert.equal(await page.evalJs('document.activeElement.getAttribute("role")'), 'combobox');
  await page.press('Escape');
  await page.wait(`!${cmdOpen}`);
  assert.equal(await page.evalJs('document.activeElement.classList.contains("searchbtn")'), true, 'focus returned to the opener');
});

test('"/" opens the command bar and "?" opens the keys sheet with every row', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.press('/');
  await page.wait(cmdOpen);
  await page.press('Escape');
  await page.wait(`!${cmdOpen}`);
  // the closed sheet takes its node away (and gives the focus back) on its close event, which headless Chrome can deliver a moment after [open] goes: until then the
  // focus is still in its input and "?" would be typed there, so wait for the node to be gone, as a person waits for the sheet to leave
  await page.wait('!document.querySelector("dialog.pp-cmd")');
  await page.press('?', { shift: true });
  await page.wait(keysOpen);
  assert.equal(await page.evalJs('document.querySelectorAll("dialog.pp-keys tbody tr").length'), 19, 'only the keys that do something today: wave 2 binds the 10 global rows, J / K, the 5 triage keys, the tabs row and Esc');
  assert.equal(await page.evalJs('document.querySelector("dialog.pp-keys").getAttribute("aria-labelledby")'), 'pp-keys-title');
  await page.press('Escape');
  await page.wait(`!${keysOpen}`);
});

test('G then V / D / I / S changes page; N opens the New video sheet and its first row goes to Ideas', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  for (const [k, expected] of [['v', '#/videos'], ['d', '#/ideas'], ['i', '#/inbox'], ['s', '#/stats'], ['t', '#/today']]) {
    await page.press('g');
    await page.press(k);
    await page.wait(`${hash} === ${JSON.stringify(expected)}`);
  }
  await page.press('n');
  await newVideoToIdeas(page);
});

test('no key fires while typing in a field', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.evalJs('(() => { const i = document.createElement("input"); i.id = "probe"; i.type = "text"; document.body.append(i); i.focus(); return true; })()');
  const before = await page.evalJs(hash);
  for (const [k, o] of [['n', {}], ['/', {}], ['?', { shift: true }], ['k', { ctrl: true }], ['g', {}], ['v', {}]]) await page.press(k, o);
  await page.sleep(400);
  assert.equal(await page.evalJs(cmdOpen), false);
  assert.equal(await page.evalJs(keysOpen), false);
  assert.equal(await page.evalJs(chooserOpen), false, 'N typed in a field does not open the New video sheet');
  assert.equal(await page.evalJs(hash), before, 'no page change');
  assert.equal(await page.evalJs('document.getElementById("probe").value'), 'n/?gv', 'the keys were typed, not used as shortcuts');
});

test('no global key fires while the keys sheet is open', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.press('?', { shift: true });
  await page.wait(keysOpen);
  const before = await page.evalJs(hash);
  await page.press('g');
  await page.press('v');
  await page.press('n');
  await page.sleep(300);
  assert.equal(await page.evalJs(hash), before);
  assert.equal(await page.evalJs(chooserOpen), false, 'N over the keys sheet does not open the New video sheet');
  await page.press('Escape');
  await page.wait(`!${keysOpen}`);
});

test('the buttons name their single keys (aria-keyshortcuts); the tabs carry none', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  const shortcuts = await page.evalJs('JSON.stringify(Object.fromEntries([...document.querySelectorAll("[aria-keyshortcuts]")].map((e) => [e.dataset.action || e.dataset.nav, e.getAttribute("aria-keyshortcuts")])))');
  const map = JSON.parse(shortcuts);
  assert.equal(map.cmd, 'Control+K');
  assert.equal(map.newvideo, 'N');
  assert.equal(map.keys, '?');
  // ARIA reads "G T" as G or T, so the G-then-letter keys are in the keys sheet only
  for (const k of ['today', 'videos', 'ideas', 'inbox', 'stats']) assert.equal(map[k], undefined, `no aria-keyshortcuts on the ${k} tab`);
});

test('nothing fires over the v1 teleprompter or a data-keys="off" page', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.evalJs('(() => { const d = document.createElement("div"); d.className = "prompter"; d.id = "probe-prompter"; document.body.append(d); return true; })()');
  const before = await page.evalJs(hash);
  await page.press('n');
  await page.press('k', { ctrl: true });
  await page.sleep(300);
  assert.equal(await page.evalJs(hash), before);
  assert.equal(await page.evalJs(cmdOpen), false);
  assert.equal(await page.evalJs(chooserOpen), false, 'N over the teleprompter does not open the New video sheet');
  await page.evalJs('document.getElementById("probe-prompter").remove()');
  await page.evalJs('document.body.setAttribute("data-keys", "off")');
  await page.press('n');
  await page.sleep(300);
  assert.equal(await page.evalJs(hash), before);
  assert.equal(await page.evalJs(chooserOpen), false, 'N on a data-keys="off" page does not open the New video sheet');
  await page.evalJs('document.body.removeAttribute("data-keys")');
});

test('single-key shortcuts can be turned off in the keys sheet; Ctrl+K and Esc still work; the command bar turns them back on', { skip: shellSkip, timeout: 180_000 }, async () => {
  const page = await boot();
  await fresh(page);
  await page.evalJs('localStorage.removeItem("pp-single-keys")');
  await page.press('?', { shift: true });
  await page.wait(keysOpen);
  assert.equal(await page.evalJs('document.querySelector("dialog.pp-keys [data-single-keys]").checked'), true, 'on by default');
  await page.evalJs('document.querySelector("dialog.pp-keys [data-single-keys]").click()');
  await page.wait('document.querySelector("dialog.pp-keys [role=status]").textContent === "Single-key shortcuts are off"', 5_000);
  assert.equal(await page.evalJs('localStorage.getItem("pp-single-keys")'), '0');
  assert.equal(await page.evalJs('document.documentElement.dataset.singleKeys'), 'off');
  await page.press('Escape');
  await page.wait(`!${keysOpen}`);
  await page.evalJs('document.activeElement && document.activeElement.blur()');
  const before = await page.evalJs(hash);
  await page.press('n');
  await page.press('g');
  await page.press('v');
  await page.press('?', { shift: true });
  await page.sleep(300);
  assert.equal(await page.evalJs(hash), before, 'N and G V do nothing');
  assert.equal(await page.evalJs(chooserOpen), false, 'N does not open the New video sheet');
  assert.equal(await page.evalJs(keysOpen), false, '? does nothing');
  await page.press('k', { ctrl: true });
  await page.wait(cmdOpen);
  await page.wait('[...document.querySelectorAll(".pp-cmd-opt")].some((e) => e.textContent === "Turn single-key shortcuts on")', 5_000);
  await page.type('shortcuts on');
  await page.press('Enter');
  await page.wait(`!${cmdOpen}`);
  await page.wait('document.getElementById("announce-polite").textContent === "Single-key shortcuts are on"', 5_000);
  assert.equal(await page.evalJs('localStorage.getItem("pp-single-keys")'), null);
  await page.press('n');
  await newVideoToIdeas(page);
});
