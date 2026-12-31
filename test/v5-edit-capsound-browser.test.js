// Captions and sound on the Edit screen in a real browser on a throw-away server, with a made-up recording (the app's cartoon presenter, a tone for every word) and
// made-up tunes (generated tones). A real mouse and real keys, 1440 and 390 px: a word fixed on screen and taken back, a caption hidden, a look on the player at
// once, a tune heard under the voice and taken, a look kept and used in the next video. At the end one short section is rendered: the typed caption is in its
// picture and the chosen tune is in its sound. Screenshots only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg, ffmpeg, audioStats } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { openDatabase } from '../src/db/database.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { buildAss } from '../src/media/captions.js';
import { layoutFrame } from '../src/media/slides.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { pauseRules } from '../public/v5/features/edit/clock.model.js';
import { planOf } from '../src/content/editor-plan.js';
import { currentVersion } from '../src/content/store.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { beforeTheLooks } from './caption-looks-fixture.js';
import { newId, nowIso } from '../src/core/util.js';
import { FILLED, wordsOf } from './editor-ai-pass-helpers.js';
import { click as clickNow, count, focused, intercept, rectOf, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SECOND = wordsOf([['Seeds sleep in shells.', 0.5], ['Water wakes them up.', 0.5], ['Roots go down first.', 0.5], ['Then a leaf comes up.', 0.5], ['Sun makes it green.', 0.5]]); // the first three are one point
const LOW = 230; // Hz: the made-up voice, one tone for every word
const HIGH = 1320; // Hz: the made-up tune

async function drawnTake(name, words, seconds) {
  const file = path.join(paths.media, `${name}.mp4`);
  const rate = 16_000;
  const pcm = new Int16Array(seconds * rate);
  for (const w of words) for (let i = Math.round(w.start * rate); i < w.end * rate; i += 1) pcm[i] = 9800 * Math.sin((2 * Math.PI * LOW * i) / rate);
  const voice = path.join(paths.media, `${name}.pcm`);
  fs.writeFileSync(voice, pcm);
  const wall = 'drawbox=x=0:y=300:w=540:h=10:color=0x8A7A58:t=fill,drawbox=x=40:y=180:w=46:h=120:color=0xC0342B:t=fill,drawbox=x=380:y=220:w=100:h=80:color=0x12688F:t=fill';
  const drawn = `[0:v]${wall}[w];[1:v]scale=580:-2[me];[w][me]overlay=-20:H-h+14,format=yuv420p[v]`;
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xEFE6D0:s=540x960:r=30:d=${seconds}`, '-i', path.resolve('public/v5/look/me.webp'), '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', voice, '-filter_complex', drawn,
    '-map', '[v]', '-map', '2:a', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-c:a', 'aac', file]);
  fs.rmSync(voice);
  return file;
}
const asset = (db, kind, file, name, { contentId = null, platforms = [], meta = {} } = {}) => {
  const id = newId('ast');
  db.run('INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
    id, kind, file, name, id, 'user_upload', 'owned', JSON.stringify(platforms), contentId, nowIso(), JSON.stringify(meta));
  return id;
};
async function recorded(db, name, title, words) {
  const seconds = Math.ceil(words.at(-1).end + 1);
  const file = await drawnTake(name, words, seconds);
  const { contentId } = createRecording(db, beforeTheLooks(getSettings(db)), { title, language: 'hinglish' });
  asset(db, 'take_video', file, 'recording.mp4', { contentId, meta: { takeLook: { seconds, offset: 0, lufs: -20 }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) } } });
  startRecordingEdit(db, contentId);
  return contentId;
}
async function tune(db, name, hz, platforms) {
  const file = path.join(paths.media, `${name.replaceAll(' ', '_')}.wav`);
  await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='0.2*sin(2*PI*${hz}*t)*(0.6+0.4*sin(2*PI*2*t))':s=48000:d=12`, file]);
  return asset(db, 'music', file, path.basename(file), { platforms });
}
const prepare = async (db) => ({
  contentId: await recorded(db, 'cs-take', 'Seeds in the soil', FILLED),
  nextId: await recorded(db, 'cs-next', 'Seeds that wait', SECOND),
  calm: await tune(db, 'Calm desk', 660, ['youtube', 'instagram']),
  bright: await tune(db, 'Bright morning', HIGH, ['youtube', 'instagram']),
});

const TARGETS = `[...document.querySelectorAll('#e-cs button, #e-cs summary, #e-cs input, .cs-slip, .capline button, .capline textarea')]
  .filter((e) => e.getClientRects().length).map((e) => ({ h: e.getBoundingClientRect().height, what: (e.textContent || e.id).slice(0, 30) }))`;

test('captions and sound on the Edit screen', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed, shot: picture } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  /** He presses what he sees: after a redraw the page is painted first (until then a sentence stands with a stand-in height, edit.css). */
  const painted = () => evalJs('new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(() => ok())); })');
  const click = async (...on) => { await painted(); await clickNow(...on); };
  /** What is called ...-1440 is looked at in a window 1440 wide. */
  const named = async (name) => { const width = /-(\d+)$/.exec(name)?.[1]; if (width) assert.equal(await evalJs('innerWidth'), Number(width), name); };
  const shot = async (name) => { await named(name); await picture(name); };
  const has = (selector) => wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);
  const gone = (selector) => wait(`document.querySelector(${JSON.stringify(selector)}) === null`);
  const saysIn = (selector, text) => wait(`(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').includes(${JSON.stringify(text)})`);
  const open = async (width, id = seed.contentId) => {
    await page.size(width);
    await page.go(`#/edit/${id}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
  };
  // a phone: what he sees, not the whole page laid out (the sticky picture would sit in the middle of it)
  const seen = async (name) => {
    await named(name);
    if (!process.env.ASM_SHOTS_DIR) return;
    await sleep(500); // the small prints have their pictures
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const calm = async (width, label) => {
    await page.guards(width);
    const small = (await evalJs(TARGETS)).filter((x) => x.h < (width <= 640 ? 43.5 : 39.5));
    assert.deepEqual(small, [], `${label}: controls of ${width <= 640 ? 44 : 40} px`);
  };
  const rewriteField = async (text) => {
    await evalJs(`document.querySelector('#e-cap-text').select()`);
    await type(page, text);
  };
  /** The words of each of these stand inside its own paper. */
  const fitsIn = async (selector) => assert.deepEqual(await evalJs(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); const [a, b] = [r.getBoundingClientRect(), e.getBoundingClientRect()]; return a.width > b.width + 1 || a.height > b.height + 1; }).map((e) => e.textContent)`), [], `${selector}: the words stand inside`);
  /** The panel's title row: does it stand at the top, can Close be pressed, is there a line under it? */
  const titleRow = () => evalJs(`(() => { const box = document.querySelector('.cs-panel'), head = box.querySelector('.fxp-head'), close = head.querySelector('[data-cs="close"]'); const [a, b, c] = [box, head, close].map((e) => e.getBoundingClientRect());
    return { at: Math.abs(b.y - a.y) <= 2, pressable: close.contains(document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2)), line: getComputedStyle(head).borderBottomColor !== 'rgba(0, 0, 0, 0)', scrolled: Math.round(box.scrollTop) }; })()`);
  /** The title and Close stay in sight when he scrolls the panel, and nothing the keyboard walks through hides behind them. */
  const titleStays = async (label) => {
    const scroll = (y) => evalJs(`document.querySelector('.cs-panel').scrollTo(0, ${y})`);
    await scroll(0);
    await sleep(100);
    assert.deepEqual(await titleRow(), { at: true, pressable: true, line: false, scrolled: 0 }, label);
    await scroll(9999);
    await sleep(100);
    const { scrolled, ...row } = await titleRow();
    assert.ok(scrolled > 20, `${label}: longer than the screen (${scrolled})`);
    assert.deepEqual(row, { at: true, pressable: true, line: true }, `${label}, scrolled`);
    await evalJs(`[...document.querySelectorAll('.cs-panel button:not([disabled]), .cs-panel input')].at(-1).focus()`);
    for (let walking = true; walking;) {
      await key('Tab', 'Tab', 9, true);
      const on = await evalJs(`(() => { const e = document.activeElement, head = document.querySelector('.cs-panel .fxp-head'); return { inside: Boolean(e.closest('.cs-panel')) && !head.contains(e), name: e.textContent.slice(0, 30), under: Math.round(head.getBoundingClientRect().bottom - e.getBoundingClientRect().top) }; })()`);
      walking = on.inside;
      if (walking) assert.ok(on.under <= 0, `${label}: "${on.name}" is ${on.under} px behind the title`);
    }
  };
  /** The sign on the small player: at its top right, never over the caption. */
  const signClear = async (label, name) => {
    const sign = await evalJs(`(() => { const [i, p] = ['.pzoom .i', '#e-preview .phone'].map((s) => document.querySelector(s).getBoundingClientRect()); const words = [...document.querySelectorAll('#e-cap text')].map((e) => e.getBoundingClientRect());
      return { corner: p.right - i.right < 12 && i.top - p.top < 12, over: words.length === 0 || words.some((w) => w.left < i.right && w.right > i.left && w.top < i.bottom && w.bottom > i.top), name: document.querySelector('.pzoom use').getAttribute('href') }; })()`);
    assert.deepEqual(sign, { corner: true, over: false, name }, label);
  };
  const sized = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  /** The player with its tape and all that stands under it is in sight in a window of this size, once the page is scrolled to its end: the column has nothing to scroll. */
  const columnFits = async (width, height) => {
    await sized(width, height);
    const c = await evalJs(`(() => { window.scrollTo(0, 9999); const box = document.querySelector('.eleft'), picture = document.querySelector('.epv .phone');
      const last = Math.max(...[...box.querySelectorAll('.eside *')].map((e) => e.getBoundingClientRect().bottom)), hidden = box.scrollHeight - box.clientHeight;
      const tape = Math.round(document.querySelector('.epv').getBoundingClientRect().top - 11); window.scrollTo(0, 0); return { hidden, tape, under: Math.round(innerHeight - last), wide: picture.offsetWidth, shape: picture.offsetHeight / picture.offsetWidth }; })()`);
    assert.ok(c.hidden <= 0 && c.under >= 0 && c.tape >= 0, `${width}x${height}: ${c.hidden} px of the column are hidden, its last line is ${c.under} px above the end of the window, the tape ${c.tape} px under its top`);
    assert.ok(c.wide >= 150 && Math.abs(c.shape - 16 / 9) < 0.02, `${width}x${height}: the picture is ${c.wide} px wide and keeps its shape (${c.shape})`);
  };
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await sleep(50); assert.ok(ok(), String(ok)); };
  const LINE = 1; // a sentence with a number of words, not the first
  let said = '';

  await t.test('1440: he opens a sentence, types over the caption, presses Enter; the slip and the player show it; Put back; Hide and Show', async () => {
    await open(1440);
    assert.equal(await count(page, '.cs-slip'), 2);
    assert.equal(await count(page, '#e-cs *'), 0, 'folded away');
    await has('#e-cap [data-capline]'); // before anything is played: a caption to read and to press
    await shot('start-1440');
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    const tall = (await rectOf(page, '.capline')).h;
    said = await evalJs(`document.querySelector('#e-cap-text').value`);
    const words = said.split(' ');
    await rewriteField([...words.slice(0, -1), '3.5 lakh baar'].join(' '));
    await wait(`document.querySelector('#e-cap-save').hidden === false`);
    await calm(1440, 'typing');
    assert.equal((await rectOf(page, '.capline')).h, tall, 'Save comes in and nothing moves');
    await shot('fix-typing-1440');
    await key('Enter', 'Enter', 13);
    await saysIn('.capslip', 'On screen: 3.5 lakh');
    await fitsIn('.capslip, .cs-slip b, .cs-slip span');
    assert.equal(await focused(page).then((x) => x.includes('e-cap-text')), true, 'the focus stays in the field');
    // the player shows it where it is said
    await evalJs(`document.querySelector('#e-video').currentTime = ${JSON.stringify(0)}`);
    const at = await evalJs(`(() => { const w = [...document.querySelectorAll('.ln[data-line="${LINE}"] [data-w]')].at(-1); return Number(w.dataset.w); })()`);
    const time = FILLED[at].end - 0.05;
    await evalJs(`document.querySelector('#e-video').currentTime = ${time}`);
    await wait(`[...document.querySelectorAll('#e-cap text[fill="none"]')].map((e) => e.textContent).join(' ').includes('3.5 lakh')`);
    assert.equal(await textOf(page, '#e-capsay'), '', 'the caption is the one of the video: nothing to say about it');
    await shot('fix-saved-1440');
    assert.equal(await count(page, '#e-cap text[fill="none"]'), 2, 'on two lines, as in the video');
    await evalJs(`document.activeElement.blur()`);
    await click(page, '#e-cap .capst-cue'); // its middle is the gap between the two lines
    await wait(`document.activeElement?.id === 'e-cap-text'`);
    await click(page, '#e-cap-back');
    await gone('.capslip');
    assert.equal(await evalJs(`document.querySelector('#e-cap-text').value`), said);
    await click(page, '#e-cap-hide');
    await saysIn('.capslip', 'No caption');
    await shot('hidden-1440');
    await click(page, '#e-cap-hide');
    await gone('.capslip');
    await calm(1440, 'the row');
  });

  await t.test('1440: a press on the caption of the player opens its sentence with the field ready; what he typed is saved when he goes on, and Undo takes it back', async () => {
    await click(page, '#e-cap .capst-cue');
    await wait(`document.activeElement?.id === 'e-cap-text'`);
    const now = await evalJs(`document.querySelector('#e-cap-text').value`);
    await rewriteField(`${now} now`);
    await key('Tab', 'Tab', 9);
    await saysIn('.capslip', 'now');
    await wait(`document.activeElement?.id === 'e-cap-text'`); // the Tab stood on Save, and Save went away
    await click(page, '[data-travel="undo"]');
    await gone('.capslip');
  });

  await t.test('1440: a slow answer while he types on keeps his words and the caret, and leaving the field saves them; words typed and then gone from the page are saved too', async () => {
    const slow = await intercept(page, '*/editor/command', () => 'hold');
    await rewriteField('One two');
    await key('Enter', 'Enter', 13);
    await type(page, ' three');
    await until(() => slow.held.length === 1);
    await slow.release();
    await saysIn('.capslip', 'One two');
    assert.equal(await evalJs(`document.querySelector('#e-cap-text').value`), 'One two three');
    await type(page, ' four');
    assert.equal(await evalJs(`document.querySelector('#e-cap-text').value`), 'One two three four', 'the caret stayed at the end');
    await key('Tab', 'Tab', 9);
    await until(() => slow.held.length === 1);
    await slow.off();
    await saysIn('.capslip', 'four');
    await rewriteField('Typed and gone');
    await evalJs(`location.hash = '#/videos'`);
    await gone('.tx');
    await open(1440);
    await saysIn('.capslip', 'Typed and gone');
    await click(page, '.capslip');
    await click(page, '#e-cap-back');
    await gone('.capslip');
    await click(page, '[data-dock="close"]');
  });

  await t.test('1440: he types and presses something else right away: a press lasts a tenth of a second, and both count, his words and the press', async () => {
    const press = async (selector, meanwhile = () => sleep(150)) => { // down and up, as long as a hand takes
      await painted();
      const r = await rectOf(page, selector);
      const at = { x: r.x + r.w / 2, y: r.y + r.h / 2, button: 'left', clickCount: 1 };
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
      await meanwhile();
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
    };
    const holds = (value) => wait(`document.querySelector('#e-cap-text')?.value === ${JSON.stringify(value)}`);
    await open(1440);
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    const last = await evalJs(`Number([...document.querySelectorAll('.ln[data-line="${LINE}"] [data-w]')].at(-1).dataset.w)`);
    await rewriteField('Typed then hidden');
    await press('#e-cap-hide');
    await saysIn('.capslip', 'No caption');
    await click(page, '#e-cap-hide');
    await holds('Typed then hidden');
    await rewriteField('Typed then cut');
    await press(`[data-w="${last}"]`);
    await saysIn('.capslip', 'Check this caption');
    await holds('Typed then cut');
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', 'On screen');
    await rewriteField('Typed then undone');
    await press('[data-travel="undo"]');
    await holds('Typed then cut');
    // the answer of a save lands in the middle of a press on a word
    const slow = await intercept(page, '*/editor/command', () => 'hold');
    await rewriteField('Saved then cut');
    await key('Enter', 'Enter', 13);
    await until(() => slow.held.length === 1);
    await press(`[data-w="${last}"]`, async () => { await slow.off(); await sleep(400); });
    await saysIn('.capslip', 'Check this caption');
    await holds('Saved then cut');
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', 'On screen');
    await click(page, '#e-cap-back');
    await gone('.capslip');
    // with a finger the press is over before the field is left
    const tap = async (selector) => {
      const r = await rectOf(page, selector);
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + r.w / 2, y: r.y + r.h / 2 }] });
      await sleep(100);
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    try {
      await open(390);
      await click(page, `[data-goline="${LINE}"]`);
      await has('#e-cap-text');
      await rewriteField('Typed on the phone');
      await tap('#e-cap-hide');
      await saysIn('.capslip', 'No caption');
      await tap('#e-cap-hide');
      await holds('Typed on the phone');
      await tap('#e-cap-back');
      await gone('.capslip');
    } finally { await page.send('Emulation.setTouchEmulationEnabled', { enabled: false }); }
  });

  await t.test('1440: a look and a size show on the player at once; the panel by keyboard: Enter opens, Escape closes and the focus is back on the slip', async () => {
    await open(1440);
    await evalJs(`document.querySelector('[data-cs="open:captions"]').focus()`);
    await key('Enter', 'Enter', 13);
    await has('.cap-look');
    assert.match(await focused(page), /e-cs-title/);
    assert.equal(await count(page, '.cap-look'), 8);
    await wait(`document.fonts.check('800 60px Caption')`);
    await sleep(500); // the small prints have their pictures
    await shot('captions-panel-1440');
    await click(page, '[data-cap="bold"]');
    await has('[data-cap="bold"][aria-pressed="true"]');
    await has('#e-cap rect');
    await click(page, '[data-cs="size:big"]');
    await has('[data-cs="size:big"][aria-pressed="true"]');
    await saysIn('.cs-slip', 'Bold yellow, auto place, big');
    for (const place of ['top', 'middle', 'bottom', 'auto']) {
      await click(page, `[data-place="${place}"]`);
      await has(`[data-place="${place}"][aria-pressed="true"]`);
      const [print, player] = await evalJs(`['.cap-print', '#e-cap'].map((s) => [...document.querySelector(s).querySelectorAll('text')].at(-1).getAttribute('y'))`);
      assert.ok(Math.abs(print - player) <= 2, `${place}: the print has the caption where the player has it (${print} and ${player}; a line as wide as the picture is drawn a little smaller, as in the video)`);
      if (place === 'top') await shot('captions-top-1440');
      if (place === 'middle') { await calm(1440, 'the Captions panel'); await shot('captions-bold-1440'); }
    }
    await key('Escape', 'Escape', 27);
    await gone('.cs-panel');
    assert.match(await focused(page), /open:captions/);
  });

  await t.test('1440: a tune is heard under his voice from where the player stands, stops by itself and the player goes back; Use this one; fades', async () => {
    await evalJs(`document.querySelector('#e-video').currentTime = ${FILLED[3].start}`);
    await click(page, '[data-cs="open:sound"]');
    await has(`[data-cs="hear:${seed.bright}"]`);
    await saysIn('.snd-list', '0:12');
    const stood = await evalJs(`document.querySelector('#e-video').currentTime`);
    await click(page, `[data-cs="hear:${seed.bright}"]`);
    await saysIn('.fxp-say', 'under your voice');
    await wait(`document.querySelector('#e-video').paused === false`);
    assert.equal(await evalJs(`(() => { const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor; return bg('.snd-hear[aria-pressed="true"]') === bg('.mixrow') || bg('.snd-hear[aria-pressed="true"]') === bg('.snd-hear:not([aria-pressed="true"])'); })()`), false, 'the tune that plays is marked, under the mouse too');
    await shot('sound-hearing-1440');
    await calm(1440, 'hearing');
    await wait(`document.querySelector('.snd-hear[aria-pressed="true"]') === null`, 15_000);
    assert.ok(Math.abs(await evalJs(`document.querySelector('#e-video').currentTime`) - stood) < 0.2, 'back where it stood');
    assert.equal(await evalJs(`document.querySelector('#e-video').paused`), true);
    await click(page, `[data-cs="use:${seed.bright}"]`);
    await saysIn('.cs-slips', 'Bright morning');
    await click(page, '#e-cs-more');
    await click(page, '[data-cs="fade:out:long"]');
    await has('[data-cs="fade:out:long"][aria-pressed="true"]');
    await calm(1440, 'the Sound panel');
    await titleStays('Sound');
    await evalJs(`document.querySelector('.cs-panel').scrollTo(0, 9999)`);
    await shot('sound-more-1440');
  });

  await t.test('1440: he keeps this look; the next video offers it first and one press uses it', async () => {
    await click(page, '#e-keep');
    await wait(`document.activeElement?.id === 'e-keep-name'`);
    await type(page, 'My desk look');
    await shot('keep-1440');
    await key('Enter', 'Enter', 13);
    await saysIn('.cs-panel', 'Kept as My desk look');
    await open(1440, seed.nextId);
    await saysIn('.cs-offer', 'Use My desk look');
    await columnFits(1440, 900);
    await page.size(1440);
    await shot('offer-1440');
    await click(page, '.cs-offer');
    await gone('.cs-offer');
    await saysIn('.cs-slips', 'Bold yellow');
    await page.guards(1440);
  });

  await t.test('390: the slips stand under the small player; the row, both panels as a sheet that leaves the picture free; nothing wider than the phone', async () => {
    await open(390);
    await signClear('390', '#i-bigger');
    await seen('start-390');
    await click(page, '#e-vzoom');
    await has('#e-vzoom[aria-pressed="true"]');
    await signClear('390, large', '#i-smaller');
    await seen('player-large-390');
    await click(page, '#e-vzoom');
    await signClear('390, small again', '#i-bigger');
    const [slips, words] = [await rectOf(page, '.cs-slips'), await rectOf(page, '.tx')];
    assert.ok(slips.y + slips.h <= words.y, 'before the words: no long scroll to change the music');
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    await rewriteField(`${said} 3.5 lakh`);
    await calm(390, 'the row');
    await seen('fix-typing-390');
    await click(page, '#e-cap-save');
    await saysIn('.capslip', '3.5 lakh');
    await seen('fix-saved-390');
    for (const what of ['captions', 'sound']) {
      await click(page, `[data-cs="open:${what}"]`);
      await has('.cs-panel');
      await calm(390, what);
      const [sheet, picture] = [await rectOf(page, '.cs-panel'), await rectOf(page, '#e-preview .phone')];
      assert.ok(sheet.y >= picture.y + picture.h - 1, `${what}: the sheet leaves the picture free`);
      await seen(`${what}-390`);
      await titleStays(`${what} at 390`);
      await key('Escape', 'Escape', 27);
      await gone('.cs-panel');
    }
  });

  await t.test('1280, 1100, 760 and 320: both panels and the row, nothing wider than the screen and nothing too small to press', async () => {
    for (const width of [1280, 1100, 760, 320]) {
      await open(width);
      if (width <= 1100) {
        await signClear(String(width), '#i-bigger');
        const [all, words] = [await rectOf(page, '.egrid'), await rectOf(page, '.edoc')];
        assert.ok(words.w >= all.w - 1, `${width}: one column, and the words take all of it (${words.w} of ${all.w})`);
      }
      await seen(`start-${width}`);
      for (const what of ['captions', 'sound']) {
        await click(page, `[data-cs="open:${what}"]`);
        await has('.cs-panel');
        await calm(width, `${what} at ${width}`);
        await seen(`${what}-${width}`);
        await key('Escape', 'Escape', 27);
        await gone('.cs-panel');
      }
      await click(page, `[data-goline="${LINE}"]`);
      await has('#e-cap-text');
      await calm(width, `the row at ${width}`);
      await seen(`row-${width}`);
    }
  });

  await t.test('all that stands under the player is in sight on a laptop; the title, the steps and the note about saving never squeeze each other', async () => {
    await open(1440);
    await columnFits(1440, 900);
    await columnFits(1536, 730);
    await seen('start-1536x730');
    for (const width of [641, 760, 800, 801, 900, 1024, 1060, 1061, 1100]) {
      await sized(width, 900);
      const top = await evalJs(`(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); const rows = (s) => new Set([...document.querySelectorAll(s)].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size;
        const [title, steps, note] = ['.etop .vt', '.etop .steps', '.etop .saved'].map(box); return { steps: rows('.etop .st'), note: Math.round(note.height / 19), title: title.width >= 120, inside: Math.max(steps.right, note.right) <= box('.etop').right + 1, page: document.documentElement.scrollWidth <= innerWidth }; })()`);
      assert.deepEqual(top, { steps: 1, note: 1, title: true, inside: true, page: true }, `the top row at ${width}`);
    }
  });

  await t.test('the words he hides behind a cut, or that change around it, ask to be checked', async () => {
    await open(1440);
    const last = await evalJs(`Number([...document.querySelectorAll('.ln[data-line="${LINE}"] [data-w]')].at(-1).dataset.w)`);
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    const words = said.split(' ');
    await rewriteField([...words.slice(0, -1), '4.5 lakh'].join(' '));
    await key('Enter', 'Enter', 13);
    await saysIn('.capslip', '4.5 lakh');
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', 'Check this caption');
    await shot('check-1440');
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', '4.5 lakh');
  });

  await t.test('the caption over the player is drawn like the one in the video: the same letters, marker and place, to a few pixels', async () => {
    const db = openDatabase(paths.db);
    const settings = getSettings(db);
    db.close();
    const PAPER = [0xef, 0xe6, 0xd0];
    fs.mkdirSync(path.join(paths.media, 'cs-fonts'), { recursive: true });
    fs.copyFileSync(path.resolve('assets/fonts/Inter_800ExtraBold.ttf'), path.join(paths.media, 'cs-fonts', 'Inter_800ExtraBold.ttf'));
    /** The longest yellow piece in one row that nothing cuts: the underline. */
    const yellowRun = (px) => {
      let [run, best] = [0, 0];
      for (let at = 0; at < px.length; at += 3) {
        run = at % 3240 && px[at] > 180 && px[at + 1] > 140 && px[at + 2] < 140 ? run + 1 : 0;
        best = Math.max(best, run);
      }
      return best;
    };
    /** The box round everything that is not the plain paper, [left, top, right, bottom], and the longest yellow piece. */
    const drawnBox = async (args, name) => {
      const raw = path.join(paths.media, `${name}.rgb`);
      await ffmpeg([...args, '-frames:v', '1', '-vf', `${args.includes('lavfi') ? `subtitles=filename=${name}.ass:fontsdir=cs-fonts,` : ''}scale=1080:1920,format=rgb24`, '-f', 'rawvideo', raw], { cwd: paths.media });
      const px = fs.readFileSync(raw);
      const box = [1080, 1920, 0, 0];
      for (let y = 0; y < 1920; y += 1) for (let x = 0; x < 1080; x += 1) {
        const at = (y * 1080 + x) * 3;
        if (Math.max(...PAPER.map((v, c) => Math.abs(px[at + c] - v))) > 90) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      }
      return { box, run: yellowRun(px) };
    };
    await open(1440);
    await wait(`document.fonts.check('800 60px Caption')`);
    for (const [style, said] of [['colour', 'Water wakes'], ['highlighter', 'Water wakes'], ['underline', 'Water wakes'], ['box', 'Water wakes'], ['colour', 'automatically watered plants']]) {
      const name = `cs-look-${style}-${said.length}`;
      const made = { ...settings, production: { ...settings.production, captions: { ...settings.production.captions, highlightStyle: style } } };
      const texts = said.split(' ');
      const wordTimes = texts.map((_, i) => ({ start: i * 0.5, end: i * 0.5 + 0.5 }));
      fs.writeFileSync(path.join(paths.media, `${name}.ass`), buildAss([{ start: 0, end: 3, text: said, wordTimes }], { settings: made, frame: layoutFrame(made) }).ass);
      const { box: video, run } = await drawnBox(['-f', 'lavfi', '-i', 'color=c=0xEFE6D0:s=1080x1920:r=10:d=3', '-ss', '0.8'], name);
      await evalJs(`(async () => {
        const [{ captionSvg, captionSpot }, { captionStyle }, { createMeasure }] = await Promise.all(['cap.sample', 'cap.model', 'cap.stage'].map((f) => import('/v5/features/edit/' + f + '.js')));
        const settings = ${JSON.stringify(made)};
        document.querySelector('#cmp')?.remove();
        const box = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'cmp' }));
        Object.assign(box.style, { position: 'fixed', left: '0', top: '0', width: '450px', height: '800px', zIndex: '99', background: '#EFE6D0' });
        box.innerHTML = '<svg class="capst" viewBox="0 0 1080 1920">' + captionSvg({ words: ${JSON.stringify(texts.map((x) => ({ text: x })))}, on: 1, look: captionStyle({}, settings), spot: captionSpot({}, settings), measure: createMeasure() }) + '</svg>';
      })()`);
      const image = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 450, height: 800, scale: 2.4 } });
      const file = path.join(paths.media, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(image.data, 'base64'));
      const { box: screen, run: runHere } = await drawnBox(['-i', file], `${name}-screen`);
      t.diagnostic(`${style}, ${texts.length} words: in the video ${video.join(' ')}, over the player ${screen.join(' ')}`);
      if (process.env.ASM_SHOTS_DIR) await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xEFE6D0:s=1080x1920:r=10:d=3', '-i', file, '-filter_complex', `[0:v]subtitles=filename=${name}.ass:fontsdir=cs-fonts,crop=900:300:51:1220[a];[1:v]scale=1080:1920,crop=900:300:51:1220[b];[a][b]vstack`, '-ss', '0.8', '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, `${name}.png`)], { cwd: paths.media });
      video.forEach((v, i) => assert.ok(Math.abs(v - screen[i]) <= 8, `${style} "${said}": in the video ${video.join(' ')}, over the player ${screen.join(' ')}`));
      if (style === 'underline') assert.ok(run > 150 && Math.abs(run - runHere) <= 8, `the underline is one piece: ${run} px in the video, ${runHere} over the player`);
    }
    await evalJs(`document.querySelector('#cmp').remove()`);
  });

  await t.test('one short section as it is rendered: his typed caption is in the picture, the sentence he hid has none, the chosen tune is in the sound', async () => {
    await open(1440, seed.nextId);
    await click(page, '[data-goline="0"]');
    await wait(`document.querySelector('#e-cap-text')?.value === 'Seeds sleep in shells.'`);
    await rewriteField('Seeds sleep in 2 shells'); // no full stop: the sentence after the hidden one must not join it
    await key('Enter', 'Enter', 13);
    await saysIn('.ln[data-line="0"] .capslip', '2');
    await click(page, '[data-goline="1"]');
    await wait(`document.querySelector('#e-cap-text')?.value === 'Water wakes them up.'`);
    await click(page, '#e-cap-hide');
    await has('.ln[data-line="1"] .capslip.is-hide');
    await click(page, '[data-goline="2"]');
    await wait(`document.querySelector('#e-cap-text')?.value === 'Roots go down first.'`);
    await rewriteField('Roots go 3.5 m down.');
    await key('Enter', 'Enter', 13);
    await saysIn('.ln[data-line="2"] .capslip', '3.5 m');
    await click(page, '[data-cs="open:sound"]');
    await click(page, `[data-cs="use:${seed.bright}"]`);
    await saysIn('.cs-slips', 'Bright morning');
    const db = openDatabase(paths.db);
    try {
      const { rev, project } = getEditorDraft(db, seed.nextId);
      const pkg = project.package;
      const doc = buildDoc({ pkg, take: { id: pkg.takePlan.lines[0].takeId, words: SECOND }, rules: pauseRules(1) });
      const store = (next) => db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify({ ...project, package: next }), seed.nextId);
      const asCamera = { ...pkg, presenter: { ...pkg.presenter, mode: 'camera', layout: 'face' } };
      const { edit } = await planOf({ db, settings: getSettings(db), contentId: seed.nextId, pkg: asCamera, version: currentVersion(db, seed.nextId) }); // the join's own times
      const spanOf = (k) => { const at = (i) => edit.places.find((p) => p.word === i); return [at(doc.lines[k].words[0]).start, at(doc.lines[k].words.at(-1)).end]; };
      const render = async (next, name) => {
        store(next);
        const s = await renderEditorWindowPreview({ db, secrets: null, settings: getSettings(db), contentId: seed.nextId, rev, from: 0 });
        const out = path.join(paths.media, `${name}.mp4`);
        fs.copyFileSync(path.join(paths.media, seed.nextId, 'window-preview', `${s.key}.mp4`), out);
        return { ...s, file: out };
      };
      const made = await render(asCamera, 'cs-with');
      const without = await render({ ...asCamera, editSettings: { ...asCamera.editSettings, captions: { ...asCamera.editSettings.captions, lines: undefined }, music: { ...asCamera.editSettings.music, enabled: false } } }, 'cs-without');
      if (process.env.ASM_SHOTS_DIR) {
        const at = (s) => ['-ss', String(s), '-i', made.file, '-frames:v', '1'];
        await ffmpeg([...at(spanOf(2)[0] + 1), path.join(process.env.ASM_SHOTS_DIR, 'render-frame.png')]);
        await ffmpeg(['-i', made.file, '-vf', 'fps=4,scale=162:288,tile=16x2', '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, 'render-sheet.png')]);
      }
      const high = async (file) => { // how loud the tune's own tone is
        const wav = `${file}.wav`;
        await ffmpeg(['-i', file, '-vn', '-af', `bandpass=f=${HIGH}:t=h:w=12,bandpass=f=${HIGH}:t=h:w=12`, wav]);
        return (await audioStats(wav)).integratedLufs;
      };
      const [on, off] = [await high(made.file), await high(without.file)];
      t.diagnostic(`the tune's tone: ${on} LUFS with it, ${off} without; section of ${made.seconds} s from ${made.from} s`);
      assert.ok(on > -60 && (!Number.isFinite(off) || on > off + 12), 'the tune is in the file');
      /** Ten pictures a second of the strip where captions stand. */
      const strips = async (file) => {
        const raw = `${file}.gray`;
        await ffmpeg(['-i', file, '-vf', 'fps=10,scale=540:960,format=gray,crop=540:140:0:610', '-f', 'rawvideo', raw]);
        const px = fs.readFileSync(raw);
        return Array.from({ length: px.length / (540 * 140) }, (_, k) => px.subarray(k * 540 * 140, (k + 1) * 540 * 140));
      };
      const apart = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 60 ? 1 : 0), 0);
      const [mine, before] = [await strips(made.file), await strips(without.file)];
      const inIt = ([from, to]) => [Math.ceil((from - made.from + 0.2) * 10), Math.floor((to - made.from - 0.1) * 10)];
      const [first, hid, typed] = [0, 1, 2].map((k) => inIt(spanOf(k)));
      const bare = mine[hid[0]]; // the picture without a caption: nothing moves in the made-up recording but the captions
      const mineBy = mine.map((s) => apart(s, bare));
      const beforeBy = before.map((s) => apart(s, bare));
      t.diagnostic(`points of the caption strip that differ from the picture alone, ten a second: ${mineBy.join(' ')} | without his changes: ${beforeBy.join(' ')}; hidden: pictures ${hid.join(' to ')}`);
      const all = (list, [a, b], ok) => list.slice(a, b + 1).every(ok);
      assert.ok(all(mineBy, hid, (n) => n < 40), 'the sentence he hid has no caption, and no other one stands there');
      assert.ok(all(beforeBy, hid, (n) => n > 200) && all(mineBy, first, (n) => n > 200) && all(mineBy, typed, (n) => n > 200), 'without his change it had one, and the sentences beside it have theirs');
      assert.ok(mine.slice(typed[0], typed[1] + 1).some((s, i) => apart(s, before[typed[0] + i]) > 200), 'his typed words stand there');
      // "Earlier" in the picture itself: the sentence's caption is up a quarter of a second before the voice says it.
      const lines = asCamera.editSettings.captions.lines.map((e) => (e.text?.startsWith('Roots') ? { ...e, shift: -5 } : e));
      const moved = await render({ ...asCamera, editSettings: { ...asCamera.editSettings, captions: { ...asCamera.editSettings.captions, lines } } }, 'cs-moved');
      const early = Math.round((spanOf(2)[0] - made.from - 0.25) * 10);
      assert.ok(mineBy[early] < 40, `without the move nothing stands there yet: ${mineBy[early]}`);
      assert.ok(apart((await strips(moved.file))[early], bare) > 200, 'moved earlier, it is up before the voice');
    } finally { db.close(); }
  });

  await t.test('Earlier and Later beside a caption: each press is saved and said, the keyboard stays on the button, the ends are held', async () => {
    const stored = () => {
      const db = openDatabase(paths.db);
      try { return (getEditorDraft(db, seed.contentId).project.package.editSettings?.captions?.lines ?? []).map((e) => e.shift).filter(Boolean); } finally { db.close(); }
    };
    const stands = (words) => saysIn('#e-cap-help', `Shows ${words}. Your voice stays as it is.`);
    for (const width of [1440, 390]) {
      await open(width);
      await click(page, `[data-goline="${LINE}"]`);
      await has('#e-cap-text');
      await has('.cap-move [data-cs="earlier"]');
      await stands('as it is spoken');
      for (const words of ['0.1 s earlier', '0.2 s earlier']) {
        await click(page, '.cap-move [data-cs="earlier"]');
        await stands(words);
      }
      assert.deepEqual(stored(), [-2]);
      await calm(width, `the move row at ${width}`);
      await page.evalJs("document.querySelector('.cap-move').scrollIntoView({ block: 'nearest' })");
      await seen(`caption-moved-${width}`);
      assert.equal(await evalJs('document.activeElement?.id'), 'e-cap-earlier', 'the next press of the keyboard is the same button');
      for (const words of ['0.1 s earlier', 'as it is spoken']) {
        await click(page, '.cap-move [data-cs="later"]');
        await stands(words);
      }
      assert.deepEqual(stored(), []);
    }
    for (let n = 1; n <= 5; n += 1) {
      await click(page, '.cap-move [data-cs="later"]');
      await stands(`0.${n} s later`);
    }
    assert.equal(await evalJs(`document.querySelector('.cap-move [data-cs="later"]').getAttribute('aria-disabled')`), 'true');
  });
});
