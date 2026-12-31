// "Have I shown this before?" on Check, in a real browser at 1440 and 390: nothing found, one finding, five findings, an old
// picture gone, an imported reel; the prints seek and open; the OK still works with a finding open and no extra tick.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { packageHash } from '../src/content/store.js';
import { startKit, skip, click, answer, intercept, errorJson, focused, textOf, count, sleep } from './v5-ui3-browser-kit.mjs';
import { addVideo, addPost, addNewerVersion, addAsset, packageOf, dayOf, POINT } from './seen-seed.mjs';
import { drawnClip, speaker, card, screen } from './v5-seen-browser-data.mjs';

const OPENING = 'Ye setting abhi band karo warna phone slow hoga';
const LINE = 'Band karo ye setting';
const big = { kind: 'motion', motion: { type: 'big', value: '3 ghante', sub: 'har hafte bach sakte' } };
const stock = (assetId) => ({ kind: 'stock', assetId });
const PRINTS = '.rv-seen .print img';
// pictures are asked for after the words: a shot waits until no print still says it is on its way
const SETTLED = '!/Getting the picture|Looking at your/.test(document.querySelector(".rv-seen").textContent)';
const LOADED = `[...document.querySelectorAll(${JSON.stringify(PRINTS)})].every((i) => i.complete && i.naturalWidth === 270)`;

function write(fn) {
  const db = openDatabase(paths.db);
  try { return fn(db); } finally { db.close(); }
}

/** The video being checked becomes one of ours: three points with a drawing each, and the given cards. */
function shape(db, me, clip, { points = [null, null], first = OPENING, line = LINE, timings = {} } = {}) {
  const row = db.get('SELECT v.id, v.package_json FROM content_versions v JOIN content_items c ON c.current_version_id = v.id WHERE c.id = ?', me);
  const old = JSON.parse(row.package_json);
  const made = packageOf({ first, line, points });
  const next = { ...old, cover: { ...old.cover, text: line }, scenes: made.scenes.map((s, i) => ({ ...(old.scenes[i] ?? old.scenes.at(-1)), ...s })) };
  // with its hash, as the app writes it: his OK checks that the reviewed words are the stored ones
  db.run('UPDATE content_versions SET package_json = ?, content_hash = ? WHERE id = ?', JSON.stringify(next), packageHash(next), row.id);
  const scenes = made.scenes.map((s, i) => ({ sceneId: s.id, start: i * POINT, end: i * POINT + POINT }));
  db.run('UPDATE renders SET dir = ?, video_path = ?, video_sha256 = ?, duration_s = ?, timings_json = ? WHERE content_id = ?',
    path.dirname(clip.file), clip.file, clip.sha, Math.max(24, scenes.length * POINT), JSON.stringify({ scenes, ...timings }), me);
}

const clearOlder = (db) => {
  for (const table of ['posts', 'renders', 'content_versions']) db.run(`DELETE FROM ${table} WHERE content_id LIKE 'old-%'`);
  db.run("DELETE FROM content_items WHERE id LIKE 'old-%'");
  fs.rmSync(path.join(paths.media, 'old-1', 'rnd_old-1', 'seen'), { recursive: true, force: true });
};

test('Check: "Have I shown this before?" in a real browser', { skip, timeout: 400_000 }, async (t) => {
  const clips = {};
  const { seed, page, shot } = await startKit(t, {
    prepare: async (db, s) => {
      db.run("UPDATE posts SET state = 'cancelled'"); // the seed's own posted and queued rows share one script
      addAsset(db, 'clip-a', 'sha-a');
      return { me: s.review.camera.open };
    },
  });
  const me = seed.me;
  clips.me = await drawnClip(me, [speaker(['Band karo ye', 'setting'], '#E7D9B8', '#12688F'), screen('Battery', '#EAE1CD'), card('3 ghante', 'har hafte bach sakte', '#DCE8F2'), screen('Battery', '#EAE1CD')]); // the hook and up to three points
  clips.one = await drawnClip('old-1', [speaker(['Phone slow', 'kyun hai?'], '#CFE3D2', '#AF1F1B'), screen('Storage', '#EAE1CD'), card('2 minute', 'ka kaam', '#FFEFB8')]);
  clips.two = await drawnClip('old-2', [speaker(['Band karo ye', 'setting'], '#F1D4C9', '#2E2A20'), screen('Apps', '#D3EFD9'), card('5 GB', 'khali karo', '#EAE1CD')]);
  clips.three = await drawnClip('old-3', [speaker(['Data bachao'], '#DCE8F2', '#0E682F'), screen('Battery', '#EAE1CD'), screen('Battery', '#EAE1CD')]);
  clips.four = await drawnClip('old-4', [speaker(['Time bachao'], '#EFE3F0', '#5E4500'), card('3 ghante', 'har hafte bach sakte', '#FBF6E8'), screen('Wifi', '#FFEFB8')]);
  const older = (db, id, posted, title, clip, pkg, extra = {}) => addVideo(db, id, { posted, title, video: clip.file, pkg: packageOf(pkg), ...extra });
  const quiet = (db) => {
    for (let i = 1; i <= 14; i += 1) addVideo(db, `old-q${i}`, { posted: `2026-11-${String(i).padStart(2, '0')}T10:00:00.000Z`, pkg: packageOf({ first: `alag baat number ${i} suno`, line: `doosri line ${i}` }) });
  };
  const scene = (name, fill, mine = {}) => write((db) => { clearOlder(db); shape(db, me, clips.me, mine); fill(db); });
  const oneOlder = (db, extra) => older(db, 'old-1', dayOf(12), 'Phone slow kyun hota hai', clips.one, { first: 'Ye setting abhi band karo nahi to data jayega', line: 'Phone slow kyun hai' }, extra);
  // the third point shows the first one's recording again: this video has one picture twice
  const five = (db) => {
    older(db, 'old-1', dayOf(12), 'Phone slow kyun hota hai', clips.one, { first: 'Ye setting abhi band karo nahi to data jayega', line: 'Phone slow kyun hai' });
    older(db, 'old-2', dayOf(9), 'Ek setting jo sab bhool jaate hain', clips.two, { first: 'Dosto aaj kuch naya hai', line: 'Band karo ye setting abhi' });
    older(db, 'old-3', dayOf(5), 'Battery poore din chalao', clips.three, { first: 'Battery jaldi khatam hoti hai kya', line: 'Battery bachao aise', points: [stock('clip-a')] });
    older(db, 'old-4', dayOf(2), 'Har hafte teen ghante', clips.four, { first: 'Time kam pad raha hai kya', line: 'Time bachao aise', points: [big] });
  };
  const open = async (width, name, ready = '.rv-seen [data-seen-body] > *') => {
    await page.size(width);
    await page.go(`#/review/${me}`, `document.querySelector('${ready}') !== null && document.querySelector('#rv-slot-0 [data-go]') !== null`);
    await page.wait(SETTLED);
    await page.wait(LOADED);
    await sleep(250);
    await page.guards(width);
    if (name) await shot(`${name}-${width}`);
  };

  await t.test('nothing found: one closed line', async () => {
    scene('nothing', quiet);
    for (const width of [1440, 390]) {
      await open(width, 'seen-nothing');
      assert.match(await textOf(page, '.rv-seen summary'), /Nothing like this in your last 14 videos posted from this app\./);
      assert.equal(await page.evalJs('document.querySelector(".rv-seen details").open'), false);
      assert.ok((await page.evalJs('document.querySelector(".rv-seen").getBoundingClientRect().height')) < 130, 'one calm line');
    }
  });

  await t.test('one finding: two prints of one size side by side, and the screen does not wait for them', async () => {
    scene('one', (db) => oneOlder(db));
    const hold = await intercept(page, '*pictures=1*', () => 'hold');
    await page.size(1440);
    await page.go(`#/review/${me}`, 'document.querySelector(".rv-seen .print") !== null && document.querySelector("#rv-slot-0 [data-go]") !== null');
    const early = await textOf(page, '.rv-seen');
    assert.match(early, /You started like this on 12 Dec( 2026)?\./);
    assert.match(early, /Getting the picture/);
    await shot('seen-loading-1440');
    await hold.off();
    await page.wait(`document.querySelectorAll(${JSON.stringify(PRINTS)}).length === 2`);
    await page.wait(SETTLED);
    await page.wait(LOADED);
    for (const width of [1440, 390]) {
      await open(width, 'seen-one');
      const [a, b] = await page.evalJs('[...document.querySelectorAll(".rv-seen .print")].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })');
      assert.deepEqual([Math.round(a.y), Math.round(a.w), Math.round(a.h)], [Math.round(b.y), Math.round(b.w), Math.round(b.h)], 'same size, same line');
      assert.ok(b.x > a.x + a.w - 1 && a.w >= 100 && a.h >= 44, `side by side: ${JSON.stringify([a, b])}`);
    }
  });

  await t.test('five findings: two open, the rest fold; a print plays this video there, or opens the older one there', async () => {
    scene('five', five, { points: [stock('clip-a'), big, stock('clip-a')] });
    for (const width of [1440, 390]) {
      await open(width, 'seen-five');
      assert.equal(await count(page, '.rv-seen .seen-item'), 5);
      assert.equal(await count(page, '.rv-seen [data-seen-pictures]'), 0, 'every picture was made');
      assert.equal(await count(page, '.rv-seen .seen-fold:not([open])'), 1);
      await click(page, '.rv-seen .seen-fold summary');
      await page.wait(SETTLED);
      await page.wait(LOADED);
      await sleep(250);
      await page.guards(width);
      await shot(`seen-five-open-${width}`);
    }
  });

  await t.test('pressing the prints', async () => {
    scene('press', (db) => older(db, 'old-4', dayOf(2), 'Har hafte teen ghante', clips.four, { first: 'Time kam pad raha hai kya', line: 'Time bachao aise', points: [big] }), { points: [null, big] });
    await open(1440);
    await click(page, '.rv-seen button.print');
    await page.wait('Math.abs(document.querySelector(".review-video").currentTime - 16) < 1.5');
    await click(page, '.rv-seen a.print');
    await page.wait('location.hash === "#/post/old-4?at=8" && document.querySelector("#p-preview video")?.currentTime > 7.5');
    assert.equal(await page.evalJs('document.querySelector("#p-preview video").paused'), true, 'opened there, nothing plays by itself');
    await shot('seen-opened-older-1440');
  });

  await t.test('the old picture is gone', async () => {
    scene('gone', (db) => { oneOlder(db); fs.renameSync(clips.one.file, `${clips.one.file}.away`); });
    for (const width of [1440, 390]) {
      await open(width, 'seen-gone');
      assert.match(await textOf(page, '.rv-seen'), /The old picture is gone\./);
    }
    fs.renameSync(`${clips.one.file}.away`, clips.one.file);
  });

  await t.test('an imported reel: drawings are said to be not compared', async () => {
    scene('imported', (db) => oneOlder(db, { timings: { imported: {}, scenes: [] } }), { timings: { imported: {}, scenes: [] } });
    for (const width of [1440, 390]) {
      await open(width, 'seen-imported');
      assert.match(await textOf(page, '.rv-seen'), /Drawings inside imported videos are not compared yet\./);
    }
  });

  await t.test('how he usually starts is said, not called nothing', async () => {
    scene('usual', (db) => { for (let i = 1; i <= 6; i += 1) addVideo(db, `old-u${i}`, { posted: dayOf(i), pkg: packageOf({ first: OPENING, line: `doosri line ${i}` }) }); });
    for (const width of [1440, 390]) {
      await open(width, 'seen-usual');
      // the closed line answers the question; how he usually starts is inside it
      assert.match(await textOf(page, '.rv-seen summary'), /No new repeat/);
      assert.match(await page.evalJs('document.querySelector(".rv-seen details").textContent'), /You also start like this in 6 older videos: “Ye setting/);
    }
  });

  await t.test('a video waiting to be posted, a link added by hand and a video changed since', async () => {
    scene('waiting', (db) => {
      older(db, 'old-1', null, 'Phone slow kyun hota hai', clips.one, { first: 'Ye setting abhi band karo nahi to data jayega', line: 'Phone slow kyun hai' });
      addPost(db, 'old-1', { state: 'scheduled', at: dayOf(28) });
      older(db, 'old-4', dayOf(2), 'Har hafte teen ghante', clips.four, { first: 'Time kam pad raha hai kya', line: 'Time bachao aise', points: [big] }, { typed: true });
      addNewerVersion(db, 'old-4', packageOf({ first: 'naya version hai ab', line: 'x' }));
    }, { points: [null, big] });
    for (const width of [1440, 390]) {
      await open(width, 'seen-waiting');
      const words = await textOf(page, '.rv-seen');
      assert.match(words, /A video waiting to be posted starts like this too\./);
      assert.match(words, /This card was also in a video added on 2 Dec( 2026)?\./);
      assert.match(words, /You changed this video after posting it\./);
      assert.equal(await count(page, '.rv-seen a[href="#/post/old-4"]'), 2);
    }
  });

  await t.test('pictures that could not be made can be asked for again', async () => {
    scene('failed', (db) => oneOlder(db));
    fs.rmSync(path.join(path.dirname(clips.me.file), 'seen'), { recursive: true, force: true });
    const cut = await intercept(page, '*pictures=1*', () => errorJson(500, 'no', 'no'));
    await page.size(390);
    await page.go(`#/review/${me}`, 'document.querySelector(".rv-seen [data-seen-pictures]") !== null && document.querySelector("#rv-slot-0 [data-go]") !== null');
    await page.guards(390);
    await shot('seen-failed-390');
    await cut.off();
    await click(page, '.rv-seen [data-seen-pictures]');
    await page.wait(`document.querySelectorAll(${JSON.stringify(PRINTS)}).length === 2`);
    await page.wait(SETTLED);
    await page.wait(LOADED);
    assert.notEqual(await focused(page), 'body');
  });

  await t.test('his OK works with a finding open: no tick for it, nothing held', async () => {
    scene('ok', (db) => oneOlder(db));
    await open(1440);
    assert.equal(await count(page, '.rv-seen input'), 0);
    const boxes = '#view input[type=checkbox]';
    await page.evalJs(`[...document.querySelectorAll('${boxes}')].map((b) => b.dataset.box ?? b.dataset.screen ?? 'accept').forEach((id) => document.querySelector(id === 'accept' ? '[data-accept]' : \`[data-box="\${id}"], [data-screen="\${id}"]\`).click())`);
    await page.wait('document.querySelector("#view [data-go]")?.disabled === false');
    await answer(page, '#view [data-go]'); // the app drops a press that comes right after the one before (press-guard.js)
    await page.wait('/Approved, version\\s\\d+/.test(document.querySelector(".rv-head")?.innerText ?? "")');
    assert.equal(write((db) => db.get('SELECT state FROM content_items WHERE id = ?', me).state), 'approved');
    assert.match(await textOf(page, '.rv-seen'), /You started like this on 12 Dec( 2026)?\./, 'the slip is still there, and still only tells him');
  });
});
