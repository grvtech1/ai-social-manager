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
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { newId, nowIso } from '../src/core/util.js';
import { FILLED, wordsOf } from './editor-ai-pass-helpers.js';
import { click, count, focused, intercept, rectOf, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SECOND = wordsOf([['Seeds sleep inside tiny brown shells.', 0.5], ['Water wakes them up in spring.', 0.5], ['Roots go down first.', 0.5]]);
const LOW = 220; // Hz: the made-up voice, one tone for every word
const HIGH = 1320; // Hz: the made-up tune

async function drawnTake(name, words, seconds) {
  const file = path.join(paths.media, `${name}.mp4`);
  const said = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  const wall = 'drawbox=x=0:y=300:w=540:h=10:color=0x8A7A58:t=fill,drawbox=x=40:y=180:w=46:h=120:color=0xC0342B:t=fill,drawbox=x=380:y=220:w=100:h=80:color=0x12688F:t=fill';
  const voice = path.join(paths.media, `${name}.filter`);
  fs.writeFileSync(voice, `[0:v]${wall}[w];[1:v]scale=580:-2[me];[w][me]overlay=-20:H-h+14,format=yuv420p[v];aevalsrc='0.3*sin(2*PI*${LOW}*t)*(${said})':s=48000:d=${seconds}[a]`);
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xEFE6D0:s=540x960:r=30:d=${seconds}`, '-i', path.resolve('public/v5/look/me.webp'), '-filter_complex_script', voice,
    '-map', '[v]', '-map', '[a]', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-c:a', 'aac', file]);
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
  const { contentId } = createRecording(db, getSettings(db), { title, language: 'hinglish' });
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
  const { page, seed, shot } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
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
    if (!process.env.ASM_SHOTS_DIR) return;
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
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await sleep(50); assert.ok(ok(), String(ok)); };
  const LINE = 1; // a sentence with a number of words, not the first
  let said = '';

  await t.test('1440: he opens a sentence, types over the caption, presses Enter; the slip and the player show it; Put back; Hide and Show', async () => {
    await open(1440);
    assert.equal(await count(page, '.cs-slip'), 2);
    assert.equal(await count(page, '#e-cs *'), 0, 'folded away');
    await shot('start-1440');
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    said = await evalJs(`document.querySelector('#e-cap-text').value`);
    const words = said.split(' ');
    await rewriteField([...words.slice(0, -1), '3.5 lakh'].join(' '));
    await wait(`document.querySelector('#e-cap-save').hidden === false`);
    await calm(1440, 'typing');
    await shot('fix-typing-1440');
    await key('Enter', 'Enter', 13);
    await saysIn('.capslip', 'On screen: 3.5 lakh');
    assert.equal(await focused(page).then((x) => x.includes('e-cap-text')), true, 'the focus stays in the field');
    // the player shows it where it is said
    await evalJs(`document.querySelector('#e-video').currentTime = ${JSON.stringify(0)}`);
    const at = await evalJs(`(() => { const w = [...document.querySelectorAll('.ln[data-line="${LINE}"] [data-w]')].at(-1); return Number(w.dataset.w); })()`);
    const time = FILLED[at].end - 0.05;
    await evalJs(`document.querySelector('#e-video').currentTime = ${time}`);
    await saysIn('#e-cap', '3.5 lakh');
    assert.equal(await textOf(page, '#e-capsay'), 'Captions: close to the final look');
    await shot('fix-saved-1440');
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

  await t.test('1440: a look and a size show on the player at once; the panel by keyboard: Enter opens, Escape closes and the focus is back on the slip', async () => {
    await evalJs(`document.querySelector('[data-cs="open:captions"]').focus()`);
    await key('Enter', 'Enter', 13);
    await has('.cap-look');
    assert.match(await focused(page), /e-cs-title/);
    assert.equal(await count(page, '.cap-look'), 5);
    await wait(`document.fonts.check('800 60px Caption')`);
    await shot('captions-panel-1440');
    await click(page, '[data-cap="bold"]');
    await has('[data-cap="bold"][aria-pressed="true"]');
    await has('#e-cap rect');
    await click(page, '[data-cs="size:big"]');
    await has('[data-cs="size:big"][aria-pressed="true"]');
    await saysIn('.cs-slip', 'Bold yellow, auto place, big');
    await click(page, '[data-place="middle"]');
    await has('[data-place="middle"][aria-pressed="true"]');
    await calm(1440, 'the Captions panel');
    await shot('captions-bold-1440');
    await click(page, '[data-place="auto"]');
    await has('[data-place="auto"][aria-pressed="true"]');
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
    await shot('offer-1440');
    await click(page, '.cs-offer');
    await gone('.cs-offer');
    await saysIn('.cs-slips', 'Bold yellow');
    await page.guards(1440);
  });

  await t.test('390: the slips stand under the small player; the row, both panels as a sheet that leaves the picture free; nothing wider than the phone', async () => {
    await open(390);
    await seen('start-390');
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
      await key('Escape', 'Escape', 27);
      await gone('.cs-panel');
    }
    for (const width of [768, 1024, 1280]) { await open(width); await click(page, '[data-cs="open:sound"]'); await has('.cs-panel'); await page.guards(width); }
  });

  await t.test('the words he hides behind a cut, or that change around it, ask to be checked', async () => {
    await open(1440);
    const last = await evalJs(`Number([...document.querySelectorAll('.ln[data-line="${LINE}"] [data-w]')].at(-1).dataset.w)`);
    await click(page, `[data-goline="${LINE}"]`);
    await has('#e-cap-text');
    const words = said.split(' ');
    await rewriteField([...words.slice(0, -1), '3.5 lakh'].join(' '));
    await key('Enter', 'Enter', 13);
    await wait(`document.querySelector('.capslip')?.textContent.includes('3.5 lakh')`);
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', 'Check this caption');
    await shot('check-1440');
    await click(page, `[data-w="${last}"]`);
    await saysIn('.capslip', '3.5 lakh');
  });

  await t.test('one short section as it is rendered: the typed caption is in the picture, the chosen tune is in the sound', async () => {
    const db = openDatabase(paths.db);
    let made;
    let seconds;
    try {
      const { rev, project } = getEditorDraft(db, seed.contentId);
      const pkg = project.package;
      assert.ok(pkg.editSettings.captions.lines.some((l) => l.text?.includes('3.5 lakh')));
      const store = (next) => db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', JSON.stringify({ ...project, package: next }), seed.contentId);
      const asCamera = { ...pkg, presenter: { ...pkg.presenter, mode: 'camera', layout: 'face' } };
      const kept = pkg.takePlan.lines.filter((l) => l.status === 'kept');
      const first = kept[0];
      const from = Math.max(0, first.end - first.start);
      const render = async (next, name) => {
        store(next);
        const s = await renderEditorWindowPreview({ db, secrets: null, settings: getSettings(db), contentId: seed.contentId, rev, from });
        const out = path.join(paths.media, `${name}.mp4`);
        fs.copyFileSync(path.join(paths.media, seed.contentId, 'window-preview', `${s.key}.mp4`), out);
        return { file: out, seconds: s.seconds };
      };
      ({ file: made, seconds } = await render(asCamera, 'cs-with'));
      const without = await render({ ...asCamera, editSettings: { ...asCamera.editSettings, captions: { ...asCamera.editSettings.captions, lines: undefined }, music: { ...asCamera.editSettings.music, enabled: false } } }, 'cs-without');
      const high = async (file) => { // how loud the tune's own tone is
        const wav = `${file}.wav`;
        await ffmpeg(['-i', file, '-vn', '-af', `highpass=f=${HIGH - 200},highpass=f=${HIGH - 200},lowpass=f=${HIGH + 200}`, wav]);
        return (await audioStats(wav)).integratedLufs;
      };
      const [on, off] = [await high(made), await high(without.file)];
      t.diagnostic(`the tune's tone: ${on} LUFS with it, ${off} without; section of ${seconds} s`);
      assert.ok(on > -60 && (!Number.isFinite(off) || on > off + 12), 'the tune is in the file');
      const diff = path.join(paths.media, 'cs-diff.gray');
      await ffmpeg(['-i', made, '-i', without.file, '-filter_complex', '[0:v]scale=270:480,format=gray[a];[1:v]scale=270:480,format=gray[b];[a][b]blend=all_mode=difference,fps=5', '-f', 'rawvideo', diff]);
      const buf = fs.readFileSync(diff);
      const frame = 270 * 480;
      const changed = Array.from({ length: buf.length / frame }, (_, k) => buf.subarray(k * frame, (k + 1) * frame).reduce((n, v) => n + (v > 60 ? 1 : 0), 0));
      t.diagnostic(`pixels that differ, 5 pictures a second: ${changed.join(' ')}`);
      assert.ok(Math.max(...changed) > 150, 'the typed caption is in the picture');
      if (process.env.ASM_SHOTS_DIR) await ffmpeg(['-i', made, '-vf', `fps=24/${seconds},scale=216:384,tile=8x3`, '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, 'render-sheet.png')]);
      const best = changed.indexOf(Math.max(...changed));
      if (process.env.ASM_SHOTS_DIR) await ffmpeg(['-ss', String(best / 5), '-i', made, '-frames:v', '1', path.join(process.env.ASM_SHOTS_DIR, 'render-frame.png')]);
    } finally { db.close(); }
  });
});
