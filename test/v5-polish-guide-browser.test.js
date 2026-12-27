// A short guide in Picture posts (row 11.6): the kind is chosen on the new page, one press asks for it, and the guide the (made-up)
// AI wrote opens. Without the design tools there is no choice. Scratch database; pictures saved when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { updateSettings } from '../src/core/settings.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { getImagePost } from '../src/imageposts/store.js';
import { settingsFor } from './helpers.js';
import { GUIDE } from './imageposts-guide-helpers.js';
import { click, startKit, textOf } from './v5-ui3-browser-kit.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const READY = 'document.querySelector(".pic-new .pic-bar") !== null';
const MAKE = '[data-new="make"]';
const secrets = { has: () => false, get: async () => null };

test('Picture posts: a short guide is chosen, asked for once and opens', { skip, timeout: 600_000 }, async (t) => {
  const prepare = (db) => { settingsFor(db, { imagePosts: { designTools: true } }); return {}; };
  const { page, shot } = await startKit(t, { prepare });
  const checked = () => page.evalJs('document.querySelector("input[name=pic-shape]:checked")?.value ?? null');
  const small = () => page.evalJs('[...document.querySelectorAll(".pic-shape")].filter((el) => el.getBoundingClientRect().height < 44).length');
  const open = async (width) => { await page.size(width); await page.evalJs('localStorage.clear()').catch(() => {}); await page.go('#/pictures/new', READY); };

  for (const width of [1440, 1280, 390]) {
    await open(width);
    assert.equal(await checked(), 'carousel', 'the first stays chosen');
    assert.equal(await small(), 0);
    await shot(`guide-several-${width}`);
    await click(page, '.pic-shape:has(input[value="guide"])');
    await page.wait('document.querySelector("#pn-look").innerText.includes("classic")');
    assert.equal(await checked(), 'guide');
    await click(page, '.pic-src-daily .pic-pick');
    await page.wait(`!document.querySelector('${MAKE}').disabled`);
    assert.equal(await page.evalJs('document.querySelectorAll(".pic-new .btn.y, .pic-new .btn.k").length'), 1, 'one main button');
    assert.equal(await page.evalJs('document.documentElement.scrollWidth > innerWidth'), false, `no sideways scroll at ${width}`);
    await shot(`guide-chosen-${width}`);
    await page.guards(width);
  }
  assert.deepEqual(page.writes(), [], 'choosing sends nothing');

  // One press. The server of this test has no worker: the job's own work is done here, with a made-up answer of the AI.
  await open(1440);
  await click(page, '.pic-shape:has(input[value="guide"])');
  await click(page, '.pic-src-daily .pic-pick');
  await sleep(600);
  await click(page, MAKE);
  await page.wait('/^#\\/pictures\\/(?!new)/.test(location.hash)');
  const id = (await page.evalJs('location.hash')).split('/')[2];
  const db = openDatabase(paths.db);
  t.after(() => { try { db.close(); } catch { /* closed */ } });
  const callAi = async () => ({ data: { title: GUIDE.title, slides: GUIDE.slides, caption: GUIDE.caption, hashtags: GUIDE.hashtags, guide: true }, provider: 'fake', model: 'fake', usd: 0 });
  const made = await makeImagePost({ db, secrets, settings: settingsFor(db), postId: id, rewrite: true, shape: 'guide', callAi, aiReady: true });
  assert.equal(made.slides, 6, JSON.stringify(made));
  assert.equal(getImagePost(db, id).spec.guide, true);
  await page.wait('!!document.querySelector(".pic-img") && !!document.querySelector(\'[data-pic="approve"]\')', 30_000);
  await page.wait('[...document.querySelectorAll("img.pic-img")].every((i) => i.complete && i.naturalWidth > 0)', 30_000);
  // The job the press queued has no worker here: say it is done, so the picture shows the guide after it was drawn.
  db.run("UPDATE jobs SET status = 'succeeded' WHERE status IN ('queued', 'running')");
  await page.wait('!document.querySelector("#view").textContent.includes("Drawing your post")', 30_000);
  await shot('guide-opened-1440');

  // Without the design tools the server takes no kind, so none is offered.
  updateSettings(db, { imagePosts: { designTools: false } }, 'test');
  await open(1440);
  assert.equal(await checked(), null);
  assert.doesNotMatch(await textOf(page, '.pic-new'), /short guide/i);
  await shot('guide-off-1440');
});
