// Check answers in one minute, in a real browser with the app's own server: can he post it, what is wrong, where, and what to press. First in the
// owner's window (1280 x 580), then 1440 x 900 and a phone. Every recording, video and check here is made up; the test plays the worker
// (v5-making-browser-data.mjs). Pictures only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { nowIso } from '../src/core/util.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { openDatabase } from '../src/db/database.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { click, errorJson, intercept, rewrite, skip as noBrowser, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { recorded, worker } from './v5-making-browser-data.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: the worker is played by this test

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const [HIS, TALL, PHONE] = [[1280, 580], [1440, 900], [390, 844]];

const row = ([id, status, detail]) => ({ id, group: 'Craft', label: '', status, detail, fix: null });
const PASSED = ['video.format', 'video.faststart', 'video.size', 'audio.loudness', 'captions.match', 'hook.title_words', 'privacy.text', 'metadata.limits'].map((id) => row([id, 'pass', 'Made up']));
const MINE = [row(['creator.visuals', 'manual', 'Made up'])];
const NOT_MEASURED = row(['recording.quality', 'skipped', 'Not measured: the light on your face, how loud you recorded.']);
// What the walk found, with made-up words.
const WALK = [
  ['effects.missing', 'warn', 'Your stamp "28 SEPT" at 9.4 s is not in the video: another effect already lays the picture on the desk here.'],
  ['captions.face_clearance', 'warn', 'Captions stand over your face for 4.3 s: 3.2 s to 5.1 s; 12 s to 14.4 s.'],
  ['captions.gaps', 'warn', 'No caption while a voice is heard: 17.0 s to 19.2 s.'],
  ['recording.unheard', 'warn', '2 parts of what you said have no words (14 s), so they are not in the video.'],
  ['critic.word_ends', 'warn', 'Speech runs right up to the cut at 6.20 s (190 ms).'],
  ['hook.length', 'warn', 'Your first sentence takes 5.8 s (22 words), and the first 3 s decide who stays.'],
  ['content.cta', 'warn', 'You do not ask for anything at the end.'],
].map(row);

async function prepare(db) {
  const work = worker(db);
  const apply = async (id) => { applyEditorDraft(db, getSettings(db), id, getEditorDraft(db, id).rev, { make: 'full' }); await work.all(); };
  const command = (id, body) => commandEditorDraft(db, id, getEditorDraft(db, id).rev, body);
  const checks = (id, list) => db.run('UPDATE qc_reports SET checks_json = ? WHERE content_id = ?', JSON.stringify(list), id);
  const ids = {};
  for (const [key, title] of Object.entries({ walk: 'How I plan my whole week on one page', clean: 'Three things that must happen', stopped: 'What I really do in a month', making: 'My week goes into a box' })) {
    ids[key] = await recorded(db, title);
    await apply(ids[key]);
  }
  // the second version of the first video: one sentence less, one caption hidden
  const kept = getEditorDraft(db, ids.walk).project.package.takePlan.lines.filter((l) => l.status === 'kept');
  command(ids.walk, { type: 'line.decision', lineId: kept[3].id, decision: 'drop' });
  command(ids.walk, { type: 'caption.line', lineId: kept[1].id, hide: true });
  await apply(ids.walk);
  checks(ids.walk, [...WALK, NOT_MEASURED, ...MINE, ...PASSED]);
  checks(ids.clean, [NOT_MEASURED, ...MINE, ...PASSED]);
  checks(ids.stopped, [row(['video.duration', 'fail', '184.2s is outside 3–180s (Instagram API minimum 3s; YouTube Shorts up to 3 minutes).']), WALK[4], ...MINE, ...PASSED]);
  command(ids.clean, { type: 'music.set', volumeDb: -14 }); // a change that waits, for the question before it is made again
  return { ids };
}

test('Check says in one minute if he can post it, what is wrong, where, and what to press', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  const { ids } = seed;
  const db = openDatabase(paths.db);
  t.after(() => db.close());
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const open = async (id) => { await sized(HIS); await page.go(`#/review/${id}`, "document.querySelector('.rv-verdict') !== null && document.querySelector('.review-video')?.readyState >= 1"); };
  const bottomOf = (selector) => evalJs(`Math.round(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().bottom)`);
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

  await t.test('seven things to look at: the answer, the first one and its reason stand in his window, beside the video', async () => {
    await open(ids.walk);
    assert.equal(await textOf(page, '.rv-verdict'), '7 things to look at');
    assert.ok(await bottomOf('.rv-problems li') <= HIS[1], 'the first line with its reason is in the first view');
    assert.equal(await textOf(page, '[data-check="effects.missing"] .rv-reason'), 'Your stamp "28 SEPT" at 0:09 is not in the video: another effect already lays the picture on the desk here.');
    assert.match(await textOf(page, '.rv-news'), /^New since version \d+: 1 sentence less, 1 caption changed\.$/);
    assert.match(await textOf(page, '.rv-quiet'), /^Look for yourself Not measured: /);
    const black = await evalJs("[...document.querySelectorAll('.rv-problems .btn.k')].length");
    assert.equal(black, 0, 'the ways are white buttons: the black one is Approve');
    await look('1-look');
    await look('2-list', '[data-check="critic.word_ends"]');
  });

  await t.test('a time plays the video there, and "Open it in Edit" opens the sentence that is said then', async () => {
    await click(page, '[data-check="critic.word_ends"] [data-play]');
    await wait("document.querySelector('.review-video').currentTime >= 4");
    await click(page, '[data-check="effects.missing"] a.btn');
    await wait("location.hash.includes('at=9.4') && document.querySelector('.ln.focus') !== null");
    await look('3-edit');
  });

  await t.test('nothing wrong: "Ready to post" (without the change that waits), and his own look still comes first', async () => {
    await open(ids.clean);
    assert.equal(await textOf(page, '.rv-verdict'), 'Ready to post, without your last change');
    assert.equal(await evalJs("document.querySelector('.rv-problems')"), null);
    assert.ok(await evalJs("document.querySelectorAll('.ap-box input').length") >= 1);
    await look('4-ready');
  });

  await t.test('one thing stops it: it stands first and Approve is not to be pressed', async () => {
    await open(ids.stopped);
    assert.equal(await textOf(page, '.rv-verdict'), '1 thing stops it, 1 more to look at');
    assert.equal(await evalJs("document.querySelector('.rv-problems li').dataset.check"), 'video.duration');
    assert.equal(await textOf(page, '[data-check="video.duration"] a.btn'), 'Open it in Edit', 'what stops it has a way to put it right');
    await look('5-stopped');
  });

  await t.test('"Make it again" while the app posts by itself: the question, the safe button has the focus', async () => {
    const auto = await rewrite(page, '*/api/settings*', ({ settings: s, ...more }) => ({ ...more, settings: { ...s, publishing: { ...s.publishing, mode: 'auto', auto: { ...s.publishing?.auto, enabled: true } } } }));
    await open(ids.clean);
    await click(page, '[data-waits="go"]');
    await wait("document.querySelector('.rw .confirm') !== null");
    assert.equal(await evalJs('document.activeElement.dataset.waits'), 'no');
    await look('6-may-post', '.rw .confirm');
    await key('Escape', 'Escape', 27);
    await wait("document.querySelector('.rw .confirm') === null");
    await auto.off();
  });

  await t.test('a job that stopped once says when it goes on; the app started again: the page says what to do, counts no more, and goes on by itself', async () => {
    commandEditorDraft(db, ids.making, getEditorDraft(db, ids.making).rev, { type: 'music.set', volumeDb: -16 });
    applyEditorDraft(db, getSettings(db), ids.making, getEditorDraft(db, ids.making).rev, { make: 'full' });
    db.run("UPDATE jobs SET attempts = 1, last_error = 'busy', run_after = ? WHERE status = 'queued' AND json_extract(payload_json, '$.contentId') = ?", new Date(Date.now() + 600_000).toISOString(), ids.making);
    await sized(HIS);
    await page.go(`#/review/${ids.making}`, "document.querySelector('.mv-steps') !== null");
    assert.match(await textOf(page, '.mv-steps'), /It stopped once\. It goes on by itself at \d+:\d\d (?:am|pm)\./);
    await look('7-goes-on');
    db.run("UPDATE jobs SET attempts = 0, run_after = ? WHERE status = 'queued' AND json_extract(payload_json, '$.contentId') = ?", nowIso(), ids.making);
    worker(db).begin();
    await page.go(`#/review/${ids.making}`, `document.querySelector('.mv-sheet')?.innerText.includes(${JSON.stringify(M.noStop)})`);
    const out = await intercept(page, '*/api/*', () => errorJson(401, 'unauthenticated', 'Made up'));
    await wait(`document.querySelector('.mv-sheet').innerText.includes(${JSON.stringify(M.restarted)})`);
    const stood = await textOf(page, '[data-mv="now"]');
    await sleep(2500);
    assert.equal(await textOf(page, '[data-mv="now"]'), stood, 'no second is counted that nobody saw');
    await look('8-restarted');
    await out.off();
    await wait(`!document.querySelector('.mv-sheet').innerText.includes(${JSON.stringify(M.restarted)})`);
  });
});
