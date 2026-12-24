// UI3 step 5b (F15, D7): Review, in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs): the video stays in view while he
// goes down the checks (beside them at 1280, a strip at the top at 390 that never covers the check with the focus), and the loading sentence.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-review-stay-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves review-stay-<state>-<width>.png (the window as he sees it, not the whole page).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, intercept, sleep, textOf, rectOf } from './v5-ui3-browser-kit.mjs';
import { LOADING } from '../public/v5/strings/en.loading.js';

const READY = 'document.querySelector(".review-video") !== null && document.querySelectorAll("#rv-slot-0 input[type=checkbox]").length > 0';

test('Review: the video stays in view', { skip, timeout: 180_000 }, async (t) => {
  const { seed, page } = await startKit(t);
  const id = seed.review.camera.open;
  /** The window only: a sticky or fixed part shows its place there. */
  const shot = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };

  for (const width of [1280, 390]) {
    await t.test(`${width}: at the last check the video is still in view, and the check is not under it`, async () => {
      await page.size(width);
      await page.go(`#/review/${id}`, READY);
      await shot(`review-stay-top-${width}`);
      const before = await page.evalJs('document.documentElement.scrollHeight');
      await page.evalJs('(() => { const all = document.querySelectorAll("#rv-slot-0 input[type=checkbox]"); all[all.length - 1].focus(); })()');
      await sleep(400);
      const video = await rectOf(page, '.review-video');
      assert.ok(video.y + video.h > 60 && video.y < (width < 600 ? 844 : 900) - 60, `the video is in view: ${JSON.stringify(video)}`);
      const free = await page.evalJs('(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && (top === e || top.closest("label")?.contains(e)); })()');
      assert.equal(free, true, 'the check with the focus is seen and can be pressed');
      if (width < 600) assert.ok(Math.abs(await page.evalJs('document.documentElement.scrollHeight') - before) <= 2, 'the page does not jump when the strip appears');
      await page.guards(width);
      await shot(`review-stay-checks-${width}`);
      await page.evalJs('scrollTo(0, 0)');
      await sleep(400);
      assert.equal(await page.evalJs('document.querySelector(".is-docked") !== null'), false, 'back at the top the video is in its own place');
    });
  }

  await t.test('while it loads it says so', async () => {
    const net = await intercept(page, `*/api/content/${id}*`, () => 'hold');
    await page.go(`#/review/${id}`, 'document.querySelector(".rv-load") !== null');
    assert.equal(await textOf(page, '.rv-load'), LOADING.review);
    await shot('review-stay-loading-390');
    await net.release();
    await net.off();
    await page.wait('document.querySelector(".review-video") !== null');
  });
});
