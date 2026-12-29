// "Show a web page" in a real browser, on the seeded throw-away server with no worker. The web page is made up and lies on this PC;
// the app's own capture code takes its picture before the server starts, so the words and their places are real ones. The capture
// call of the screen gets a made answer (no network); the frames, his look, the save and the refusal of an old version are real.
// At 1440 and 390 px: choose, press the words, stamp, three frames, tick, put it on the line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { paths } from '../src/config.js';
import { capturePage } from '../src/media/page-capture.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { planHash, sceneMarks } from '../src/content/plan-approval.js';
import { nowIso } from '../src/core/util.js';
import { PAGECARD as W } from '../public/v5/strings/en.pagecard.js';
import { startKit, skip, click, answer, intercept, type, sleep } from './v5-ui3-browser-kit.mjs';
import { planVideo } from './plan-hold-helpers.js';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

const ADDRESS = 'https://news.example/library-lends-laptops';
const ARTICLE = `<!doctype html><meta charset="utf-8"><title>City library now lends laptops</title>
<body style="margin:0;background:#fff;color:#1d1d1f;font:22px/1.6 Georgia,serif">
<div style="padding:22px 56px;border-bottom:3px solid #1d1d1f;font:700 30px Arial">Northbridge Weekly <span style="font:16px Arial;color:#666">a made-up paper for tests</span></div>
<div style="padding:30px 56px">
<h1 style="font:700 46px/1.15 Arial;margin:0 0 18px">City library now lends laptops for a week at a time</h1>
<p style="color:#666;font:16px Arial">By the news desk, 3 December</p>
<p>Anyone with a free library card can borrow a laptop for seven days, the town library said on Friday. The first forty machines are already on the shelf.</p>
<p>A borrower pays nothing and signs one short form. A laptop that comes back late stops new loans until it is returned.</p>
<h2 style="font:700 28px Arial">What is on the machine</h2>
<p>Each laptop has a browser, a word processor and two hours of free lessons. Everything saved on it is wiped when it comes back.</p>
<p>Questions go to help@library.example or to 98765 43210 between ten and five.</p>
<p><input style="font:20px Arial;padding:10px;width:420px" placeholder="Your card number"> <button style="font:20px Arial;padding:10px 24px">Reserve</button></p>
<p>The library will add twenty more in spring if the first ones are used well.</p>
</div></body>`;

const LINE = 'Library ab laptop bhi udhaar deti hai, poore ek hafte ke liye, bilkul free.';

/** A made-up AI-voice video whose second line should show the article. `made` = the captured picture, kept as this video's own. */
function makeVideo(db, title, made, { approved = false, pictures = true } = {}) {
  const v = planVideo({ db, fullAi: true });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, v.id);
  const stored = v.pkg();
  const scenes = stored.scenes.map((s, i) => (i === 1 ? { ...s, narration: LINE } : s));
  const sources = stored.sources.map((s, i) => (i === 0 ? { ...s, publisher: 'Northbridge Weekly', title: 'City library now lends laptops', url: ADDRESS } : s));
  let pkg = { ...stored, scenes, sources };
  if (approved) pkg = { ...pkg, storyboard: { ...pkg.storyboard, approvedAt: nowIso(), approvedHash: planHash(pkg), approvedScenes: sceneMarks(pkg) } };
  addVersion(db, v.id, pkg, { createdBy: 'test' });
  const assetId = `ast_${v.id}`;
  if (pictures) {
    const file = path.join(paths.uploads, 'pages', `${assetId}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(made.file, file);
    db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'news.example (2026-12-03).png', 'web_capture', 'quoted', 0, ?, ?, ?)",
      assetId, file, v.id, nowIso(), JSON.stringify(made.meta));
  }
  return { id: v.id, line: scenes[1].id, assetId };
}

async function prepare(db) {
  const source = path.join(paths.data, 'made-up-article.html');
  fs.writeFileSync(source, ARTICLE);
  const out = path.join(paths.data, 'made-up-article.png');
  const shot = await capturePage({ url: pathToFileURL(source).href, out, height: 1100, verifyUrl: async () => {}, allowFile: true });
  const made = { file: out, meta: { ...shot.meta, url: ADDRESS, finalUrl: ADDRESS } };
  const videos = {
    main: makeVideo(db, 'Library laptops', made),
    stale: makeVideo(db, 'Library laptops: the script moves', made),
    approved: makeVideo(db, 'Library laptops: plan approved', made, { approved: true }),
    locked: makeVideo(db, 'Library laptops: video approved', made),
    empty: makeVideo(db, 'Library laptops: no picture yet', made, { pictures: false }),
  };
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", videos.locked.id);
  return { videos, meta: made.meta };
}

const q = JSON.stringify;
const textOf = (page, selector) => page.evalJs(`document.querySelector(${q(selector)})?.textContent?.trim() ?? null`);
const count = (page, selector) => page.evalJs(`document.querySelectorAll(${q(selector)}).length`);
const open = (page, v) => page.go(`#/page/${v.id}/${v.line}?from=plan`, "!!document.querySelector('.pc-head h2') && !!document.querySelector('.vt')?.textContent");
const pictureOpen = (page) => page.wait("(() => { const i = document.querySelector('[data-still]'); return !!i && i.complete && i.naturalWidth > 0 && !!document.querySelector('.pc-put'); })()");

/** A real press on word number i of the picture. */
async function pressWord(page, meta, i) {
  const [, x, y, w, h] = meta.words[i];
  const at = await page.evalJs(`(() => {
    const box = document.querySelector('[data-scroll]'); const img = document.querySelector('[data-still]');
    box.scrollIntoView({ block: 'center' });
    box.scrollTop = 0; box.scrollLeft = 0;
    const k = img.getBoundingClientRect().width / ${meta.css.w};
    box.scrollTop = Math.max(0, ${y} * k - 120); box.scrollLeft = Math.max(0, ${x} * k - 60);
    const r = img.getBoundingClientRect();
    return { x: r.left + ${x + w / 2} * k, y: r.top + ${y + h / 2} * k };
  })()`);
  for (const t of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: t, x: at.x, y: at.y, button: 'left', clickCount: 1 });
}

/** The number of the first word of `phrase` on the captured page, and of its last. */
function span(meta, phrase) {
  const want = phrase.split(' ');
  const start = meta.words.findIndex((_w, i) => want.every((t, k) => meta.words[i + k]?.[0] === t));
  assert.ok(start >= 0, `"${phrase}" is on the made page`);
  return [start, start + want.length - 1];
}

const typeMark = async (page, words) => {
  await click(page, 'input[name="typed"]');
  await type(page, words);
  await page.key('Enter', 'Enter', 13);
};

const select = (page, selector, value) => page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); e.value = ${q(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const sideways = (page) => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');

test('a web page on a line: choose it, mark it, look at it, put it on', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page, shot } = kit;
  const { videos, meta } = kit.seed;
  const latest = (v) => JSON.parse(kit.db('SELECT package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', v.id)[0].package_json);
  const versions = (v) => kit.db('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', v.id)[0].n;
  const looked = (v) => kit.db('SELECT privacy_checked AS n FROM assets WHERE id = ?', v.assetId)[0].n;
  const renders = () => kit.db("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'")[0].n;
  await page.size(1440);
  /** What he sees without scrolling: the window only, not the whole page. */
  const window1440 = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };

  await t.test('choosing: a site that refuses says so in plain words, then the picture comes', async () => {
    await open(page, videos.main);
    await page.wait("!!document.querySelector('.pc-source')");
    await shot('choose-1440');
    let refuse = true;
    const net = await intercept(page, '*/pages/capture', () => {
      if (refuse) return { status: 422, json: { ok: false, error: { code: 'capture_blocked', message: 'This site does not let automated browsers in' } } };
      const row = { id: videos.main.assetId, kind: 'page_still', original_name: 'news.example (2026-12-03).png', url: `/files/uploads/pages/${videos.main.assetId}.png`, privacy_checked: 0 };
      return { status: 201, json: { ok: true, data: { asset: row, page: { url: ADDRESS } } } };
    });
    await click(page, '[data-act="take"]');
    await page.wait(`document.querySelector('.pc-said.bad')?.textContent === ${q(W.errors.blocked)}`);
    refuse = false;
    await sleep(600);
    await click(page, '[data-act="take"]');
    await pictureOpen(page);
    await net.off();
    assert.equal(await count(page, '[name="looked"]:checked'), 0, 'the app never ticks it for him');
    assert.equal(await textOf(page, '#pc-put-why'), W.needMark);
  });

  await t.test('marking by two presses and by typing, a stamp, three real frames', async () => {
    const [a, b] = span(meta, 'borrow a laptop for seven days,');
    await pressWord(page, meta, a);
    await page.wait("!!document.querySelector('.pc-ink .first')");
    await pressWord(page, meta, b);
    await page.wait("document.querySelectorAll('.pc-mark').length === 1");
    assert.equal(await textOf(page, '.pc-mark q'), 'borrow a laptop for seven days,');
    assert.ok(await count(page, '.pc-ink .pen') >= 1, 'the pen is drawn on the print');
    await typeMark(page, 'stops new loans');
    await page.wait("document.querySelectorAll('.pc-mark').length === 2");
    await select(page, '[data-mark-style="1"]', 'box');
    await page.wait("!!document.querySelector('.pc-ink .box')");
    await click(page, '[data-act="add-stamp"]');
    await type(page, 'Free');
    await shot('marked-1440');
    await click(page, '[data-act="frames"]');
    await page.wait("[...document.querySelectorAll('.pc-frames img')].filter((i) => i.complete && i.naturalWidth > 0).length === 3", 90_000);
    assert.equal(await count(page, '.pc-frames + .pc-why + .pc-why.bad'), 0, 'every mark is found by the video');
    await page.evalJs('window.scrollTo(0, 0)');
    const seen = await page.evalJs("(() => { const f = document.querySelector('.pc-frames').getBoundingClientRect(); const put = document.querySelector('.pc-put').getBoundingClientRect(); const b = document.querySelector('[data-act=put]').getBoundingClientRect(); return { frames: f.top >= 0 && f.bottom <= put.top + 2, button: b.top >= 0 && b.bottom <= innerHeight }; })()");
    assert.deepEqual(seen, { frames: true, button: true }, 'the frames and the main button are in sight, nothing over them');
    await window1440('frames-1440');
    assert.equal(await textOf(page, '#pc-put-why'), W.needTick);
    await page.guards(1440);
  });

  await t.test('leaving with marks asks first', async () => {
    await click(page, '.ptop .back');
    await page.wait("!!document.querySelector('.pc-leave')");
    await answer(page, '[data-act="leave-no"]');
    await page.wait("!document.querySelector('.pc-leave')");
    assert.equal(await count(page, '.pc-mark'), 2);
  });

  await t.test('his tick, then put it on the line, and he is back on the plan', async () => {
    const before = { versions: versions(videos.main), renders: renders() };
    await click(page, '[name="looked"]');
    await click(page, '[data-act="put"]');
    await page.wait(`location.hash === '#/plan/${videos.main.id}'`, 30_000);
    const scene = latest(videos.main).scenes.find((s) => s.id === videos.main.line);
    assert.equal(scene.broll.kind, 'page');
    assert.equal(scene.broll.assetId, videos.main.assetId);
    assert.deepEqual(scene.broll.page.marks.map((m) => [m.text, m.style ?? 'marker', m.word]), [['borrow a laptop for seven days,', 'marker', 'Library'], ['stops new loans', 'box', 'Library']]);
    assert.equal(scene.broll.page.stamps[0].text, 'Free');
    assert.equal(looked(videos.main), 1);
    assert.equal(versions(videos.main), before.versions + 1);
    assert.equal(renders(), before.renders, 'the plan has no OK yet: nothing is made');
    // The plan has the way to this screen on the scene's own sheet.
    await click(page, `[data-focus="scene-${videos.main.line}"]`);
    await page.wait("!!document.querySelector('.pl-web a')");
    assert.equal(await page.evalJs("document.querySelector('.pl-web a').getAttribute('href')"), `#/page/${videos.main.id}/${videos.main.line}?from=plan`);
    await shot('plan-link-1440');
  });

  await t.test('the script changes meanwhile: nothing is lost, and a second press puts it on', async () => {
    await open(page, videos.stale);
    await click(page, '.pc-earlier summary');
    await click(page, '[data-act="use"]');
    await pictureOpen(page);
    await typeMark(page, 'a free library card');
    await page.wait("document.querySelectorAll('.pc-mark').length === 1");
    await click(page, '[name="looked"]');
    const db = openDatabase(paths.db);
    try {
      const pkg = currentVersion(db, videos.stale.id).package;
      addVersion(db, videos.stale.id, { ...pkg, scenes: pkg.scenes.map((s) => (s.id === videos.stale.line ? { ...s, narration: 'Ab library se ek hafte ke liye laptop le sakte ho.' } : s)) }, { createdBy: 'test' });
    } finally { db.close(); }
    await click(page, '[data-act="put"]');
    await page.wait(`document.querySelector('.pc-put .pc-said.bad')?.textContent === ${q(W.errors.changed)}`);
    assert.equal(await count(page, '.pc-mark'), 1, 'his mark is still there');
    assert.match(await textOf(page, '.pc-line q'), /^Ab library/, 'and the new line is on screen');
    assert.equal(latest(videos.stale).scenes.find((s) => s.id === videos.stale.line).broll, undefined);
    await shot('changed-1440');
    await sleep(600);
    await click(page, '[data-act="put"]');
    await page.wait(`location.hash === '#/plan/${videos.stale.id}'`, 30_000);
    assert.equal(latest(videos.stale).scenes.find((s) => s.id === videos.stale.line).broll.page.marks[0].word, 'Ab');
  });

  await t.test('an approved plan is asked about first; a video with his OK has no button', async () => {
    await open(page, videos.approved);
    await click(page, '.pc-earlier summary');
    await click(page, '[data-act="use"]');
    await pictureOpen(page);
    await typeMark(page, 'a free library card');
    await click(page, '[name="looked"]');
    const before = versions(videos.approved);
    await click(page, '[data-act="put"]');
    await page.wait("!!document.querySelector('.pc-ask')");
    await shot('ask-1440');
    assert.equal(versions(videos.approved), before, 'asking saves nothing');
    await answer(page, '[data-act="ask-no"]');
    await page.wait("!document.querySelector('.pc-ask')");
    await sleep(600);
    await click(page, '[data-act="put"]');
    await answer(page, '[data-act="ask-go"]');
    await page.wait(`location.hash === '#/plan/${videos.approved.id}'`, 30_000);
    assert.equal(versions(videos.approved), before + 1);
    await open(page, videos.locked);
    await page.wait("!!document.querySelector('.pc-block')");
    assert.equal(await textOf(page, '.pc-block span'), W.block.approved);
    assert.equal(await count(page, '[data-act="put"], [data-act="take"]'), 0);
    await shot('blocked-1440');
  });

  await t.test('asked for in Edit: the page says beside its button when it comes into the video', async () => {
    await page.size(1440);
    await page.go(`#/page/${videos.main.id}/${videos.main.line}?from=edit`, "!!document.querySelector('.pc-head h2')");
    await pictureOpen(page);
    await page.wait("!!document.querySelector('.pc-put')");
    assert.match(await textOf(page, '.pc-put'), new RegExp(W.whenNext));
    assert.ok(await page.evalJs("document.querySelector('.pc-put').getBoundingClientRect().bottom <= innerHeight"), 'the button and the line are in sight, also in a low window');
    await window1440('from-edit-1440');
  });

  await t.test('on a phone width: no sideways scroll, the picture, a mark, the tick and the button', async () => {
    await page.size(390);
    await open(page, videos.empty);
    await page.wait("!!document.querySelector('.pc-source')");
    assert.ok(await sideways(page) <= 0, 'choosing fits');
    await shot('choose-390');
    await open(page, videos.locked);
    await page.wait("!!document.querySelector('.pc-block')");
    await open(page, videos.main);
    await pictureOpen(page);
    assert.equal(await count(page, '.pc-mark'), 2, 'what is on the line is on the desk again');
    assert.ok(await sideways(page) <= 0, 'the print fits');
    await click(page, '[data-act="zoom"]');
    await page.wait("!!document.querySelector('.pc-scroll.big')");
    assert.ok(await sideways(page) <= 0, 'bigger letters scroll inside the print, not the page');
    await click(page, '[data-act="zoom"]');
    await click(page, '[data-act="frames"]');
    await page.wait("[...document.querySelectorAll('.pc-frames img')].filter((i) => i.complete && i.naturalWidth > 0).length === 3", 90_000);
    await shot('marked-390');
    assert.ok(await sideways(page) <= 0, 'the frames fit');
    await page.guards(390);
  });

});
