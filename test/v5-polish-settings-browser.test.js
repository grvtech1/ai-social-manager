// Settings in a real browser, on made-up data only (a scratch database, a test server without a worker and without a network, never the live app): the page
// as it opens, the search, an open section with a change that waits, and a sign-in that ended, at 1440, 1280 and 390 px. Then the two colours and the first edit. Nothing is ever saved here.
// Screenshots (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { settingsFor } from './helpers.js';
import { click, count, focused, intercept, okJson, rectOf, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { GROUP_IDS } from '../public/v5/features/settings/settings.model.js';

const WIDTHS = [1440, 1280, 390];
const DAY = 86_400_000;
const account = (over = {}) => ({ status: 'connected', account_name: 'Demo channel', clientConfigured: true, appConfigured: true, token_expires_at: new Date(Date.now() + 40 * DAY).toISOString(), details: {}, ...over });
const OPS = { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } }, worker: { running: true, current: null, health: { ok: true } } };

const prepare = async (db) => {
  settingsFor(db, { publishing: { mode: 'export_only', platforms: ['youtube', 'instagram'], postTimes: { youtube: '18:30' } }, production: { voice: { provider: 'kokoro' }, sfx: { enabled: true } }, ai: { provider: 'gemini', gemini: { model: 'gemini-4-hydrogen', freeTier: true } } });
  return {};
};

test('Settings: the search and the six notes, one open sheet, the bar only for a change, and a sign-in that ended', { skip, timeout: 420_000 }, async (t) => {
  const { page, shot } = await startKit(t, { prepare });
  const { evalJs: js, wait, send } = page;
  let accounts = { youtube: account(), instagram: account(), facebook: account({ status: 'disconnected', account_name: null, token_expires_at: null }) };
  let secrets = null; // the server's own answer (no key is saved) until a part says other
  const net = await intercept(page, '*/api/*', ({ method, url }) => {
    if (method !== 'GET') return undefined;
    const at = new URL(url).pathname;
    if (at === '/api/accounts') return okJson(accounts);
    if (at === '/api/ai/models' && secrets) return okJson({ models: [{ id: 'gemini-4-hydrogen', price: { freeTier: true } }], source: 'live', keySet: true });
    if (at === '/api/secrets' && secrets) return okJson(secrets);
    return at === '/api/ops' ? okJson(OPS) : undefined;
  });
  t.after(() => net.off());
  /** What he sees without scrolling (a picture of the window), and the whole page when `whole` is asked for. */
  const shoot = async (name, { whole = false } = {}) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    if (whole) { await shot(`${name}-whole`); return; }
    await sleep(300);
    fs.mkdirSync(dir, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const seen = (selector) => js(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top < innerHeight && r.bottom > 0; }).length`);
  /** Words that are wider than the box they stand in, on the whole page. */
  const cut = () => js('[...document.querySelectorAll(".set-page button, .set-page a, .set-page b, .set-page h2, .set-page h3, .set-page .set-in")].filter((e) => e.offsetParent && !e.matches(".set-live, select, input") && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== "inline").map((e) => e.textContent.trim().slice(0, 40))');
  const start = async () => { await page.go('#/settings', 'document.querySelector(".set-memo") && document.querySelector("#set-now").textContent'); await js('scrollTo(0, 0)'); };

  for (const width of WIDTHS) {
    const phone = width < 600;
    await t.test(`the page as it opens at ${width}`, async () => {
      await page.size(width);
      await start();
      assert.equal(await textOf(page, '#set-now'), 'Nothing is stopped, and your sign-ins work.');
      const notes = await js('[...document.querySelectorAll(".set-memo b")].map((b) => b.textContent)');
      assert.deepEqual(notes.slice(0, 4), ['6:30 pm', 'I post by hand, the app makes the files', 'YouTube, Instagram', 'Kokoro, free, on this laptop']);
      assert.ok(await seen('.set-memo') >= (phone ? 4 : 6), 'the notes are in the first view');
      assert.equal(await seen('.btn.k'), 0, 'nothing to press in black: he came to look for something');
      assert.equal(await count(page, '.set-panel:not([hidden])'), 0);
      assert.ok((await rectOf(page, '#set-find-in')).h >= 48);
      assert.deepEqual(await cut(), []);
      await page.guards(width);
      await shoot(`settings-open-${width}`);
      await shoot(`settings-open-${width}`, { whole: true });
    });

    await t.test(`the search at ${width}: results with their place, an old name, and nothing found`, async () => {
      await start();
      await click(page, '#set-find-in');
      await type(page, 'captions');
      await wait('document.querySelectorAll("#set-find-out .set-hit").length > 3');
      await shoot(`settings-search-${width}`);
      await js('document.querySelector("#set-find-in").select()');
      await type(page, 'personalization');
      await wait('document.querySelector(\'[data-find="part:group:section-personal"]\')');
      await js('document.querySelector("#set-find-in").select()');
      await type(page, 'zebra');
      await wait('document.querySelector(".set-find-none")');
      await shoot(`settings-search-none-${width}`);
      await page.guards(width);
    });

    await t.test(`a section with a change at ${width}: the bar comes, one black button, and goes when it is undone`, async () => {
      await start();
      await click(page, '.set-go[data-go="brand"]');
      await wait('!document.querySelector("#set-p-brand").hidden');
      assert.equal(await count(page, '.set-savebar'), 0, 'no bar before a change');
      await js('scrollTo(0, 0)');
      await shoot(`settings-section-${width}`);
      await shoot(`settings-section-${width}`, { whole: true });
      if (phone) {
        assert.match(await focused(page), /h2#set-g-brand/);
        assert.equal(await seen('.set-go'), 0, 'the drawer is behind the sheet');
      }
      for (const at of ['production.editorCards', 'production.motion']) {
        const flip = `[data-path="${at}"] [role="switch"], [data-path="${at}"] select`;
        await js(`(() => { const e = document.querySelector(${JSON.stringify(flip)}); if (!e) throw new Error('${at}'); if (e.matches('select')) { e.selectedIndex = (e.selectedIndex + 1) % e.options.length; e.dispatchEvent(new Event('change', { bubbles: true })); } else e.click(); })()`);
      }
      assert.match(await textOf(page, '.set-savebar'), /2 changes not saved/);
      assert.equal(await seen('.btn.k'), 1, 'Save is the one black button');
      assert.equal(await js('getComputedStyle(document.querySelector(".set-keys")).display !== "none"'), !phone, 'the keys are named only where there is a keyboard');
      assert.deepEqual(await cut(), []);
      await page.guards(width);
      await js('scrollTo(0, 0)');
      await shoot(`settings-change-${width}`);
      await click(page, '[data-act="discard"]');
      await wait('!document.querySelector(".set-savebar")');
      // The line of caption follows a number he types, before it is saved.
      const sample = () => js('document.querySelector("[data-caption-sample]").textContent');
      const before = await sample();
      const box = '[data-path="production.captions.maxWordsPerChunk"] input';
      await js(`document.querySelector('${box}').scrollIntoView({ block: 'center' })`);
      await click(page, box);
      await js(`document.querySelector('${box}').select()`);
      await type(page, '4');
      await wait(`document.querySelector("[data-caption-sample]").textContent !== ${JSON.stringify(before)}`);
      await click(page, '[data-act="discard"]');
      await wait(`!document.querySelector(".set-savebar") && document.querySelector("[data-caption-sample]").textContent === ${JSON.stringify(before)}`);
      await click(page, phone ? '.set-up' : '.set-go[data-go=""]');
      assert.equal(await js('document.querySelector("#set-start").hidden'), false);
      if (phone) assert.match(await focused(page), /button/);
    });

    await t.test(`a sign-in that ended at ${width}: the first line names it and leads to it`, async () => {
      const well = accounts;
      accounts = { ...accounts, instagram: account({ status: 'expired' }) };
      try {
        await start();
        assert.match(await textOf(page, '#set-now'), /^Instagram needs you to sign in again\./);
        await shoot(`settings-signin-line-${width}`);
        await click(page, '#set-now [data-find]');
        await wait('document.querySelector("#acc-instagram") && !document.querySelector("#set-p-accounts").hidden');
        await sleep(400);
        await shoot(`settings-signin-${width}`);
        assert.ok(await seen('.btn.k') <= 1);
        await page.guards(width);
      } finally { accounts = well; }
    });
  }

  for (const width of [1440, 390]) {
    await t.test(`the two colours at ${width}: both pictures follow a colour before Save, and go back with it`, async () => {
      await page.size(width);
      await page.go('#/settings/brand', '!document.querySelector("#set-p-brand").hidden && document.querySelectorAll("[data-colour-sample] svg").length === 2');
      await js('document.querySelector("[data-colour-sample]").closest(".set-card, section, details").scrollIntoView({ block: "start" })');
      assert.deepEqual(await js('[...document.querySelectorAll("input[type=color]")].map((e) => e.closest("[data-path]").dataset.path)'), ['brand.colors.accent', 'brand.colors.primary'], 'only colours that something draws with');
      const drawn = (hex) => js(`[...document.querySelectorAll("[data-colour-sample] svg")].map((e) => e.outerHTML.includes("${hex}"))`);
      const pick = (path, hex) => js(`(() => { const e = document.querySelector('[data-path="${path}"] input'); e.value = "${hex}"; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      const slot = await rectOf(page, '[data-colour-sample]');
      assert.ok(slot.h > 120, 'the pictures can be seen');
      await page.guards(width);
      await shoot(`colours-${width}`);
      await pick('brand.colors.accent', '#ff7a1a');
      await wait('document.querySelector("[data-colour-sample]").innerHTML.includes("#ff7a1a")');
      assert.deepEqual(await drawn('#ff7a1a'), [true, true], 'the highlight colour is in both');
      await pick('brand.colors.primary', '#0a8f5b');
      await wait('document.querySelector("[data-colour-sample]").innerHTML.includes("#0a8f5b")');
      assert.deepEqual(await drawn('#0a8f5b'), [false, true], 'the second colour is only in the picture post');
      assert.match(await textOf(page, '.set-savebar'), /2 changes not saved/);
      await page.guards(width);
      await shoot(`colours-changed-${width}`);
      await click(page, '[data-act="discard"]');
      await wait('!document.querySelector("[data-colour-sample]").innerHTML.includes("#ff7a1a")');
    });

    await t.test(`First edit at ${width}: found by a word he knows, the newest take by default, and who reads his words`, async () => {
      const reader = () => textOf(page, '[data-reader]');
      const at = '[data-path="aiEdit.firstEdit"]';
      await page.size(width);
      await start();
      await click(page, '#set-find-in');
      await type(page, 'takes');
      await wait('document.querySelector(\'#set-find-out [data-find*="aiEdit.firstEdit"]\')');
      await click(page, '#set-find-out [data-find*="aiEdit.firstEdit"]');
      await wait('!document.querySelector("#set-p-voice").hidden && document.querySelector("[data-reader]").textContent');
      assert.equal(await js(`document.querySelector('${at} input[type="radio"]:checked').value`), 'newest');
      await wait(`document.querySelector("[data-reader]").textContent === ${JSON.stringify(W.reader.none)}`);
      secrets = [{ name: 'gemini_api_key', configured: true }];
      try {
        await page.go('#/settings', 'document.querySelector("#set-start") && !document.querySelector("#set-start").hidden');
        await page.go('#/settings/voice', `document.querySelector("[data-reader]")?.textContent === ${JSON.stringify(W.reader.google)}`);
        await js(`document.querySelector('${at}').scrollIntoView({ block: 'center' })`);
        assert.equal(await reader(), W.reader.google);
        assert.deepEqual(await cut(), []);
        await page.guards(width);
        await shoot(`first-edit-${width}`);
      } finally { secrets = null; }
    });
  }

  for (const width of WIDTHS) {
    const phone = width < 600;
    await t.test(`AI at ${width}: one question with one answer, the rest behind More options, and a link opens it`, async () => {
      await page.size(width);
      await start();
      await page.go('#/settings/ai', 'document.querySelector("#ai-answer")?.dataset.tone === "warn"');
      assert.match(await textOf(page, '#ai-answer'), /^No AI can write a script now: none of the free AIs has a key\. Open the AI keys$/);
      await page.guards(width);
      await shoot(`ai-nokey-${width}`);
      secrets = [{ name: 'gemini_api_key', configured: true }];
      try {
        await start();
        await page.go('#/settings/ai', '/its key works/.test(document.querySelector("#ai-answer")?.textContent)');
        assert.equal(await textOf(page, '#ai-answer'), 'Gemini 4 Hydrogen writes your scripts. It is free, and its key works.');
        assert.equal(await js('[...document.querySelectorAll("#set-p-ai h3")].filter((e) => e.checkVisibility()).map((e) => e.textContent).join()'), 'Main AI');
        assert.deepEqual(await cut(), []);
        await page.guards(width);
        await shoot(`ai-${width}`);
        await shoot(`ai-${width}`, { whole: true });
        await click(page, '#ai-more > summary');
        assert.match(await textOf(page, '#ai-sw-suggest-reader'), /^Google's free AI reads your request, the words kept in this edit, .*never the picture or the sound\.$/);
        assert.deepEqual(await cut(), []);
        await page.guards(width);
        await shoot(`ai-more-${width}`);
        await shoot(`ai-more-${width}`, { whole: true });
        for (const [field, at] of [['aiEdit.proposals', '#ai-sw-suggest'], ['ai.taskProviders.script', '[data-path="ai.taskProviders.script"] select'], ['budget.dailyUsd', '[data-path="budget.dailyUsd"] input']]) {
          await start();
          await page.go(`#/settings/ai?field=${field}`, `document.querySelector(${JSON.stringify(at)}) && document.activeElement === document.querySelector(${JSON.stringify(at)})`);
          assert.equal(await js('document.querySelector("#ai-more").open'), true, field);
        }
        await shoot(`ai-link-${width}`);
      } finally { secrets = null; }
    });

    await t.test(`a change that waits, seen from a section that works at once, ${width}`, async () => {
      await start();
      await click(page, '.set-go[data-go="brand"]');
      await js('document.querySelector(\'[data-path="production.editorCards"] [role="switch"]\').click()');
      await wait('document.querySelector(".set-savebar")');
      await click(page, phone ? '.set-up' : '.set-go[data-go=""]');
      await wait('!document.querySelector("#set-start").hidden');
      await click(page, '.set-go[data-go="accounts"]');
      await wait('document.querySelector(".set-elsewhere")');
      assert.equal(await count(page, '.set-savebar'), 0);
      await page.guards(width);
      await js('document.querySelector(".set-elsewhere").scrollIntoView({ block: "end" })');
      await shoot(`elsewhere-${width}`);
      await click(page, '.set-elsewhere button');
      await wait('!document.querySelector("#set-p-brand").hidden && document.querySelector(".set-savebar")');
      await click(page, '[data-act="discard"]');
      await wait('!document.querySelector(".set-savebar")');
    });
  }

  await t.test('a phone: Back goes from a section to the list and then out of Settings; a wide window adds no step', async () => {
    await page.size(390);
    await page.go('#/videos', 'location.hash === "#/videos" && document.readyState === "complete" && document.querySelector("main h1")'); // before the page has loaded, a new address replaces the step instead of adding one
    const steps = await js('history.length');
    await js('location.hash = "#/settings"'); // a step inside the app: the helper's own go() puts an empty page in between
    await wait('document.querySelector(".set-memo") && document.querySelector("#set-now").textContent');
    assert.equal(await js('history.length'), Math.min(steps + 1, 50), 'Settings is a step of its own');
    await click(page, '.set-go[data-go="voice"]');
    await wait('!document.querySelector("#set-p-voice").hidden');
    assert.equal(await js('location.hash'), '#/settings');
    await js('history.back()');
    await wait('!document.querySelector("#set-start").hidden && document.querySelector("#set-p-voice").hidden');
    assert.match(await focused(page), /button/, 'on the card he came from');
    await click(page, '.set-go[data-go="rules"]');
    await click(page, '.set-up');
    await wait('!document.querySelector("#set-start").hidden');
    await js('history.back()');
    await wait('location.hash === "#/videos"');
    await page.size(1440);
    await start();
    const wide = await js('history.length');
    await click(page, '.set-go[data-go="voice"]');
    assert.equal(await js('history.length'), wide);
  });

  await t.test('every section opens, fits and has at most one black button in its first view; Kaggle says what it needs', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      for (const id of GROUP_IDS.filter((g) => g !== 'operations')) {
        await page.go(`#/settings/${id}`, `document.querySelector("#set-p-${id}") && !document.querySelector("#set-p-${id}").hidden`);
        await sleep(400);
        await js('scrollTo(0, 0)');
        assert.equal(await textOf(page, `#set-g-${id}`), W.groups[id]);
        assert.ok(await seen('.btn.k') <= 1, `${id} at ${width}: ${await js('[...document.querySelectorAll(".btn.k")].map((b) => b.textContent).join(", ")')}`);
        assert.deepEqual(await cut(), [], `${id} at ${width}`);
        await page.guards(width);
        await shoot(`section-${id}-${width}`);
      }
    }
    await page.size(1440);
    await page.go('#/settings/system', 'document.querySelector("[data-need=kaggle]:not([hidden])")');
    assert.match(await textOf(page, '[data-need="kaggle"]'), /needs a Kaggle token, and none is saved\. Add it/);
    await click(page, '[data-need="kaggle"] [data-find]');
    await wait('!document.querySelector("#set-p-accounts").hidden');
  });

  await t.test('by keyboard: from the search into a note, and through the drawer', async () => {
    await page.size(1280);
    await start();
    await js('document.querySelector("#set-find-in").focus()');
    await page.key('Tab', 'Tab', 9);
    assert.match(await focused(page), /button/);
    assert.equal(await js('document.activeElement.className'), 'set-go');
    await page.key('Tab', 'Tab', 9);
    assert.equal(await js('document.activeElement.dataset.go'), 'brand');
    await page.key('Enter', 'Enter', 13);
    await wait('!document.querySelector("#set-p-brand").hidden');
    assert.equal(await js('document.activeElement.dataset.go'), 'brand', 'on a wide screen he stays in the drawer');
  });

  assert.deepEqual(page.writes(), [], 'nothing was written');
});
