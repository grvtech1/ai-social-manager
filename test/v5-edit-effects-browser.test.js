// Effects on the Edit screen in a real browser on a throw-away server, with a made-up recording (the cartoon presenter of
// the app on a drawn wall) and made-up words. Real keys and a real mouse: two presses from chosen words to an effect that
// plays, by keyboard and by mouse (phone); adjust, undo, a second effect, an effect of a newer app, remove; five widths
// with no sideways scroll, targets of 40 px (44 on a phone) and nothing of the panel over the player or the word; no style
// attribute, no script error. Measures the frames drawn a second and the time from the press to the first drawn picture.
// Screenshots only with ASM_SHOTS_DIR.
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
import { newId, nowIso } from '../src/core/util.js';
import { FILLED, wordsOf } from './editor-ai-pass-helpers.js';
import { scanOf } from './room-fixture.js';
import { click, count, rectOf, rewrite, skip as noBrowser, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';

/** A second made-up recording for "Suggest places": a number (the app already pops it up, so no stamp), a turn, and
 *  stretches where nothing happens. Every sentence is different, so each one is found in the recording. */
const TOLD = wordsOf(['Seeds sleep inside tiny brown shells all winter long.',
  'we walk slowly past the old wooden shed and look around.', 'a narrow path runs down to the quiet little river.', 'soft rain has been falling on these hills since morning.',
  'Almost 90% of them wake up in spring.', 'my neighbour keeps a small notebook of every single bed.',
  'lekin the cold ones keep waiting for weeks.', 'birds pick at the loose soil beside the garden wall.'].map((s) => [s, 0.5]));
const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');

/** A quiet room with a tone under each word: the join cuts his pauses on the sound. A .wav file. */
function spokenSound(name, words, seconds) {
  const RATE = 16_000;
  const data = Buffer.alloc(RATE * seconds * 2);
  for (const { start, end } of words) for (let n = Math.round(start * RATE); n < Math.round(end * RATE); n += 1) data.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 220 * n) / RATE)), n * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  const file = path.join(paths.media, `${name}.wav`);
  fs.writeFileSync(file, Buffer.concat([head, data]));
  return file;
}

/** The take: a drawn wall with a shelf and the app's own cartoon presenter. No person. */
async function drawnTake(name, words, seconds) {
  const file = path.join(paths.media, `${name}.mp4`);
  const wall = 'drawbox=x=0:y=300:w=540:h=10:color=0x8A7A58:t=fill,drawbox=x=40:y=180:w=46:h=120:color=0xC0342B:t=fill,drawbox=x=96:y=205:w=34:h=95:color=0x1F2A5C:t=fill,drawbox=x=140:y=170:w=54:h=130:color=0xFFD23F:t=fill,drawbox=x=380:y=220:w=100:h=80:color=0x12688F:t=fill';
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xEFE6D0:s=540x960:r=30:d=${seconds}`, '-i', path.resolve('public/v5/look/me.webp'),
    '-i', spokenSound(name, words, seconds), '-filter_complex', `[0:v]${wall}[w];[1:v]scale=580:-2[me];[w][me]overlay=-20:H-h+14,format=yuv420p[v]`,
    '-map', '[v]', '-map', '2:a', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-c:a', 'aac', file]);
  return file;
}

async function recorded(db, name, title, words) {
  const seconds = Math.ceil(words.at(-1).end + 1);
  const file = await drawnTake(name, words, seconds);
  const { contentId } = createRecording(db, getSettings(db), { title, language: 'hinglish' });
  const meta = { takeLook: { seconds }, takeFace: scanOf({ hair: 430, face: 768, seconds }), transcript: { source: 'made up', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), file, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  return contentId;
}

const prepare = async (db) => ({
  contentId: await recorded(db, 'fx-take', 'Seeds in the soil', FILLED),
  suggestId: await recorded(db, 'fx-told', 'Seeds that wait', TOLD),
});

const TARGETS = `[...document.querySelectorAll('.fxp button, .fxp summary, .fxp input:not([type=checkbox]), .fxp .fxp-tg')]
  .filter((e) => e.getClientRects().length).map((e) => ({ h: e.getBoundingClientRect().height, what: (e.textContent || e.type || '').slice(0, 30) }))`;

const COVERED = (word) => `(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const meet = (a, b) => Boolean(a && b) && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const sheet = r('.fxp'), picture = r('#e-preview .phone'), w = r('.tx [data-w="${word}"]');
  return { sheetOverPicture: meet(sheet, picture), sheetOverWord: meet(sheet, w), playerOverWord: matchMedia('(max-width: 1100px)').matches && meet(r('#e-preview'), w), wordOnScreen: Boolean(w) && w.top >= 0 && w.bottom <= innerHeight };
})()`;

/** Frames drawn while the canvas is on screen, a second, over `ms` of the loop. */
const FPS = (ms) => `new Promise((done) => {
  const c = document.querySelector('.fx-canvas'); let shown = 0, frames = 0, last = performance.now(), drawn = Number(c.dataset.drawn); const end = last + ${ms};
  const step = (now) => {
    const n = Number(c.dataset.drawn);
    if (!c.hidden) { shown += now - last; frames += n - drawn; }
    drawn = n; last = now;
    if (now < end) requestAnimationFrame(step); else done({ fps: shown ? frames / (shown / 1000) : 0, shownMs: Math.round(shown), frames });
  };
  requestAnimationFrame(step);
})`;

test('effects on the Edit screen', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed, shot } = await startKit(t, { prepare });
  const { evalJs, wait } = page;
  const tags = () => evalJs(`[...document.querySelectorAll('.tx .ln .fxtag')].map((e) => e.textContent.trim())`);
  const tagsAre = (list) => wait(`JSON.stringify([...document.querySelectorAll('.tx .ln .fxtag')].map((e) => e.textContent.trim())) === ${JSON.stringify(JSON.stringify(list))}`);
  const playing = () => wait(`(() => { const c = document.querySelector('.fx-canvas'); return Boolean(c && c.dataset.firstMs !== undefined); })()`, 60_000);
  const open = async (width, id = seed.contentId) => {
    await page.size(width);
    await page.go(`#/edit/${id}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
  };
  const wordOf = (line, n) => evalJs(`Number([...document.querySelectorAll('.ln[data-line="${line}"] [data-w]')].filter((e) => !e.classList.contains('cut'))[${n}].dataset.w)`);
  const calm = async (width, word, label) => {
    await page.guards(width);
    const small = (await evalJs(TARGETS)).filter((x) => x.h < (width <= 640 ? 43.5 : 39.5));
    assert.deepEqual(small, [], `${label}: controls of ${width <= 640 ? 44 : 40} px`);
    const over = await evalJs(COVERED(word));
    assert.deepEqual(over, { sheetOverPicture: false, sheetOverWord: false, playerOverWord: false, wordOnScreen: true }, `${label}: nothing covers the picture or the word`);
  };
  // a phone or a narrow window: what he sees, not the whole page laid out (the sticky picture would sit mid page)
  const seen = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  let word = 0;

  await t.test('nothing of the effects is loaded before the first press', async () => {
    await open(1440);
    assert.deepEqual(page.calls.filter(([, url]) => url.includes('/fx/')), []);
    assert.equal(await count(page, '.fx-canvas'), 0);
  });

  await t.test('keyboard: Add effect, then the effect, and it plays', async (t) => {
    word = await wordOf(1, 2);
    await evalJs(`document.querySelector('.tx [data-w="${word}"]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39, true);
    await wait(`document.querySelector('[data-sel="fx"]') !== null`);
    await evalJs(`document.querySelector('[data-sel="fx"]').focus()`);
    await evalJs(`window.__long = []; new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({ type: 'longtask' });`);
    await page.key('Enter', 'Enter', 13); // press 1
    await wait(`document.activeElement?.dataset?.fxLib === 'zoom'`, 60_000);
    t.diagnostic(`long tasks while the panel opened the first time: [${await evalJs('window.__long.join()')}] ms`);
    await playing(); // focus alone tries it on his words
    t.diagnostic(`long tasks with the first drawing on his words: [${await evalJs('window.__long.join()')}] ms`);
    assert.deepEqual(await tags(), [], 'trying it saves nothing');
    await page.key('Enter', 'Enter', 13); // press 2
    await tagsAre(['Zoom in, medium']);
    await wait(`document.activeElement?.dataset?.fxDo === 'play'`);
    await wait(`document.querySelector('.fxp-say')?.textContent === 'Added. It is in your draft, not in the video yet.'`);
    await playing();
    t.diagnostic(`first picture after the press: ${await evalJs(`document.querySelector('.fx-canvas').dataset.firstMs`)} ms`);
    t.diagnostic(`graphics: ${await evalJs(`(() => { const g = document.createElement('canvas').getContext('webgl2'); const d = g.getExtension('WEBGL_debug_renderer_info'); return String(g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER)); })()`)}`);
    assert.match(await textOf(page, '.fx-listed'), /^Effects in this edit: Zoom in on "/);
    await calm(1440, word, 'adjust at 1440');
    await shot('tags-and-adjust-1440');
  });

  await t.test('frames drawn a second while it plays, panel open', async () => {
    const got = await evalJs(FPS(9000));
    t.diagnostic(`1440: ${got.fps.toFixed(1)} frames a second (${got.frames} frames in ${got.shownMs} ms on screen)`);
    if (got.shownMs <= 1000) t.diagnostic(await evalJs(`JSON.stringify({ hidden: document.querySelector('.fx-canvas').hidden, paused: document.querySelector('#e-video').paused, at: document.querySelector('#e-video').currentTime, drawn: document.querySelector('.fx-canvas').dataset.drawn, panel: document.querySelector('.fxp')?.textContent.slice(0, 300) })`));
    assert.ok(got.shownMs > 1000, 'the effect was on screen');
    assert.ok(got.fps >= 24, `${got.fps.toFixed(1)} frames a second`);
  });

  await t.test('adjust: a simple choice, Fine tune with a slider, Reset, Undo and Redo', async () => {
    await click(page, '.fxp [data-fx-set="size"][data-v="big"]');
    await tagsAre(['Zoom in, big']);
    await click(page, '.fxp-fine summary');
    await evalJs(`document.querySelector('.fxp [data-fx-range="blur"]').focus()`);
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    await wait(`document.querySelector('.fxp [data-fx-reset="blur"]') !== null`);
    assert.equal(await textOf(page, '.fxp [data-fx-out="blur"]'), '65 percent');
    assert.equal(await evalJs('document.activeElement?.dataset?.fxRange'), 'blur', 'the slider keeps the focus');
    await shot('adjust-fine-1440');
    await click(page, '.fxp [data-fx-reset="blur"]');
    await wait(`document.querySelector('.fxp [data-fx-reset="blur"]') === null`);
    await click(page, '#e-undo');
    await wait(`document.querySelector('.fxp [data-fx-out="blur"]')?.textContent === '65 percent'`);
    await click(page, '#e-undo');
    await click(page, '#e-undo');
    await tagsAre(['Zoom in, medium']);
    assert.equal(await evalJs(`document.querySelector('.fxp [data-fx-set="size"][aria-pressed="true"]').dataset.v`), 'medium', 'the panel follows');
    await click(page, '#e-redo');
    await tagsAre(['Zoom in, big']);
  });

  await t.test('a second effect on the same words: the library says why one cannot be here', async () => {
    await click(page, '.fxp [data-fx-do="another"]');
    await wait(`document.querySelector('.fxp [data-fx-lib="whip"]') !== null`);
    assert.equal(await evalJs(`document.querySelector('.fxp [data-fx-lib="zoom"]').getAttribute('aria-disabled')`), 'true');
    assert.match(await textOf(page, '#fxr-zoom'), /These words already have Zoom in\./);
    assert.match(await textOf(page, '#fxr-marker'), /You give its web page next\./);
    await wait(`[...document.querySelectorAll('.fxp img')].every((i) => i.complete && i.naturalWidth > 0)`, 20_000); // every small picture is there
    await calm(1440, word, 'library at 1440');
    await shot('library-1440');
    // a stamp needs room above his hair: he and his wall come down with it while it is only tried, and go back with the next card
    const try_ = (effect) => evalJs(`document.querySelector('.fxp [data-fx-lib="${effect}"]').focus()`);
    const down = (is) => wait(`parseFloat(getComputedStyle(document.querySelector('#e-preview .phone')).getPropertyValue('--his-down')) ${is}`);
    const before = await evalJs(`parseFloat(getComputedStyle(document.querySelector('#e-preview .phone')).getPropertyValue('--his-down')) || 0`); // his title may need some rows already
    await try_('stamp');
    await down(`> ${before + 0.5}`);
    await shot('stamp-tried-1440');
    await try_('whip');
    await down(`=== ${before}`);
    await click(page, '.fxp [data-fx-lib="stamp"]');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 2`);
    await wait(`document.querySelector('.fxp [data-fx-text="word"]') !== null`);
    await shot('two-effects-1440');
    await click(page, '.fxp [data-fx-do="close"]');
    await wait(`document.querySelector('.fxp') === null`);
    await click(page, '[data-tab="effects"]');
    await shot('effects-tab-1440');
    await click(page, '[data-tab="all"]');
  });

  await t.test('keys on a tag: arrows move it, Delete removes it, Undo brings it back', async () => {
    const id = await evalJs(`document.querySelector('.tx .fxtag').dataset.fx`);
    const before = await textOf(page, '.fx-listed');
    await evalJs(`document.querySelector('.tx [data-fx="${id}"]').focus()`);
    await page.key('ArrowRight', 'ArrowRight', 39);
    await wait(`document.querySelector('.fx-listed').textContent !== ${JSON.stringify(before)}`);
    assert.equal(await evalJs('document.activeElement?.dataset?.fx'), id, 'the focus stays on the tag');
    await page.key('Delete', 'Delete', 46);
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 1`);
    await click(page, '#e-undo');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 2`);
  });

  await t.test('an effect of a newer app: shown with its reason, can be moved and removed, breaks nothing', async () => {
    const off = await rewrite(page, '*/api/content/*/editor', (data) => ({
      ...data,
      project: { ...data.project, package: { ...data.project.package, editSettings: { ...data.project.package.editSettings, effects: data.project.package.editSettings.effects.map((e, i) => (i ? e : { ...e, effect: 'sparkle', v: 9 })) } } },
      effectNotes: [{ id: data.project.package.editSettings.effects[0].id, effect: 'sparkle', drawn: false, message: 'This app does not know this effect, so it is not drawn.' }],
    }));
    await open(1440);
    await wait(`document.querySelector('.tx .fxtag.look') !== null`);
    assert.match(await textOf(page, '.tx .fxtag.look'), /Newer effect(, \w+)?\s+Not in video/);
    await click(page, '.tx .fxtag.look');
    await wait(`document.querySelector('.fxp [data-fx-do="remove"]') !== null`);
    assert.match(await textOf(page, '.fxp'), /so it is not drawn/);
    assert.equal(await count(page, '.fxp [data-fx-set], .fxp [data-fx-do="play"]'), 0);
    assert.equal(await count(page, '.fxp [data-fx-move]'), 2);
    await page.guards(1440);
    await shot('left-out-1440');
    await off.off();
  });

  await t.test('the second pack is offered with its pictures, and a number tag is drawn on his words', async (t) => {
    await open(1440);
    const had = (await tags()).length;
    await click(page, '.ln[data-line="4"] [data-goline]');
    await wait(`document.querySelector('[data-fxline="4"]') !== null`);
    await click(page, '[data-fxline="4"]');
    await wait(`document.querySelector('.fxp [data-fx-lib="tag"]') !== null`, 60_000);
    const offered = await textOf(page, '.fxp');
    for (const name of ['Torn paper', 'Print roll', 'Hand circle', 'Number tag', 'Tilt card']) assert.ok(offered.includes(name), name);
    await evalJs(`document.querySelector('.fxp').scrollTop = document.querySelector('.fxp').scrollHeight`);
    await wait(`[...document.querySelectorAll('.fxp img')].every((i) => i.complete && i.naturalWidth > 0)`, 20_000);
    await shot('library-pack2-1440');
    await click(page, '.fxp [data-fx-lib="tag"]');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === ${had + 1}`);
    await wait(`document.querySelector('.fxp [data-fx-set="number"]') !== null`);
    await click(page, '.fxp [data-fx-set="number"][data-v="3"]');
    await wait(`document.querySelector('.fxp [data-fx-set="number"][data-v="3"]').getAttribute('aria-pressed') === 'true'`);
    // the new effect already plays round by itself (a press on the button would stop it)
    await wait(`document.querySelector('.fxp [data-fx-do="play"]').textContent === 'Stop'`, 30_000);
    await wait(`(() => { const c = document.querySelector('.fx-canvas'); return Boolean(c && !c.hidden && c.dataset.part !== undefined); })()`, 30_000);
    await sleep(600);
    await page.guards(1440);
    assert.deepEqual((await evalJs(TARGETS)).filter((x) => x.h < 39.5), [], 'controls of 40 px');
    await shot('tag-1440');
    await click(page, '.fxp [data-fx-do="close"]');
    await click(page, '#e-undo');
    await click(page, '#e-undo');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === ${had}`);
  });

  await t.test('the stamp word field stays the same one while its word is saved, so a phone keeps the keyboard', async () => {
    await open(1440);
    await evalJs(`[...document.querySelectorAll('.tx .ln .fxtag')].find((e) => e.textContent.trim().startsWith('Stamp')).click()`);
    await wait(`document.querySelector('.fxp [data-fx-text="word"]') !== null`, 30_000);
    await evalJs(`(() => { const f = document.querySelector('.fxp [data-fx-text="word"]'); window.__field = f; f.focus(); f.select(); })()`);
    await page.send('Input.insertText', { text: 'NAYA' });
    await wait(`document.querySelector('.fxp [data-fx-reset="word"]') !== null`); // drawn anew with the saved word
    await sleep(1500);
    assert.equal(await evalJs(`window.__field.isConnected && document.activeElement === window.__field && window.__field.value`), 'NAYA');
    await page.guards(1440);
    await click(page, '.fxp [data-fx-do="close"]');
    await click(page, '#e-undo');
  });

  for (const width of [390, 320]) {
    await t.test(`phone ${width}: the dock's Add effect, then the effect`, async () => {
      await open(width);
      await evalJs(`document.querySelector('.ln[data-line="3"]').scrollIntoView({ block: 'center' })`);
      for (let i = 0; i < 3; i += 1) { // the sentence may still be chosen from the last width: a press then closes its dock
        await sleep(500);
        if (await count(page, '[data-fxline="3"]')) break;
        await click(page, '.ln[data-line="3"] [data-goline]');
      }
      if (!(await count(page, '[data-fxline="3"]'))) {
        t.diagnostic(await evalJs(`(() => { const b = document.querySelector('.ln[data-line="3"] [data-goline]'); const r = b.getBoundingClientRect(); return JSON.stringify({ rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 100), docks: document.querySelectorAll('.edock').length, scale: visualViewport.scale, wide: [innerWidth, document.documentElement.scrollWidth], over: [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map((e) => e.tagName + '.' + e.className), sheet: document.querySelectorAll('.fxp').length, line: document.querySelector('.ln[data-line="3"]').className }); })()`));
        await shot(`dock-${width}`);
      }
      await wait(`document.querySelector('[data-fxline="3"]') !== null`);
      await click(page, '[data-fxline="3"]'); // press 1
      await wait(`document.querySelector('.fxp [data-fx-lib="push"]') !== null`, 60_000);
      const first = await wordOf(3, 0);
      assert.ok(await count(page, '.fxp [data-fx-word][aria-pressed="true"]') > 1, 'the whole sentence is chosen at first');
      await sleep(300);
      await calm(width, first, `library at ${width}`);
      await seen(`library-${width}`);
      const had = (await tags()).length;
      await click(page, `.fxp [data-fx-lib="${width === 390 ? 'push' : 'snap'}"]`); // press 2
      await wait(`document.querySelectorAll('.tx .ln .fxtag').length === ${had + 1}`);
      await playing();
      await sleep(300);
      await calm(width, first, `adjust at ${width}`);
      const picture = await rectOf(page, '#e-preview .phone');
      assert.ok(picture.h >= 200, `the picture is shown larger (${Math.round(picture.h)} px)`);
      await seen(`adjust-${width}`);
      if (width === 390) {
        const got = await evalJs(FPS(8000));
        t.diagnostic(`390: ${got.fps.toFixed(1)} frames a second (${got.frames} frames in ${got.shownMs} ms on screen)`);
      }
      await page.key('Escape', 'Escape', 27);
      await wait(`document.querySelector('.fxp') === null`);
    });
  }

  const slips = () => evalJs(`[...document.querySelectorAll('.fxp [data-fx-slip="add"]')].map((e) => e.dataset.of)`);
  const suggest = async () => {
    await click(page, '[data-tab="effects"]');
    await click(page, '[data-fx-suggest]');
    await wait(`document.querySelector('.fxp .fxs, .fxp .fxp-help') !== null && document.querySelector('.fxp .fxp-help').textContent !== 'Loading the effects.'`, 60_000);
  };

  await t.test('Suggest places by keyboard: See it saves nothing, Add, Undo, No thanks, and it stays refused after a reload', async () => {
    await open(1440, seed.suggestId);
    await click(page, '[data-tab="effects"]');
    await evalJs(`document.querySelector('[data-fx-suggest]').focus()`);
    await page.key('Enter', 'Enter', 13);
    await wait(`document.activeElement?.dataset?.fxSlip === 'see'`, 60_000);
    const offered = await slips();
    t.diagnostic(`offered: ${await textOf(page, '.fxp .fxs-list')}`);
    assert.ok(offered.length >= 2 && offered.length <= 3 && offered.includes('snap'), offered.join());
    assert.equal(offered.includes('stamp'), true, 'nothing pops up on 90% by itself in his recording, so a stamp is offered');
    const first = offered[0];
    await page.guards(1440);
    assert.deepEqual((await evalJs(TARGETS)).filter((x) => x.h < 39.5), [], 'controls of 40 px');
    await wait(`[...document.querySelectorAll('.fxs img')].every((i) => i.complete && i.naturalWidth > 0)`, 20_000); // every small picture is there
    await shot('suggest-1440');
    await page.key('Enter', 'Enter', 13); // See it on the first slip
    await playing();
    assert.deepEqual(await tags(), [], 'seeing it saves nothing');
    await sleep(900);
    await shot('suggest-see-1440');
    await click(page, `.fxp [data-fx-slip="add"][data-of="${first}"]`);
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 1`);
    assert.ok(await count(page, '.fxp .fxs, .fxp .fxp-help'), 'the panel stays on the slips');
    await click(page, '#e-undo');
    await wait(`document.querySelectorAll('.tx .ln .fxtag').length === 0 && document.querySelector('.fxp [data-of="${first}"]') !== null`);
    const refused = await textOf(page, '.fxp .fxs-list');
    const gone = await evalJs(`document.querySelector('.fxp [data-fx-slip="no"][data-of="${first}"]').closest('.fxs').querySelector('q').textContent`);
    await click(page, `.fxp [data-fx-slip="no"][data-of="${first}"]`);
    await wait(`![...document.querySelectorAll('.fxp .fxs q')].some((q) => q.textContent === ${JSON.stringify(gone)})`);
    await open(1440, seed.suggestId);
    await suggest();
    assert.notEqual(await textOf(page, '.fxp .fxs-list, .fxp .fxp-help'), refused, 'refused on the same words, also after a reload');
    assert.equal(await evalJs(`[...document.querySelectorAll('.fxp .fxs q')].some((q) => q.textContent === ${JSON.stringify(gone)})`), false, 'the refused place does not come back');
  });

  await t.test('Suggest places on a phone width', async () => {
    await open(390, seed.suggestId);
    await suggest();
    await wait(`document.querySelector('.fxp .fxs') !== null`, 60_000);
    await page.guards(390);
    assert.deepEqual((await evalJs(TARGETS)).filter((x) => x.h < 43.5), [], 'controls of 44 px');
    await seen('suggest-390');
    await page.key('Escape', 'Escape', 27);
    await wait(`document.querySelector('.fxp') === null`);
  });

  for (const width of [1100, 760]) {
    await t.test(`${width}: the sheet stands below and covers neither the picture nor the word`, async () => {
      await open(width);
      await click(page, '.tx .fxtag');
      await wait(`document.querySelector('.fxp [data-fx-do="remove"]') !== null`);
      await playing();
      const at = await evalJs(`Number(document.querySelector('.tx .w.fxw').dataset.w)`);
      await sleep(300);
      await calm(width, at, `adjust at ${width}`);
      await seen(`adjust-${width}`);
    });
  }

  // For the eye only: his live picture and the same frame of the file the app renders, side by side.
  await t.test('the live picture beside the same frame of the render', { skip: !process.env.ASM_SHOTS_DIR }, async (t) => {
    await open(1440);
    await click(page, '.tx .fxtag');
    await playing();
    await sleep(500);
    await evalJs(`document.querySelector('#e-video').pause()`);
    await wait(`document.querySelector('.fx-canvas').hidden === false`);
    const frame = await evalJs(`Number(document.querySelector('.fx-canvas').dataset.frame)`);
    const box = await rectOf(page, '#e-preview .phone');
    const scrolled = await evalJs('({ x: scrollX, y: scrollY })');
    const live = path.join(process.env.ASM_SHOTS_DIR, 'frame-live.png');
    const shown = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: box.x + scrolled.x, y: box.y + scrolled.y, width: box.w, height: box.h, scale: 2 } });
    fs.writeFileSync(live, Buffer.from(shown.data, 'base64'));
    // the app's own "Preview this section" of the draft, a few seconds around that frame
    const db = openDatabase(paths.db);
    let made, at;
    try {
      const { rev, project } = getEditorDraft(db, seed.contentId);
      const asCamera = { ...project, package: { ...project.package, presenter: { ...project.package.presenter, mode: 'camera', layout: 'face' } } };
      db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify(asCamera), seed.contentId);
      const section = await renderEditorWindowPreview({ db, secrets: null, settings: getSettings(db), contentId: seed.contentId, rev, from: frame / 30 + 0.3 }); // the section starts with the sentence that plays there
      made = path.join(paths.media, seed.contentId, 'window-preview', `${section.key}.mp4`);
      at = Math.max(0, Math.min(Math.round(section.seconds * 30) - 1, frame - Math.round(section.from * 30)));
      t.diagnostic(`section ${section.from} to ${section.to} s, ${section.seconds} s, its frame ${at}`);
      const last = db.get('SELECT status, timings_json FROM renders WHERE content_id = ? ORDER BY rowid DESC LIMIT 1', seed.contentId);
      t.diagnostic(`render ${last?.status}: ${JSON.stringify(JSON.parse(last?.timings_json || '{}').footageNotes ?? null)}`);
      await ffmpeg(['-i', made, '-vf', 'select=not(mod(n\\,12)),scale=216:384,tile=6x4', '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, 'render-sheet.png')]);
    } finally { db.close(); }
    const rendered = path.join(process.env.ASM_SHOTS_DIR, 'frame-render.png');
    await ffmpeg(['-ss', String(at / 30), '-i', made, '-frames:v', '1', rendered]);
    await ffmpeg(['-i', live, '-i', rendered, '-filter_complex', '[0:v]scale=540:960[a];[1:v]scale=540:960[b];[a][b]hstack', '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, 'live-and-render.png')]);
    t.diagnostic(`live and render compared at frame ${frame}`);
  });
});
