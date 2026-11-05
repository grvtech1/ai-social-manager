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
  await page.press('?', { shift: true });
  await page.wait(keysOpen);
  assert.ok(await page.evalJs('document.querySelectorAll("dialog.pp-keys tbody tr").length') >= 15);
  assert.equal(await page.evalJs('document.querySelector("dialog.pp-keys").getAttribute("aria-labelledby")'), 'pp-keys-title');
  await page.press('Escape');
  await page.wait(`!${keysOpen}`);
});

test('G then V / D / I / S changes page; N starts a video (Ideas until the New video sheet exists)', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  for (const [k, expected] of [['v', '#/videos'], ['d', '#/ideas'], ['i', '#/inbox'], ['s', '#/stats'], ['t', '#/today']]) {
    await page.press('g');
    await page.press(k);
    await page.wait(`${hash} === ${JSON.stringify(expected)}`);
  }
  await page.press('n');
  await page.wait(`${hash} === "#/ideas"`);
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
  await page.press('Escape');
  await page.wait(`!${keysOpen}`);
});

test('the buttons name their keys (aria-keyshortcuts) and the tabs name the G keys', { skip: shellSkip, timeout: 120_000 }, async () => {
  const page = await boot();
  await fresh(page);
  const shortcuts = await page.evalJs('JSON.stringify(Object.fromEntries([...document.querySelectorAll("[aria-keyshortcuts]")].map((e) => [e.dataset.action || e.dataset.nav, e.getAttribute("aria-keyshortcuts")])))');
  const map = JSON.parse(shortcuts);
  assert.equal(map.cmd, 'Control+K');
  assert.equal(map.newvideo, 'N');
  assert.equal(map.keys, '?');
  assert.equal(map.today, 'G T');
  assert.equal(map.videos, 'G V');
  assert.equal(map.stats, 'G S');
});
