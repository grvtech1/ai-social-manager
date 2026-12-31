// "Show over these words" on the Edit screen in a real browser on a throw-away server: a drawn presenter, made-up words and
// drawn files (over-words-media.js). Real keys and a real mouse: words, one press on a file, it stands over them and plays;
// the part of a clip by mouse and by keys; the three places, seen live; a clip that is too short; other words; take it off and
// Undo; only some words played; a new file; five widths; less movement. No request to the app while it plays, no style
// attribute, no script error. Screenshots only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg, ffmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { beforeTheLooks } from './caption-looks-fixture.js';
import { newId, nowIso } from '../src/core/util.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, presenterScan, presenterTake, seedPage } from './over-words-media.js';
import { answer, click, count, intercept, okJson, rectOf, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const WORDS = wordsOf(GARDEN_TALK);
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';

async function prepare(db) {
  const seconds = Math.ceil(WORDS.at(-1).end + 1);
  const take = await presenterTake(path.join(paths.media, 'garden-talk.mp4'), seconds);
  const { contentId } = createRecording(db, beforeTheLooks(getSettings(db)), { title: 'My garden on one page', language: 'hinglish' });
  const meta = { takeLook: { seconds }, takeFace: presenterScan(seconds), transcript: { source: 'made up', method: 'asr', clock: 'file', words: WORDS.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), take, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  const made = await gardenFiles(path.join(paths.uploads, 'garden'));
  const KINDS = { planner: 'screen_recording', sprouts: 'stock_video', shortleaf: 'stock_video', list: 'screenshot', packets: 'image' };
  Object.entries(KINDS).forEach(([key, kind], i) => {
    addFile(db, null, `ast_${key}`, kind, { onDisk: false, file: made[key].file, seconds: made[key].seconds, name: path.basename(made[key].file) });
    db.run('UPDATE assets SET created_at = ? WHERE id = ?', `2026-12-2${i}T10:00:00.000Z`, `ast_${key}`);
  });
  // what the app's own capture makes of a page: it is put among his files when he asks for it below
  const page = await seedPage(path.join(paths.uploads, 'garden'));
  const fresh = path.join(paths.data, 'new packets.png');
  fs.copyFileSync(made.packets.file, fresh);
  return { contentId, fresh, page };
}

const TARGETS = `[...document.querySelectorAll('.ovp :is(button, input, [role=slider]), .esel button, .ov-row button')]
  .filter((e) => e.getClientRects().length).map((e) => ({ h: e.getBoundingClientRect().height, what: (e.textContent || e.type || e.getAttribute('role') || '').trim().slice(0, 30) }))`;
const COVERED = (word) => `(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const meet = (a, b) => Boolean(a && b) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const sheet = r('.ovp'), picture = r('#e-preview .phone'), w = r('.tx [data-w="${word}"]');
  return { sheetOverPicture: meet(sheet, picture), sheetOverWord: meet(sheet, w), playerOverWord: matchMedia('(max-width: 1100px)').matches && meet(r('#e-preview'), w), wordOnScreen: Boolean(w) && w.top >= 0 && w.bottom <= innerHeight };
})()`;
/** The colour of the live picture at a point of the video (px of 1080 x 1920); null where nothing of his files is drawn. */
const COLOUR = (x, y) => `(() => { const c = document.querySelector('.ov-canvas'); if (!c || c.hidden) return null; const [r, g, b, a] = c.getContext('2d').getImageData(${x} * c.width / 1080, ${y} * c.height / 1920, 1, 1).data; return a ? [r, g, b] : null; })()`;
const near = (got, want, by = 30) => Array.isArray(got) && got.every((v, i) => Math.abs(v - want[i]) <= by);

const HALF = { w: 270, h: 165 };
/** The upper part of every frame of a video (or of a picture), grey, at a quarter of its size: under row 660 lie the rows of the caption. */
async function upperHalves(file) {
  const raw = `${file}.raw`;
  await ffmpeg(['-i', file, '-vf', `scale=1080:1920,crop=1080:660:0:0,scale=${HALF.w}:${HALF.h}:flags=area,format=gray`, '-f', 'rawvideo', raw]);
  const bytes = fs.readFileSync(raw);
  fs.rmSync(raw);
  const size = HALF.w * HALF.h;
  return Array.from({ length: bytes.length / size }, (_, k) => bytes.subarray(k * size, (k + 1) * size));
}
/** How many rows of the video the second of two upper halves has to go up to lie on the first one. */
function rowsApart(a, b) {
  const { w, h } = HALF;
  const off = (dy) => { // the difference over the rows both have
    let sum = 0;
    for (let y = 30; y < h - 30; y += 1) for (let x = 0; x < w; x += 1) sum += Math.abs(a[y * w + x] - b[(y + dy) * w + x]);
    return sum;
  };
  const all = Array.from({ length: 61 }, (_, k) => off(k - 30));
  return 4 * (all.indexOf(Math.min(...all)) - 30);
}

test('a file of his over his words, on the Edit screen', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait } = page;
  const open = async (width) => {
    await page.size(width);
    await page.go(`#/edit/${seed.contentId}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
  };
  const wordOf = (line, n) => evalJs(`Number([...document.querySelectorAll('.ln[data-line="${line}"] [data-w]')].filter((e) => !e.classList.contains('cut'))[${n}].dataset.w)`);
  /** He selects `many` words from the word `from` with the keyboard. */
  const select = async (from, many) => {
    await evalJs(`document.querySelector('.tx [data-w="${from}"]').focus()`);
    for (let i = 1; i < many; i += 1) await page.key('ArrowRight', 'ArrowRight', 39, true);
    await wait(`document.querySelector('.esel [data-sel="clear"]') !== null`);
  };
  const seen = async (name) => {
    if (!SHOTS) return;
    await sleep(250);
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const file = (key) => `.ovp [data-ov-file="ast_${key}"]`;
  const says = (text) => wait(`document.querySelector('.ovp .fxp-say')?.textContent === ${JSON.stringify(text)}`);
  const stands = (key) => wait(`document.querySelector('.ovp [data-ov-place="${key}"]')?.getAttribute('aria-pressed') === 'true'`);
  const still = async () => { await evalJs(`document.querySelector('#e-video').pause()`); await sleep(200); };
  const goTo = async (word) => { await evalJs(`document.querySelector('#e-video').currentTime = ${WORDS[word].start + 0.05}`); };
  const drawn = (x, y, want, by) => wait(`(${near})(${COLOUR(x, y)}, ${JSON.stringify(want)}, ${by ?? 30})`, 30_000);
  const saved = () => wait(`!document.querySelector('.saved')?.innerText.includes('Saving')`);
  const calm = async (width, word, label) => {
    await page.guards(width);
    const small = (await evalJs(TARGETS)).filter((x) => x.h < (width <= 640 ? 43.5 : 39.5));
    assert.deepEqual(small, [], `${label}: controls of ${width <= 640 ? 44 : 40} px`);
    assert.deepEqual(await evalJs(COVERED(word)), { sheetOverPicture: false, sheetOverWord: false, playerOverWord: false, wordOnScreen: true }, `${label}: nothing covers the picture or the word`);
  };
  const strip = () => rectOf(page, '.ovp [data-ov-strip]');
  const startsAt = () => textOf(page, '.ovp .ov-at');
  let first = 0;

  await t.test('the bar over chosen words: hear them, or show something over them; his files come newest first', async () => {
    await open(1440);
    assert.equal(await count(page, '.ov-canvas'), 0);
    assert.deepEqual(page.calls.filter(([, url]) => url.includes('/editor/over')), [], 'nothing is asked before he does');
    first = await wordOf(1, 0);
    await select(first, 8);
    await seen('bar-1440');
    await click(page, '.esel [data-sel="over"]');
    await wait(`document.querySelectorAll('.ovp .ov-file img').length === 5 && [...document.querySelectorAll('.ovp .ov-file img')].every((i) => i.complete && i.naturalWidth > 0)`, 60_000);
    assert.deepEqual(await evalJs(`[...document.querySelectorAll('.ovp [data-ov-file] .nm')].map((e) => e.textContent)`), ['seed packets.png', 'sowing list.png', 'first leaf.mp4', 'sprouts.mp4', 'garden planner.mp4']);
    await calm(1440, first, 'his files at 1440');
    await seen('files-1440');
    await click(page, '.ovp [data-ov-find]');
    await type(page, 'planner');
    await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 1`);
    assert.equal(await evalJs(`document.activeElement?.matches('[data-ov-find]')`), true, 'the field keeps the focus while the list changes');
  });

  await t.test('one press: it stands over the words, and the player shows it with his voice going on', async (t) => {
    await click(page, file('planner'));
    await says('It stands over these words now.');
    await wait(`document.querySelector('.tx .tag.lk-file')?.textContent === 'garden planner.mp4'`);
    await wait(`document.querySelector('.ov-canvas')?.hidden === false && !document.querySelector('#e-video').paused`, 30_000);
    await seen('plays-1440');
    await wait(`document.querySelector('#e-video').paused`, 20_000);
    t.diagnostic(`it stopped ${Math.round((await evalJs(`document.querySelector('#e-video').currentTime`) - WORDS[first + 7].end) * 1000)} ms after the last of the words`);
    assert.equal(await count(page, '#e-tline .blk.lk-file'), 1);
    assert.equal(await count(page, '.btn.k:not([data-sel])'), 1, 'one black button on the screen');
    await calm(1440, first, 'the one that is there at 1440');
    await seen('part-1440');
  });

  await t.test('which part plays: the frame follows the mouse and the arrow keys; one Undo for each', async () => {
    assert.equal(await startsAt(), 'Starts at 0:00');
    const box = await strip();
    const sheet = await rectOf(page, '.ovp');
    assert.ok(box.x > sheet.x && box.x + box.w < sheet.x + sheet.w - 8, `the whole clip lies inside the panel: ${JSON.stringify([box, sheet])}`);
    const mouse = (kind, share) => page.send('Input.dispatchMouseEvent', { type: kind, x: box.x + box.w * share, y: box.y + box.h / 2, button: 'left', buttons: kind === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    await mouse('mousePressed', 0.05);
    for (const share of [0.12, 0.2, 0.3, 0.4]) { await mouse('mouseMoved', share); await sleep(40); }
    await seen('part-drag-1440');
    const held = await startsAt();
    assert.match(held, /^Starts at 0:0[45]/);
    await mouse('mouseReleased', 0.4);
    await saved();
    await wait(`!document.querySelector('#e-video').paused`);
    await still();
    assert.equal(await startsAt(), held, 'it stays where he let go');
    await evalJs(`document.querySelector('.ovp [data-ov-strip]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39, true);
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    await sleep(900);
    await saved();
    const later = await startsAt();
    assert.notEqual(later, held);
    assert.equal(await evalJs(`document.activeElement?.matches('[data-ov-strip]')`), true, 'the strip keeps the focus');
    await click(page, '#e-undo');
    await wait(`document.querySelector('.ovp .ov-at')?.textContent === ${JSON.stringify(held)}`);
    await click(page, '#e-undo');
    await wait(`document.querySelector('.ovp .ov-at')?.textContent === 'Starts at 0:00'`);
  });

  await t.test('where it stands: the three places are seen in the player at once', async () => {
    await still();
    await goTo(first + 3);
    await drawn(60, 960, [0xF3, 0xF1, 0xE7], 60);
    await seen('place-full-1440');
    await click(page, '.ovp [data-ov-place="above"]');
    await stands('above');
    await saved();
    await goTo(first + 3);
    await wait(`${COLOUR(540, 1700)} !== null`);
    await seen('place-above-1440');
    const cap = await evalJs(`(() => { const box = document.querySelector('#e-cap').getBoundingClientRect(); const c = document.querySelector('#e-cap text')?.getBoundingClientRect(); return c ? ((c.top + c.bottom) / 2 - box.top) / box.height * 1920 : null; })()`);
    assert.ok(cap > 600 && cap < 1020, `the caption stands between the picture and his hair (${Math.round(cap)})`);
    await click(page, '.ovp [data-ov-place="print"]');
    await stands('print');
    await saved();
    await goTo(first + 3);
    await wait(`${COLOUR(540, 1700)} === null`);
    await seen('place-print-1440');
    await page.guards(1440);
  });

  await t.test('it is in the real video as it was seen: the same frame of "Preview this section"', { skip: !SHOTS }, async (t) => {
    for (const place of ['print', 'above', 'full']) {
      await click(page, `.ovp [data-ov-place="${place}"]`);
      await stands(place);
      await saved();
      await goTo(first + 3);
      await sleep(600);
      const box = await rectOf(page, '#e-preview .phone');
      const scrolled = await evalJs('({ x: scrollX, y: scrollY })');
      const live = path.join(SHOTS, `live-${place}.png`);
      const shown = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x + scrolled.x, y: box.y + scrolled.y, width: box.w, height: box.h, scale: 2 } });
      fs.writeFileSync(live, Buffer.from(shown.data, 'base64'));
      const db = openDatabase(paths.db);
      try {
        const { rev } = getEditorDraft(db, seed.contentId);
        const section = await renderEditorWindowPreview({ db, secrets: null, settings: getSettings(db), contentId: seed.contentId, rev, from: WORDS[first].start });
        const made = path.join(paths.media, seed.contentId, 'window-preview', `${section.key}.mp4`);
        t.diagnostic(`${place}: section ${section.from} to ${section.to} s`);
        await ffmpeg(['-i', made, '-vf', 'fps=2,scale=216:384,tile=8x2', '-frames:v', '1', path.join(SHOTS, `section-${place}.png`)]);
        const rendered = path.join(SHOTS, `render-${place}.png`);
        const at = await evalJs(`document.querySelector('#e-video').currentTime`);
        await ffmpeg(['-ss', String(Math.max(0, at - WORDS[first].start)), '-i', made, '-frames:v', '1', rendered]);
        await ffmpeg(['-i', live, '-i', rendered, '-filter_complex', '[0:v]scale=540:960[a];[1:v]scale=540:960[b];[a][b]hstack', '-frames:v', '1', path.join(SHOTS, `live-and-render-${place}.png`)]);
        for (const f of [live, rendered]) fs.rmSync(f);
      } finally { db.close(); }
    }
  });

  await t.test('while it plays nothing is asked of the app (but the regular look at its work, every 15 seconds)', async () => {
    await still();
    await sleep(500);
    const before = page.calls.length;
    await click(page, '.ovp [data-ov-do="play"]');
    await wait(`!document.querySelector('#e-video').paused`);
    await wait(`document.querySelector('.ovp [data-ov-do="play"]').textContent === 'Stop'`);
    await wait(`document.querySelector('#e-video').paused`, 20_000);
    assert.deepEqual(page.calls.slice(before).filter(([, url]) => url.includes('/api/') && !url.includes('/api/jobs?')).map(([, url]) => new URL(url).pathname), []);
    await wait(`document.querySelector('.ovp [data-ov-do="play"]').textContent === 'Play these words'`);
  });

  await t.test('a clip that is too short says so beside the part, and one press shortens the words', async () => {
    await click(page, '.ovp [data-ov-do="other"]');
    await wait(`document.querySelector('${file('planner')} .ov-use') !== null`);
    await seen('other-1440');
    await click(page, file('shortleaf'));
    await wait(`document.querySelector('.ov-short')?.textContent.includes('This clip is 1.5 s')`, 30_000);
    await still();
    await seen('short-1440');
    const words = await count(page, '.tx .ins.lk-file .w');
    await click(page, '.ovp [data-ov-do="fewer"]');
    await says('It stands over fewer words now, so it moves until the end.');
    await wait(`document.querySelector('.ov-short') === null`);
    assert.ok(await count(page, '.tx .ins.lk-file .w') < words);
  });

  await t.test('other words: a press on the first and on the last one, then "Put it here"', async () => {
    await click(page, '.ovp [data-ov-do="move"]');
    await wait(`document.querySelector('.ovp [data-ov-do="here"]')?.getAttribute('aria-disabled') === 'true'`);
    const [a, b] = [await wordOf(3, 1), await wordOf(3, 7)];
    await click(page, `.tx [data-w="${a}"]`);
    await click(page, `.tx [data-w="${b}"]`);
    await wait(`document.querySelectorAll('.tx .w.sel').length === 7`);
    assert.deepEqual(await evalJs(`[...document.querySelectorAll('.esel button')].map((e) => e.textContent)`), ['Put it here', 'Clear']);
    await seen('move-1440');
    await click(page, '.ovp [data-ov-do="here"]');
    await says('It stands over the new words now.');
    assert.equal(await count(page, '.tx .w.cut'), 0, 'no word was cut');
    assert.equal(await evalJs(`document.querySelector('.tx .tag.lk-file').dataset.over`), String(a));
  });

  await t.test('Take it off, Undo, and the tag opens it again', async () => {
    await still();
    await click(page, '.ovp [data-ov-do="off"]');
    await wait(`document.querySelector('.ovp') === null && document.querySelector('.tag.lk-file') === null`);
    await click(page, '#e-undo');
    await wait(`document.querySelector('.tx .tag.lk-file') !== null`);
    await click(page, '.tx .tag.lk-file');
    await wait(`document.querySelector('.ovp h2')?.textContent === 'Your clip'`);
    await page.key('Escape', 'Escape', 27);
    await wait(`document.querySelector('.ovp') === null`);
    assert.equal(await evalJs(`document.activeElement?.matches('.tag.lk-file')`), true, 'the focus goes back to where it was opened');
  });

  await t.test('"Play these words" plays from the first of them to the last', async (t) => {
    const from = await wordOf(4, 2);
    await select(from, 4);
    await click(page, '.esel [data-sel="play"]');
    await wait(`!document.querySelector('#e-video').paused`);
    const at = await evalJs(`document.querySelector('#e-video').currentTime`);
    await wait(`document.querySelector('#e-video').paused`, 20_000);
    const end = await evalJs(`document.querySelector('#e-video').currentTime`);
    t.diagnostic(`from ${at.toFixed(2)} to ${end.toFixed(2)} s; the words: ${WORDS[from].start} to ${WORDS[from + 3].end} s`);
    assert.ok(at >= WORDS[from].start - 0.05 && end <= WORDS[from + 3].end + 0.15);
    await click(page, '.esel [data-sel="clear"]');
  });

  await t.test('a new picture is brought in on the spot and stands over the words', async () => {
    first = await wordOf(0, 4); // nothing stands over the first second
    await select(first, 5);
    await click(page, '.esel [data-sel="over"]');
    await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 5`);
    await click(page, '.ovp [data-ov-do="bring"]');
    await wait(`document.querySelector('input[data-fl-choose]') !== null`);
    const { root } = await page.send('DOM.getDocument', {});
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[data-fl-choose]' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [seed.fresh] });
    await wait(`document.querySelector('#e-ovadd').open && document.querySelector('#e-ovadd form') !== null`);
    await seen('bring-1440');
    await click(page, '#e-ovadd input[value="screenshot"]');
    await click(page, '#e-ovadd input[value="owned"]');
    await answer(page, '#e-ovadd [data-send]');
    await says('It stands over these words now.');
    await wait(`[...document.querySelectorAll('.tx .tag.lk-file')].some((e) => e.textContent === 'new_packets.png')`);
    await still();
    await goTo(first + 2);
    await seen('two-1440');
    await page.guards(1440);
  });

  await t.test('a web page: its link, one press, and its picture stands over the words', async () => {
    const asked = await intercept(page, '*/pages/capture', (request) => {
      const { url, tall } = JSON.parse(request.postData);
      assert.deepEqual([url, tall], ['https://example.org/seeds', true]);
      const db = openDatabase(paths.db);
      try { addFile(db, seed.contentId, 'ast_page', 'page_still', { onDisk: false, file: seed.page, name: 'example.org (2026-12-20).png' }); } finally { db.close(); }
      return okJson({ asset: { id: 'ast_page' }, page: {} });
    });
    const word = await wordOf(2, 0);
    await select(word, 6);
    await click(page, '.esel [data-sel="over"]');
    await click(page, '.ovp [data-ov-do="web"]');
    await wait(`document.activeElement?.id === 'ov-weblink'`);
    await click(page, '.ovp [data-ov-do="getpage"]');
    await wait(`document.querySelector('.ovp .ov-web .fxp-note') !== null`);
    await calm(1440, word, 'the link of a web page at 1440');
    await seen('web-1440');
    await click(page, '#ov-weblink');
    await type(page, 'https://example.org/seeds');
    await click(page, '.ovp [data-ov-do="getpage"]');
    await says('It stands over these words now.');
    await asked.off();
    await wait(`document.querySelector('.ov-canvas')?.hidden === false && !document.querySelector('#e-video').paused`, 30_000);
    await still();
    await goTo(word + 2);
    await sleep(300);
    await seen('page-1440');
    await page.guards(1440);
    await click(page, '.ovp [data-ov-do="off"]');
    await wait(`document.querySelector('.ovp') === null`);
    await saved();
    await wait(`document.querySelector('[data-part="changed"]') !== null`);
    await click(page, '[data-part="changed"]');
    await wait(`!document.querySelector('#e-video').paused`);
    await seen('changed-1440');
    await wait(`document.querySelector('#e-video').paused`, 20_000);
  });

  await t.test('a tall picture above him: the panel says which place suits it, and the player moves it down as the section of the video does', { skip: !SHOTS }, async (t) => {
    const db = openDatabase(paths.db);
    try {
      const [list, tall] = ['sowing list.png', 'half a list.png'].map((name) => path.join(paths.uploads, 'garden', name));
      await ffmpeg(['-i', list, '-vf', 'crop=900:1200:0:0', tall]); // it goes from its top to its end while he says one sentence
      addFile(db, null, 'ast_tall', 'screenshot', { onDisk: false, file: tall, name: 'half a list.png' });
      await open(1440);
      const word = await wordOf(2, 0);
      await select(word, 11);
      await click(page, '.esel [data-sel="over"]');
      await wait(`document.querySelector('${file('tall')}') !== null`);
      await click(page, file('tall'));
      await says('It stands over these words now.');
      await wait(`document.querySelector('.ovp')?.textContent.includes('This picture is tall: "Fills the picture" shows it best. Above you it goes slowly from its top to its end.')`, 30_000);
      await click(page, '.ovp [data-ov-place="above"]');
      await stands('above');
      await saved();
      await calm(1440, word, 'a tall picture at 1440');
      await seen('tall-1440');
      await still();
      const { rev } = getEditorDraft(db, seed.contentId);
      const section = await renderEditorWindowPreview({ db, secrets: null, settings: getSettings(db), contentId: seed.contentId, rev, from: WORDS[word].start });
      const made = path.join(paths.media, seed.contentId, 'window-preview', `${section.key}.mp4`);
      const frames = await upperHalves(made);
      const shown = [];
      for (const at of [0.4, 1.4, 1.9, 2.5, 3.6]) {
        await evalJs(`document.querySelector('#e-video').currentTime = ${WORDS[word].start + at}`);
        await wait(`!document.querySelector('#e-video').seeking`);
        await sleep(300);
        const live = path.join(SHOTS, `tall-${at}-live.png`);
        fs.writeFileSync(live, Buffer.from((await evalJs(`document.querySelector('.ov-canvas').toDataURL('image/png')`)).split(',')[1], 'base64'));
        shown.push({ at, live, half: (await upperHalves(live))[0] });
      }
      // the section begins with the end of the pause before his first word: some frames, the same for every moment
      const leads = Array.from({ length: 16 }, (_, lead) => shown.map(({ at, half }) => rowsApart(half, frames[Math.round(at * 30) + lead])));
      const worst = (rows) => Math.max(...rows.map(Math.abs));
      const lead = leads.reduce((best, rows, k) => (worst(rows) < worst(leads[best]) ? k : best), 0);
      t.diagnostic(`the section begins ${lead} frames before his first word; then the player and the video are ${leads[lead].join(', ')} rows apart`);
      assert.ok(worst(leads[lead]) <= 16, `${leads[lead].join(', ')} rows apart`); // two frames of its way
      const pairs = [];
      for (const { at, live } of shown) {
        const video = path.join(SHOTS, `tall-${at}-video.png`);
        await ffmpeg(['-ss', String(at + lead / 30), '-i', made, '-frames:v', '1', video]);
        pairs.push(live, video);
      }
      await ffmpeg([...pairs.flatMap((f) => ['-i', f]), '-filter_complex', `${pairs.map((_, i) => `[${i}:v]scale=216:384,setsar=1[p${i}]`).join(';')};${pairs.map((_, i) => `[p${i}]`).join('')}hstack=${pairs.length}`, '-frames:v', '1', path.join(SHOTS, 'tall-player-and-video.png')]);
      for (const f of pairs) fs.rmSync(f);
      await click(page, '.ovp [data-ov-do="off"]');
      await wait(`document.querySelector('.ovp') === null`);
      await saved();
    } finally { // the cases below find his files as they were
      db.run('DELETE FROM assets WHERE id = ?', 'ast_tall');
      db.close();
    }
  });

  for (const width of [1280, 1100, 760, 390, 320]) {
    await t.test(`${width}: the panel covers neither the picture nor the words, and every control can be hit`, async () => {
      await open(width);
      await click(page, '.tx .tag.lk-file');
      await wait(`document.querySelector('.ovp [data-ov-do="off"]') !== null && document.querySelector('.ov-canvas')?.hidden === false`, 30_000);
      await calm(width, first, `the one that is there at ${width}`);
      await seen(`there-${width}`);
      if (width === 390) {
        const [sheet, play] = [await rectOf(page, '.ovp'), await rectOf(page, '.ovp [data-ov-do="play"]')];
        assert.ok(play.h >= 43.5 && play.y + play.h <= sheet.y + sheet.h - 6, `the black button is whole in the sheet: it ends at ${Math.round(play.y + play.h)}, the sheet at ${Math.round(sheet.y + sheet.h)}`);
      }
      await click(page, '.ovp [data-ov-do="other"]');
      await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 7 && [...document.querySelectorAll('.ovp .ov-file img')].every((i) => i.complete)`);
      await calm(width, first, `his files at ${width}`);
      await seen(`files-${width}`);
      if (width === 390) {
        await click(page, '.ovp [data-ov-do="web"]');
        await wait(`document.activeElement?.id === 'ov-weblink'`);
        const sheet = await rectOf(page, '.ovp');
        assert.ok(sheet.y <= 1 && sheet.y + sheet.h >= 843, `the link of a web page has the whole phone: ${JSON.stringify(sheet)}`);
        await seen('web-390');
      }
      await page.key('Escape', 'Escape', 27);
      await wait(`document.querySelector('.ovp') === null`);
    });
  }

  await t.test('the tools of a sentence: one way in, and what stands there', async () => {
    for (const width of [1440, 390]) {
      await open(width);
      for (const [line, name] of [[2, 'free'], [0, 'taken']]) {
        await click(page, `.ln[data-line="${line}"] [data-goline]`);
        await wait(`document.querySelector('.edock .ov-row') !== null`);
        const tall = (await rectOf(page, '.tx .edock')).h;
        assert.ok(tall <= (width <= 640 ? 470 : 285), `${width}, ${name}: the tools are ${Math.round(tall)} px high`);
        await seen(`tools-${name}-${width}`);
      }
      await page.guards(width);
    }
  });

  await t.test('other words: the search box is empty again, and all his files are there', async () => {
    await open(1440);
    await select(await wordOf(2, 0), 6);
    await click(page, '.esel [data-sel="over"]');
    await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 7`);
    await click(page, '.ovp [data-ov-find]');
    await type(page, 'planner');
    await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 1`);
    await select(await wordOf(4, 0), 5);
    await click(page, '.esel [data-sel="over"]');
    await wait(`document.querySelectorAll('.ovp [data-ov-file]').length === 7`);
    assert.equal(await evalJs(`document.querySelector('.ovp [data-ov-find]').value`), '');
  });

  await t.test('with less movement asked for nothing starts by itself', async () => {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open(1440);
    const word = await wordOf(4, 0);
    await select(word, 5);
    await click(page, '.esel [data-sel="over"]');
    await click(page, file('sprouts'));
    await says('It stands over these words now.');
    await sleep(2600);
    assert.equal(await evalJs(`document.querySelector('#e-video').paused`), true);
    await wait(`document.querySelector('.ov-canvas')?.hidden === false`);
    await page.guards(1440);
  });

  await t.test('on a phone: a finger that scrolls the page over the strip changes nothing, one that goes sideways moves the part', async (t) => {
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await open(390);
    await click(page, `.tx .tag.lk-file[data-over="${await wordOf(4, 0)}"]`);
    await wait(`document.querySelector('.ovp [data-ov-strip]') !== null && document.querySelector('.ovp .ov-at') !== null`, 30_000);
    await still();
    await evalJs(`(() => { window.taken = 0; document.addEventListener('pointercancel', () => { window.taken += 1; }, true); })()`);
    const before = page.calls.length;
    const changes = () => page.calls.slice(before).filter(([method, url]) => method !== 'GET' && url.includes('/api/')).length;
    const from = await startsAt();
    const finger = async (points) => {
      const box = await strip();
      const at = ([x, y]) => [{ x: box.x + box.w * x, y: box.y + box.h / 2 + y }];
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(points[0]) });
      for (const p of points.slice(1)) { await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p) }); await sleep(40); }
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(700);
    };
    await finger([[0.9, 0], [0.9, -20], [0.9, -45], [0.9, -80], [0.9, -120]]);
    t.diagnostic(`the browser took ${await evalJs('window.taken')} finger for the page`);
    assert.deepEqual([await startsAt(), changes()], [from, 0]);
    await finger([[0.3, 0], [0.4, 0], [0.55, 0], [0.7, 0]]);
    await saved();
    assert.notEqual(await startsAt(), from);
    assert.equal(changes(), 1);
    await seen('finger-390');
  });
});
