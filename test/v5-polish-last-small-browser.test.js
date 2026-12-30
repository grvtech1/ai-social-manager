// The three small rows in a real browser: how many setup steps are done (row 16.7), today's brief in a sheet (rows 1.11, 14.5) and
// Alt 1 to 4 (row 1.6). Scratch database, made-up data; pictures saved when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { newId, nowIso } from '../src/core/util.js';
import { settingsFor } from './helpers.js';
import { click, intercept, okJson, startKit, textOf } from './v5-ui3-browser-kit.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const HOME = 'document.querySelector("#preflight .band-row") !== null';

test('setup steps done, today’s brief, the four keys', { skip, timeout: 600_000 }, async (t) => {
  const prepare = (db) => {
    settingsFor(db, { brand: { name: 'Demo Channel', handles: { youtube: '@demo_channel' } } });
    db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, score, label, demand_json, evidence_ids_json, origin, expires_at, created_at, updated_at)
      VALUES (?, 'Three free tools that write subtitles', 'news', 'ai-news', 'evergreen', 'candidate', 70, 'editorial_recommendation', '{}', '[]', 'research', NULL, ?, ?)`, newId('top'), nowIso(), nowIso());
    return {};
  };
  const { page, shot } = await startKit(t, { prepare });
  const open = async (width) => { await page.size(width); await page.go('#/home', HOME); };
  const sideways = () => page.evalJs('document.documentElement.scrollWidth > innerWidth');
  const alt = async (n) => {
    for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: String(n), code: `Digit${n}`, windowsVirtualKeyCode: 48 + n, modifiers: 1 });
  };
  const at = () => page.evalJs('location.hash.split("?")[0]');

  await t.test('the head of the setup list says how many of the six are done', async () => {
    // release 11: a line of his own is given (a test machine has only a technician's lines, which leave no chip to press)
    const checks = await intercept(page, '*/api/preflight*', () => okJson({ checks: [{ id: 'disk', level: 'warn', message: 'Free space is low (made up)', fix: 'Free some space.' }] }));
    for (const width of [1440, 1280, 390]) {
      await open(width);
      await click(page, 'a[href="#preflight"]');
      await page.wait('document.querySelector("#preflight .band-done") !== null');
      // with lines of his own the list has that one number, and names the steps that are missing: each is a way to its place
      assert.match(await textOf(page, '#preflight .band-done'), /^Not set up yet:\s*YouTube\s*Instagram\s*Facebook\s*Phone$/);
      const steps = await page.evalJs('[...document.querySelectorAll("#preflight .band-done a")].map((a) => [a.getAttribute("href"), a.getBoundingClientRect().height >= 44])');
      assert.deepEqual(steps, ['youtube', 'instagram', 'facebook', 'phone'].map((f) => [`#/settings/accounts?field=${f}`, true]));
      assert.equal(await sideways(), false);
      await shot(`home-setup-${width}`);
    }
    await checks.off();
  });

  await t.test('the brief opens from the search, its links go to this look, Close and Escape take it away', async () => {
    for (const width of [1440, 390]) {
      await open(width);
      await alt(2); // a known place to come back to
      await page.wait('location.hash === "#/videos"');
      if (width === 390) await click(page, '.search');
      else await click(page, '#search');
      await page.send('Input.insertText', { text: 'brief' });
      await page.wait('document.querySelector(".find-list .find-line") !== null');
      const line = await page.evalJs('[...document.querySelectorAll(".find-line")].find((l) => l.querySelector(".find-name").textContent === "Today’s brief")?.id ?? null');
      assert.ok(line, 'the brief is in the list');
      await click(page, `#${line}`);
      await page.wait('document.querySelector("dialog.brief li") !== null');
      assert.equal(await at(), '#/videos', 'the sheet stands over the screen he was on');
      assert.match(await textOf(page, '#brief-h'), /^Today’s brief, \d{1,2} [A-Z][a-z]{2}/);
      assert.match(await textOf(page, 'dialog.brief'), /Three free tools that write subtitles[\s\S]*Open Ideas/);
      assert.deepEqual(await page.evalJs('[...document.querySelectorAll("dialog.brief a, dialog.brief button")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => `${e.textContent} ${e.getBoundingClientRect().height}`)'), [], `presses at ${width}`);
      assert.equal(await sideways(), false);
      assert.equal(await page.evalJs('document.activeElement?.hasAttribute("data-brief-close")'), true, 'the keyboard stands on Close');
      await shot(`brief-${width}`);
      await page.evalJs('document.querySelector("dialog.brief").scrollTop = 1e6');
      assert.equal(await page.evalJs('(() => { const s = document.querySelector("dialog.brief").getBoundingClientRect(); const c = document.querySelector("[data-brief-close]").getBoundingClientRect(); return c.top >= s.top && c.bottom <= s.bottom; })()'), true, 'Close stays in sight at the end of the brief');
      await page.send('Page.captureScreenshot', { format: 'png' }).then((i) => process.env.ASM_SHOTS_DIR && fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `brief-end-${width}.png`), Buffer.from(i.data, 'base64')));
      await alt(1);
      await sleep(300);
      assert.equal(await at(), '#/videos', 'no key walks away from under a sheet');
      await click(page, '[data-brief-close]');
      await page.wait('document.querySelector("dialog.brief") === null');
    }
    await page.go('#/settings/rules?field=notifications.dailyBrief', 'document.querySelector("[data-brief]") !== null');
    await sleep(600);
    await shot('brief-from-settings-390');
    await click(page, '[data-brief]');
    await page.wait('document.querySelector("dialog.brief li") !== null');
    await page.key('Escape', 'Escape', 27);
    await page.wait('document.querySelector("dialog.brief") === null');
    await click(page, '[data-brief]');
    await page.wait('document.querySelector("dialog.brief a") !== null');
    await click(page, 'dialog.brief a[href="#/ideas"]');
    await page.wait('location.hash === "#/ideas" && document.querySelector("dialog.brief") === null');
  });

  await t.test('Alt 1 to 5 go to the five places, and the tabs say their keys', async () => {
    await open(1440);
    for (const [n, hash] of [[2, '#/videos'], [3, '#/pictures'], [4, '#/results'], [5, '#/settings'], [1, '#/home']]) {
      await alt(n);
      await page.wait(`location.hash.split("?")[0].startsWith("${hash}")`);
    }
    assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".nav a")].map((a) => a.title)'), ['Alt 1', 'Alt 2', 'Alt 3', 'Alt 4', 'Alt 5']);
    await click(page, '#search');
    await page.send('Input.insertText', { text: 'keys' });
    await page.wait('document.querySelector("#find-keys").innerText.includes("Alt 1, 2, 3, 4")');
    await shot('find-keys-1440');
  });

  await t.test('with something not saved in Settings the key asks the usual question first', async () => {
    await page.size(1440);
    await page.go('#/settings/rules', 'document.querySelector("#set-notifications-dailyBrief") !== null');
    await page.evalJs('window.__asked = []; window.confirm = (words) => { window.__asked.push(words); return false; };');
    await click(page, '#set-notifications-dailyBrief');
    await alt(1);
    await sleep(500);
    assert.equal(await page.evalJs('window.__asked.length'), 1, 'asked once');
    assert.match(await at(), /^#\/settings/, 'and staying stays');
  });
});
