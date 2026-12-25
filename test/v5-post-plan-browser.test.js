// UI3 step 5b (F14, D7): the folded decisions and the bar of the Post screen, in a real browser on the seeded throw-away server
// (test/v5-ui3-browser-kit.mjs). Covers 1280 and 390 px: all four decisions in one line each, the bar in view without scrolling, Change by mouse
// and keyboard, the focus, a field that gets the focus is not under the bar, the loading sentence, and Try again after a failed read.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-post-plan-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves post-plan-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, focused, intercept, errorJson, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';
import { LOADING } from '../public/v5/strings/en.loading.js';

const DRAWN = 'document.querySelector("#post-go") !== null';
const OPEN_ROWS = '[...document.querySelectorAll(".pr-body:not([hidden])")].map((e) => e.id)';
const inView = (page, selector) => page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.top >= -1 && r.bottom <= innerHeight + 1; })()`);

test('Post: folded decisions in a real browser', { skip, timeout: 240_000 }, async (t) => {
  // a video that is ready: nothing needs him, so all four rows can be folded (a row that needs him stays open, plan.model.js)
  const { seed, page, shot } = await startKit(t, { prepare: async (db) => ({ postId: await seedPostVideo(db) }) });
  const id = seed.postId;
  const open = async (width) => { await page.size(width); await page.go(`#/post/${id}`, DRAWN); };

  for (const width of [1280, 390]) {
    await t.test(`${width}: what goes out, where and when are clear at a glance, and the button is in view`, async () => {
      await open(width);
      await page.guards(width);
      assert.deepEqual(await page.evalJs(OPEN_ROWS), [], 'all folded');
      assert.equal(await count(page, '.pr-row [data-plan]'), 4);
      for (const h of await page.evalJs('[...document.querySelectorAll(".pr-row [data-plan]")].map((e) => e.getBoundingClientRect().height)')) assert.ok(h >= (width < 600 ? 44 : 40), `Change is ${h} px`);
      assert.equal(await inView(page, '#p-go'), true, 'the bar is in view before any scrolling');
      assert.match(await textOf(page, '#post-line'), /^(Goes to |Choose where)/);
      await shot(`post-plan-folded-${width}`);
    });

    await t.test(`${width}: Change opens one decision at a time, the focus stays on it, and the fields are not under the bar`, async () => {
      await open(width);
      for (const [key, body] of [['when', 'pb-when'], ['caption', 'pb-caption'], ['cover', 'pb-cover'], ['where', 'pb-where']]) {
        await click(page, `[data-plan="${key}"]`);
        assert.deepEqual(await page.evalJs(OPEN_ROWS), [body]);
        assert.equal(await focused(page), `button[data-plan=${key}]`);
        await page.guards(width);
        await shot(`post-plan-${key}-${width}`);
      }
      await click(page, '[data-plan="caption"]');
      await page.key('Tab', 'Tab', 9);
      await page.evalJs('document.querySelector("#cap-tags").focus()');
      const field = await rectOf(page, '#cap-tags');
      const bar = await rectOf(page, '#p-go');
      assert.ok(field.y + field.h <= bar.y + 1 || field.y >= bar.y + bar.h, `the field ${JSON.stringify(field)} is clear of the bar ${JSON.stringify(bar)}`);
      assert.deepEqual(page.writes(), [], 'looking at the decisions sends nothing');
    });
  }

  await t.test('the keyboard: Enter opens and closes a decision', async () => {
    await open(1280);
    await page.evalJs('document.querySelector("[data-plan=when]").focus()');
    await page.key('Enter', 'Enter', 13);
    assert.deepEqual(await page.evalJs(OPEN_ROWS), ['pb-when']);
    await click(page, '[data-when="now"]');
    assert.match(await textOf(page, '#post-line'), / now\.$/);
    await page.evalJs('document.querySelector("[data-plan=when]").focus()');
    await page.key('Enter', 'Enter', 13);
    assert.deepEqual(await page.evalJs(OPEN_ROWS), []);
  });

  await t.test('while it loads it says so; a failed read has Try again', async () => {
    await page.size(390);
    let answer = 'hold';
    const net = await intercept(page, `*/api/content/${id}`, (r) => (r.method === 'GET' ? answer : null));
    await page.go(`#/post/${id}`, 'document.querySelector("#p-load .p-load") !== null');
    assert.equal(await textOf(page, '.p-load'), LOADING.post);
    assert.equal(await page.evalJs('document.querySelector("#p-where").offsetParent'), null, 'no empty boxes meanwhile');
    await shot('post-plan-loading-390');
    answer = null;
    await net.release(errorJson(500, 'failed', 'no'));
    await page.wait('document.querySelector("[data-reload]") !== null');
    await shot('post-plan-failed-390');
    await click(page, '[data-reload]');
    await page.wait(DRAWN);
    await net.off();
  });
});
