// A change he left in Edit after the video was made, in a real browser with the app's own server: Check names it, Approve asks once (mouse and keys), "Make
// it again" makes the new version, and Home and Videos say it. First in the owner's window (1280 x 580), then 1440 x 900 and a phone. Every recording and
// video is made up and drawn here; the test plays the worker (v5-making-browser-data.mjs). Pictures only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { currentVersion, getItem } from '../src/content/store.js';
import { openDatabase } from '../src/db/database.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { EDIT_WAITS as W } from '../public/v5/strings/en.edit-waits.js';
import { answer, click, skip as noBrowser, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { recorded, worker } from './v5-making-browser-data.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: the worker is played by this test

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const [HIS, TALL, PHONE] = [[1280, 580], [1440, 900], [390, 844]];
const change = (db, id, volumeDb) => commandEditorDraft(db, id, getEditorDraft(db, id).rev, { type: 'music.set', volumeDb });

async function prepare(db) {
  const work = worker(db);
  const ids = {};
  for (const [key, title] of Object.entries({ again: 'How I plan my whole week on one page', asIs: 'Three things that must happen', later: 'What I really do in a month' })) {
    ids[key] = await recorded(db, title);
    applyEditorDraft(db, getSettings(db), ids[key], getEditorDraft(db, ids[key]).rev, { make: 'full' });
    await work.all();
  }
  for (const id of [ids.again, ids.asIs]) change(db, id, -14);
  return { ids };
}

test('a change that waits in Edit is said where he approves', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  const { ids } = seed;
  const db = openDatabase(paths.db);
  t.after(() => db.close());
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const there = "document.querySelector('.rw') !== null && document.querySelector('.review-video')?.readyState >= 1";
  const approvals = (id) => db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved'", id).n;
  const active = () => evalJs("Object.keys(document.activeElement?.dataset ?? {}).join()");
  const boxOf = (selector) => evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; })()`);

  const look = async (name, show = '') => {
    for (const size of [TALL, PHONE, HIS]) {
      await sized(size);
      await evalJs(show ? `document.querySelector(${JSON.stringify(show)}).scrollIntoView({ block: 'center' })` : 'scrollTo(0, 0)');
      await sleep(300);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
        fs.writeFileSync(path.join(SHOTS, `${name}-${size.join('x')}.jpg`), Buffer.from(image.data, 'base64'));
      }
      await page.guards(size[0]);
      if (size !== PHONE) continue;
      await sized([320, 700]);
      assert.ok(await evalJs('document.documentElement.scrollWidth') <= 320, `${name}: no sideways scroll at 320`);
    }
  };
  const tickAll = () => evalJs("document.querySelectorAll('.ap input[type=checkbox]:not(:checked)').length").then(async (n) => { for (let i = 0; i < n; i += 1) await evalJs("document.querySelector('.ap input[type=checkbox]:not(:checked)').click()"); });

  await t.test('Check: the sentence and its two ways stand beside the video in the first view, on a phone above it', async () => {
    await sized(HIS);
    await page.go(`#/review/${ids.asIs}`, there);
    assert.match(await textOf(page, '.rw'), new RegExp(`${W.title}\\s+${W.line}\\s+${W.again}\\s+${W.edit}`));
    const [slip, video] = [await boxOf('.rw'), await boxOf('.review-video')];
    assert.ok(slip.bottom <= HIS[1] && slip.left >= video.right, `beside the video, whole: ${JSON.stringify({ slip, video })}`);
    assert.deepEqual(await evalJs("[...document.querySelectorAll('#view .btn.k')].filter((b) => b.checkVisibility()).map((b) => b.innerText.trim())"), [W.again], 'one black button');
    await look('1-check');
    await sized(PHONE);
    await evalJs('scrollTo(0, 0)');
    assert.ok((await boxOf('.rw')).bottom <= (await boxOf('.review-video')).top, 'on a phone above the video');
    await sized(HIS);
  });

  await t.test('Home and Videos say it in the line of the video', async () => {
    await page.go('#/videos?tab=needs', "document.querySelector('.vgrid') !== null");
    const rowOf = (id) => evalJs(`document.querySelector('a[href="#/review/${id}"]').closest('li').innerText`);
    assert.ok((await rowOf(ids.asIs)).includes(W.chip));
    assert.ok(!(await rowOf(ids.later)).includes(W.chip));
    await look('2-videos', `a[href="#/review/${ids.asIs}"]`);
    await page.go('#/home', "document.querySelector('#now-h, .queue, .plines') !== null");
    await look('3-home');
  });

  await t.test('Approve asks once: the keys never land on a yes, Escape goes back, "Approve as it is" approves the old video', async () => {
    await page.go(`#/review/${ids.asIs}`, there);
    await tickAll();
    await evalJs("document.querySelector('[data-go]').focus()");
    await key('Enter', 'Enter', 13);
    await wait("document.querySelector('.ap-ask') !== null");
    assert.equal(await active(), 'q');
    const q = await boxOf('.ap-ask');
    assert.ok(q.top >= 0 && q.bottom <= HIS[1], `the whole question stands in the window: ${JSON.stringify(q)}`);
    await key('Enter', 'Enter', 13);
    assert.equal(approvals(ids.asIs), 0, 'a second Enter sends nothing');
    await look('4-question', '.ap-ask');
    await key('Escape', 'Escape', 27);
    await wait("document.querySelector('.ap-ask') === null");
    assert.equal(await active(), 'go');
    await key('Enter', 'Enter', 13);
    await wait("document.querySelector('.ap-ask') !== null");
    await key('Tab', 'Tab', 9);
    assert.equal(await active(), 'again');
    await key('Tab', 'Tab', 9);
    assert.equal(await active(), 'yes');
    await sleep(400);
    await key('Enter', 'Enter', 13);
    await wait("/Approved, version/.test(document.querySelector('.rv-head h2')?.innerText ?? '')");
    assert.deepEqual([approvals(ids.asIs), getItem(db, ids.asIs).state], [1, 'approved']);
    assert.ok((await textOf(page, '.rw')).includes(W.approved));
    await look('5-approved');
  });

  await t.test('he changes something in Edit while Check is open: the app asks before the OK, "Make it again first" makes the new version', async () => {
    await sized(HIS);
    await page.go(`#/review/${ids.later}`, "document.querySelector('.review-video')?.readyState >= 1");
    assert.equal(await evalJs("document.querySelector('.rw')"), null);
    await tickAll();
    change(db, ids.later, -16);
    await click(page, '[data-go]');
    await wait("document.querySelector('.ap-ask') !== null && document.querySelector('.rw') !== null");
    assert.equal(approvals(ids.later), 0);
    const before = currentVersion(db, ids.later).id;
    await answer(page, '[data-again]');
    await wait("document.querySelector('#mv-h') !== null");
    const now = currentVersion(db, ids.later);
    assert.notEqual(now.id, before);
    assert.equal(now.package.editSettings.music.volumeDb, -16, 'his change is in it');
    assert.equal(approvals(ids.later), 0);
  });

  await t.test('"Make it again" beside the video: the page goes on to the making, and the new video has nothing to say', async () => {
    await page.go(`#/review/${ids.again}`, there);
    await click(page, '[data-waits="go"]');
    await wait("document.querySelector('#mv-h') !== null");
    await worker(db).all();
    await page.go(`#/review/${ids.again}`, "document.querySelector('.review-video')?.readyState >= 1");
    assert.equal(await evalJs("document.querySelector('.rw')"), null);
    await page.guards(HIS[0]);
  });
});
