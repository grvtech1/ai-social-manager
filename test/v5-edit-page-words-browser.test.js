// "The page at your words" in a real browser on a throw-away server: a made-up recording and a made-up article whose
// picture the app's own capture code takes before the server starts, so the words and their places are real ones. The
// capture route is answered by the test, so nothing reaches a network. By mouse and keys: Page close-up on words without a
// web page asks for the link and the words; words that are not there are said; then the page stands large in the player;
// one Undo takes it back; at 390 px a page the video already has is chosen from the list. Screenshots with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { locateFfmpeg, ffmpeg } from '../src/media/ffmpeg.js';
import { capturePage } from '../src/media/page-capture.js';
import { paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { getSettings } from '../src/core/settings.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { nowIso, newId } from '../src/core/util.js';
import { FILLED } from './editor-ai-pass-helpers.js';
import { click, count, intercept, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const ADDRESS = 'https://news.example/seeds';
const SENTENCE = 'A seed coat keeps water out until the warm rain of spring arrives';
// the wall of the made-up recording is a warm cream, the paper of the article a pale blue: where the page is drawn, the cream is gone
const PAPER = [191, 217, 242];
const ARTICLE = `<!doctype html><meta charset="utf-8"><title>How seeds wait</title>
<body style="margin:0;background:rgb(${PAPER.join()});color:#111;font:22px/1.5 Georgia,serif">
<div style="width:760px;margin:0 auto;padding:40px 0"><h1>How seeds wait</h1>
<p>${SENTENCE}. Then the first root goes down and the green shoot follows it.</p>
${'<p>Gardeners in this made-up town write the date of every bed in a small notebook, and read it again next year.</p>'.repeat(9)}</div>`;

/** A drawn wall with the app's own cartoon presenter. No person. */
async function drawnTake(seconds) {
  const file = path.join(paths.media, 'page-words.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xEFE6D0:s=540x960:r=30:d=${seconds}`, '-i', path.resolve('public/v5/look/me.webp'),
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-filter_complex', '[1:v]scale=580:-2[me];[0:v][me]overlay=-20:H-h+14,format=yuv420p[v]',
    '-map', '[v]', '-map', '2:a', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-c:a', 'aac', file]);
  return file;
}

async function prepare(db) {
  const seconds = Math.ceil(FILLED.at(-1).end + 1);
  const { contentId } = createRecording(db, getSettings(db), { title: 'Seeds that wait', language: 'hinglish' });
  const meta = { takeLook: { seconds }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: FILLED.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), await drawnTake(seconds), contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);

  const source = path.join(paths.data, 'made-up-article.html');
  fs.writeFileSync(source, ARTICLE);
  const assetId = 'ast_pagewords';
  const file = path.join(paths.uploads, 'pages', `${assetId}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const shot = await capturePage({ url: pathToFileURL(source).href, out: file, height: 1100, verifyUrl: async () => {}, allowFile: true });
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'news.example (2026-12-03).png', 'web_capture', 'quoted', 0, ?, ?, ?)",
    assetId, file, contentId, nowIso(), JSON.stringify({ ...shot.meta, url: ADDRESS, finalUrl: ADDRESS }));
  return { contentId, assetId };
}

const TARGETS = `[...document.querySelectorAll('.fxp button, .fxp summary, .fxp select, .fxp input:not([type=checkbox]), .fxp .fxp-tg')]
  .filter((e) => e.getClientRects().length).map((e) => ({ h: e.getBoundingClientRect().height, what: (e.textContent || e.type || '').trim().slice(0, 30) }))`;

test('the page at your words', { skip, timeout: 600_000 }, async (t) => {
  const { page, seed, shot } = await startKit(t, { prepare });
  const { evalJs, wait } = page;
  const tags = () => evalJs(`[...document.querySelectorAll('.tx .ln .fxtag')].map((e) => e.textContent.trim())`);
  /** The effects of the draft as the server holds it. */
  const effects = () => {
    const db = openDatabase(paths.db);
    try { return getEditorDraft(db, seed.contentId).project.package.editSettings?.effects ?? []; } finally { db.close(); }
  };
  // the capture is answered here: nothing visits a site
  const captured = [];
  await intercept(page, '*/pages/capture', (request) => {
    captured.push(request.url);
    return { status: 201, json: { ok: true, data: { asset: { id: seed.assetId }, page: {} }, error: null } };
  });
  let word = 0;

  const open = async (width) => {
    await page.size(width);
    await page.go(`#/edit/${seed.contentId}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
    word = await evalJs(`Number([...document.querySelectorAll('.ln[data-line="1"] [data-w]')].filter((e) => !e.classList.contains('cut'))[2].dataset.w)`);
  };
  /** Words chosen with Shift and the arrow, then "Add effect": the library of effects for them. */
  const library = async () => {
    await evalJs(`document.querySelector('.tx [data-w="${word}"]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39, true);
    await wait(`document.querySelector('[data-sel="fx"]') !== null`);
    await click(page, '[data-sel="fx"]');
    await wait(`document.querySelector('.fxp [data-fx-lib="page"][data-fx-asks]') !== null`, 60_000);
  };
  const fill = async (name, value) => {
    await evalJs(`(() => { const e = document.querySelector('.fxp [data-fx-page="${name}"]'); e.focus(); e.select(); })()`);
    await type(page, value);
  };
  const calm = async (width, label) => {
    await page.guards(width);
    const small = (await evalJs(TARGETS)).filter((x) => x.h < (width <= 640 ? 43.5 : 39.5));
    assert.deepEqual(small, [], `${label}: controls of ${width <= 640 ? 44 : 40} px`);
  };
  /** How much of the player is the warm cream of his wall, 0 to 1: cut out of a picture of what is on screen. */
  const wallShown = async () => {
    const r = await evalJs(`(() => { const r = document.querySelector('#e-preview .phone').getBoundingClientRect(); const x = Math.max(0, r.left), y = Math.max(0, r.top); return { x: x / innerWidth, y: y / innerHeight, w: (Math.min(innerWidth, r.right) - x) / innerWidth, h: (Math.min(innerHeight, r.bottom) - y) / innerHeight }; })()`);
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    const png = path.join(paths.data, 'player.png');
    const raw = path.join(paths.data, 'player.rgb');
    fs.writeFileSync(png, Buffer.from(image.data, 'base64'));
    await ffmpeg(['-y', '-i', png, '-vf', `crop=iw*${r.w}:ih*${r.h}:iw*${r.x}:ih*${r.y},scale=180:320`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]);
    const px = fs.readFileSync(raw);
    let same = 0;
    for (let i = 0; i < px.length; i += 3) if (px[i] - px[i + 2] > 12) same += 1;
    return same / (px.length / 3);
  };
  let without = 0; // the recording alone
  /** The effect plays in a loop: looked at until the page is up. */
  const pageStands = async () => {
    let least = 1;
    for (let k = 0; k < 60 && least > without / 3; k += 1) { least = Math.min(least, await wallShown()); if (least > without / 3) await sleep(150); }
    return least;
  };

  await t.test('1440: the close-up asks for the link and the words', async () => {
    await open(1440);
    without = await wallShown();
    assert.ok(without > 0.6, `the recording alone shows its wall on only ${Math.round(without * 100)} percent`);
    await library();
    assert.match(await textOf(page, '#fxr-page'), /You give its web page next\./);
    await click(page, '.fxp [data-fx-lib="page"]');
    await wait(`document.activeElement?.dataset?.fxPage === 'url'`);
    await wait(`document.querySelector('.fxp [data-fx-page="pick"]') !== null`);
    assert.deepEqual([await tags(), effects()], [[], []], 'nothing is added by asking');
    await calm(1440, 'the two fields at 1440');
    await shot('page-words-form-1440');
  });

  await t.test('words that are not on the page are said, and nothing is added', async () => {
    await fill('url', ADDRESS);
    await fill('words', 'the moon is made of cheese');
    await click(page, '.fxp [data-fx-do="getpage"]');
    await wait(`document.querySelector('.fxp-web .fxp-note')?.textContent === 'These words are not on the page. Copy them from the page.'`);
    assert.deepEqual([await tags(), effects()], [[], []]);
    assert.equal(captured.length, 1);
    await shot('page-words-not-found-1440');
  });

  await t.test('the right words: the page stands large in the player, with one effect in the draft', async () => {
    await fill('words', 'water out until the warm rain');
    await click(page, '.fxp [data-fx-do="getpage"]');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 1`, 60_000);
    assert.deepEqual(await tags(), ['Page close-up']);
    assert.deepEqual(effects().map((e) => [e.effect, e.params.from]), [['page', { assetId: seed.assetId, text: 'water out until the warm rain' }]]);
    assert.equal(captured.length, 1, 'the page taken a moment ago holds the words, so it is not taken again');
    const wall = await pageStands();
    await shot('page-words-drawn-1440'); // taken before the judgement, so that a red case can be looked at
    assert.ok(wall <= without / 3, `his wall still shows on ${Math.round(wall * 100)} percent of the player: the page does not stand large`);
    assert.doesNotMatch(await textOf(page, '.fxp'), /Not in video/);
    assert.match(await textOf(page, '.fxp-own'), /Its page: news\.example \(2026-12-03\)/);
    await calm(1440, 'the settings at 1440');
  });

  await t.test('one Undo takes it back', async () => {
    await click(page, '#e-undo');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 0`);
    assert.deepEqual(effects(), []);
  });

  await t.test('390: a page the video already has is chosen from the list, then Enter', async () => {
    await open(390);
    // on a phone: the line's own button opens its dock, and the dock has "Add effect"
    await evalJs(`document.querySelector('.ln[data-line="1"]').scrollIntoView({ block: 'center' })`);
    for (let i = 0; i < 3 && !(await count(page, '[data-fxline="1"]')); i += 1) { await sleep(500); if (!(await count(page, '[data-fxline="1"]'))) await click(page, '.ln[data-line="1"] [data-goline]'); }
    await wait(`document.querySelector('[data-fxline="1"]') !== null`);
    await click(page, '[data-fxline="1"]');
    await wait(`document.querySelector('.fxp [data-fx-lib="page"][data-fx-asks]') !== null`, 60_000);
    await click(page, '.fxp [data-fx-lib="page"]');
    await wait(`document.querySelector('.fxp [data-fx-page="pick"] option[value="pic:${seed.assetId}"]') !== null`);
    await calm(390, 'the two fields at 390');
    await shot('page-words-form-390');
    await evalJs(`(() => { const s = document.querySelector('.fxp [data-fx-page="pick"]'); s.value = 'pic:${seed.assetId}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await fill('words', 'warm rain of spring');
    await page.key('Enter', 'Enter', 13);
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 1`, 60_000);
    assert.equal(captured.length, 1, 'a page he has is not taken again');
    const wall = await pageStands();
    await shot('page-words-drawn-390');
    assert.ok(wall <= without / 3, `his wall still shows on ${Math.round(wall * 100)} percent of the player: the page does not stand large`);
    await click(page, '.fxp-another summary');
    await wait(`document.querySelector('.fxp-another[open] [data-fx-page="url"]') !== null`);
    await calm(390, 'the settings at 390');
    await shot('page-words-settings-390');
    await click(page, '.fxp .fxp-takeoff');
    await wait(`document.querySelector('.fxp-own [data-fx-page="url"]') !== null && !document.querySelector('.fxp .fxp-takeoff')`);
    await wait(`/Open the effect and give its link/.test(document.querySelector('.fxp .fxp-note')?.textContent ?? '')`);
    await shot('page-words-taken-off-390');
  });
});
