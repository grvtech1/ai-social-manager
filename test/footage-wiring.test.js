// The places in renderContent that use the effects. A real face-first render on this PC: FFmpeg draws the video, the
// cut-out is the stand-in worker, and the drawing browser is replaced by plain pictures of the right length
// (footageSeams.draw). footageSeams.onCues and onMux show what the captions and the last pass are given.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { freshDb, settingsFor } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { nowIso, sha256File } from '../src/core/util.js';
import { keptFor } from '../src/media/cutout/keep.js';
import { FINDING } from '../src/media/cutout/model.js';
import { WALL_VERSION } from '../src/media/cutout/wall.js';
import { frameReader } from '../src/media/footage-render-frames.js';
import { renderFootageParts } from '../src/media/footage-render.js';
import { locateBrowser } from '../src/media/cdp.js';
import { runQc } from '../src/qc/run.js';
import { assertBt709 } from './colour-helpers.js';
import { reasonText } from '../public/v5/strings/check-reasons.js';
import { scanOf } from './room-fixture.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const PERSON = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-person-worker.mjs');
Object.assign(process.env, { ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath, ASM_MATTE_RVM_SCRIPT: PERSON });

// the first line carries the opening title, so no effect is on it
const LINES = ['Claude ne police ko ek tip di.', 'The tip was flagged as spam there.', 'Comment mein batao aap kya karte.'];
const SECONDS = 2.4; // each line
const TOTAL = LINES.length * SECONDS;
const HEAD = scanOf({ hair: 576, face: 980, seconds: TOTAL }); // where fake-rvm-person-worker.mjs puts his head: a tag is only drawn when his takes are measured
const WORDS = LINES.flatMap((line, l) => {
  const words = line.replace(/\./g, '').split(' ');
  const step = (SECONDS - 0.2) / words.length;
  return words.map((text, i) => ({ text, start: Math.round((l * SECONDS + 0.1 + i * step) * 1000) / 1000, end: Math.round((l * SECONDS + 0.1 + (i + 0.8) * step) * 1000) / 1000 }));
});
const PAGE_WORDS = [['The', 40, 120, 40, 22, 1], ['tip', 90, 120, 36, 22, 1], ['was', 136, 120, 44, 22, 1], ['flagged', 190, 120, 80, 22, 1], ['as', 280, 120, 24, 22, 1], ['spam.', 314, 120, 60, 22, 1]];
const PAGE_META = { url: 'https://example.com/a', finalUrl: 'https://example.com/a', title: 'A tip', css: { w: 450, h: 300 }, scale: 2, y0: 0, docHeight: 1200, truncated: false, words: PAGE_WORDS, blocks: [[30, 110, 380, 40]], images: [], fields: [], pii: [] };

const addAsset = async (db, contentId, id, kind, file, meta) => db.run(
  "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, privacy_checked, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', '[]', 1, 1, ?, ?, ?)",
  id, kind, file, path.basename(file), await sha256File(file), contentId, nowIso(), JSON.stringify(meta));

/** A face-first video of three lines, the second with a page card, and `effects` on its words. */
async function video(name, effects, look = 'original', production = {}) {
  ensureDataDirs();
  const db = freshDb(`fx-wiring-${name}`);
  const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' }, footageEffects: effects.length > 0, sfx: { enabled: true }, ...production }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
  const item = createContentItem(db, { title: `Wiring ${name}`, series: 'ai-in-30', pillar: 'tutorial' });
  const clip = path.join(paths.uploads, `wiring-${name}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0x9C7462:s=720x1280:r=30:d=${TOTAL}`, '-f', 'lavfi', '-i', `sine=frequency=300:duration=${TOTAL}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', clip]);
  const still = path.join(paths.uploads, `wiring-${name}.png`);
  const bars = PAGE_WORDS.map(([, x, y, w, h]) => `<rect x="${x * 2}" y="${(y + 5) * 2}" width="${w * 2}" height="${(h - 10) * 2}" fill="#111"/>`).join('');
  fs.writeFileSync(still, new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#fff"/>${bars}</svg>`).render().asPng());
  await addAsset(db, item.id, 'ast_take_w', 'take_video', clip, { takeFace: HEAD, transcript: { source: 'test', method: 'asr', clock: 'file', words: WORDS } });
  await addAsset(db, item.id, 'ast_page_w', 'page_still', still, PAGE_META);
  const frames = (i) => Math.round(i * SECONDS * 30);
  const segments = LINES.map((_, i) => ({ takeId: 'ast_take_w', in: frames(i) / 30, out: frames(i + 1) / 30, wordsIn: frames(i) / 30, wordsOut: frames(i + 1) / 30, f0: frames(i), f1: frames(i + 1), frames: frames(i + 1) - frames(i), lineId: `s${i + 1}:1`, sceneId: `s${i + 1}` }));
  const lines = LINES.map((text, i) => ({ id: `s${i + 1}:1`, sceneId: `s${i + 1}`, text, start: i * SECONDS, end: (i + 1) * SECONDS }));
  await addAsset(db, item.id, 'ast_joined_w', 'presenter_video', clip, { takeFace: HEAD, joinedFrom: { engine: 'lines', tight: true, speed: 1, shifts: {}, segments, lines } });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, broll: _r, ...scene } = base.scenes[i];
    return { ...scene, id: `s${i + 1}`, narration, claimIds: [], beats: [], visual: { type: 'title', headline: 'AI' },
      ...(i === 1 ? { shot: 'cutaway', broll: { kind: 'page', assetId: 'ast_page_w', page: { marks: [{ text: 'flagged as spam' }], stamps: [{ text: 'Spam folder', kind: 'ok' }] } } } : {}) };
  });
  const pkg = applyPresenter({ ...base, scenes, claims: [] }, { mode: 'camera', assetId: 'ast_joined_w', layout: 'face', background: 'original', look, focusY: 0.56 });
  const anchored = effects.map(({ effect, scene, first, last = first, params = {} }, i) => {
    const before = LINES.slice(0, scene - 1).join(' ').replace(/\./g, '').split(' ').filter(Boolean).length;
    const [a, b] = [before + first, before + last];
    return { id: `fx${i + 1}`, effect, v: 1, params, by: 'owner', anchor: { sceneId: `s${scene}`, takeId: 'ast_take_w', firstWord: a, lastWord: b, from: WORDS[a].start, to: WORDS[b].end, heard: WORDS[a].text, lead: 0, lag: 0 } };
  });
  addVersion(db, item.id, { ...pkg, ...(anchored.length ? { editSettings: { effects: anchored } } : {}) }, { createdBy: 'test' });
  return { db, settings, item };
}

/** Plain pictures of the right length in place of the drawn parts. `broken`: files FFmpeg cannot read. */
const pictures = (broken = false) => async ({ parts, dir }) => Promise.all(parts.map(async (part, i) => {
  const file = path.join(dir, `fx-${part.hook}-${i}-sw.mp4`);
  if (broken) fs.writeFileSync(file, 'not a video');
  else await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x224466:s=1080x1920:r=30', '-frames:v', String(part.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
  return { file };
}));

async function render({ db, settings, item }, seams = {}) {
  const passes = [];
  const lines = [];
  let cues = [];
  const footageSeams = { matte: seams.matte, him: seams.him, draw: seams.draw ?? pictures(seams.broken), onCues: (made) => { cues = made; }, onMux: (args) => { passes.push(args); seams.onMux?.(args); } };
  const { renderId } = await renderContent({ db, secrets: null, settings, contentId: item.id, footageSeams, log: (m) => lines.push(String(m)) });
  const row = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  return { passes, cues, lines, notes: JSON.parse(row.timings_json).footageNotes ?? [], file: row.video_path };
}

const PAGE = { effect: 'page', scene: 2, first: 3, last: 6 };

test('a page close-up silences the card it replaces, and a last pass that fails with a whip is run again without it', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  const card = await video('card', []);
  const before = await render(card);
  assert.ok(before.passes[0].popTimes.length > 0, `the page card has its pop: ${JSON.stringify(before.passes[0].popTimes)}`);
  const made = await video('closeup', [PAGE, { effect: 'whip', scene: 2, first: 3 }]);
  let refused = 0;
  const after = await render(made, { onMux: (args) => { if (args.over.length && !refused++) throw new Error('the graph is refused'); } });
  assert.deepEqual(after.passes[0].popTimes, [], `the replaced card is silent: ${after.lines.join('\n')}`);
  assert.deepEqual(after.passes.map((p) => p.over.length > 0), [true, false], JSON.stringify(after.notes));
  assert.deepEqual(after.notes.filter((n) => !n.drawn).map((n) => n.effect), ['whip'], 'the close-up is drawn, the whip is not');
  assert.ok(fs.existsSync(after.file));
});

test('a caption does not take the band above his head while a number tag hangs there', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  // the depth look measures his face for the captions; the third line has no title and no card on it
  const third = (passes) => passes.cues.filter((c) => c.start >= 2 * SECONDS);
  const plain = third(await render(await video('plain', [], 'depth')));
  assert.ok(plain.length > 0 && plain.every((c) => c.upperBandOccupied === false), JSON.stringify(plain));
  const tagged = await render(await video('tag', [{ effect: 'tag', scene: 3, first: 1, last: 4 }], 'depth'));
  assert.deepEqual(tagged.notes.filter((n) => !n.drawn), [], tagged.lines.join('\n'));
  assert.ok(third(tagged).some((c) => c.upperBandOccupied), JSON.stringify(third(tagged)));
});

test('an effect behind him gets the empty wall through the same encode as his own picture', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  const made = await video('behind', [{ effect: 'zoom', scene: 3, first: 2 }]);
  const { path: take, sha256: hash } = made.db.get("SELECT path, sha256 FROM assets WHERE id = 'ast_take_w' AND content_id = ?", made.item.id);
  // the wall of this recording, as if it had been found before: no model runs here
  await keptFor({ what: WALL_VERSION, model: FINDING.sha256, take: hash }, async (dir) => { fs.copyFileSync(take, path.join(dir, 'wall.mp4')); return { from: 'the empty room', wallKnown: 100, known: false }; });
  let asked = null;
  let colours = null;
  const colourOf = async (file) => { const reader = frameReader(file, { first: 0, count: 1, width: 1080, height: 1920 }); const frame = await reader.next(); await reader.stop(); return [...frame.subarray(4 * 1080 * 900, 4 * 1080 * 900 + 3)]; };
  const him = { models: async () => ({ finding: 'not used', matting: 'not used' }), cut: async (job) => { asked = job; colours = await Promise.all([job.source, job.wall.file].map(colourOf)); return { failed: 'Seen.' }; } };
  await render(made, { him, draw: async (job) => {
    const [part] = job.parts;
    assert.deepEqual(await job.files.him({ part, first: part.inputs.a.first, count: 1 }), { failed: 'Seen.' });
    return pictures()(job);
  } });
  assert.deepEqual([path.basename(asked.wall.file), asked.wall.wallKnown], ['presenter_wall_ast_take_w.mp4', 100]);
  colours[0].forEach((value, p) => assert.ok(Math.abs(value - colours[1][p]) <= 2, JSON.stringify(colours)));
});

test('a word on the wall of his own recording is planned: the render measures him for it, and the check is told where it is', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  const made = await video('word', [{ effect: 'wallword', scene: 3, first: 2, params: { word: 'GO' } }], 'original', { footageHim: true });
  const measured = [];
  // the model stands in: a matte was asked for, and this is what is read from it
  const matte = { cut: async ({ out }) => { measured.push(out); fs.writeFileSync(out, 'matte'); return { r: {} }; }, read: async () => ({ headTop: 0.3, neck: 0.55, faceY: 0.45, faceX: 0.5, head: { left: 0.3, right: 0.7, top: 0.3, bottom: 0.55 } }) };
  let [parts, asked] = [[], null];
  const him = {
    models: async () => ({ finding: 'not used', matting: 'not used' }),
    find: async ({ file }) => ({ file, known: null, wallKnown: 100 }), // his take stands in for its empty wall
    cut: async (job) => { asked = job; return { failed: 'Seen.' }; },
  };
  const { notes } = await render(made, { matte, him, draw: async (job) => {
    parts = job.parts;
    await job.files.him({ part: parts[0], first: parts[0].inputs.a.first, count: 1 });
    return pictures()(job);
  } });
  assert.equal(measured.length, 1);
  assert.equal(parts[0]?.scene.behind?.kind, 'word', JSON.stringify(notes));
  assert.equal(parts[0].inputs.him.frames, 'part');
  const { x, y, width, height } = asked.box;
  assert.ok(x >= 0 && y >= 0 && width > 40 && height > 40 && x + width <= 1080 && y + height <= 1920, JSON.stringify(asked.box));
});

test('a video is still made, without its effects, when the picture cannot be put together with them', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  const his = await video('broken', [{ effect: 'zoom', scene: 3, first: 2 }]);
  const made = await render(his, { broken: true });
  assert.ok(fs.existsSync(made.file));
  assert.deepEqual(made.notes.map((n) => [n.effect, n.drawn]), [['zoom', false]]);
  assert.match(made.notes[0].message, /could not be put together/);
  // and he reads it on Check: which effect, where, and why, with the captions filed beside it
  await runQc({ db: his.db, settings: his.settings, contentId: his.item.id });
  const checks = JSON.parse(his.db.get('SELECT checks_json FROM qc_reports WHERE content_id = ?', his.item.id).checks_json);
  const lost = checks.find((c) => c.id === 'effects.missing');
  assert.equal(lost.status, 'warn');
  assert.match(reasonText(lost), /^Your zoom in at 0:05 is not in the video: the video could not be put together with this effect, so it was left out\.$/);
  const filed = JSON.parse(his.db.get('SELECT timings_json FROM renders WHERE content_id = ?', his.item.id).timings_json).captionTimes;
  assert.deepEqual(filed.shown.map(([, , text]) => text).join(' ').replace(/\s+/g, ' ').split(' ').length, WORDS.length, JSON.stringify(filed));
  assert.deepEqual(filed.off, []);
});

test('a page an effect brings with it: the close-up is drawn where there is no page, and the privacy check asks for your look', { skip: noFfmpeg, timeout: 380_000 }, async () => {
  const from = { assetId: 'ast_own_w', text: 'flagged as spam' };
  const made = await video('own', [{ effect: 'page', scene: 3, first: 1, last: 4, params: { from } }]);
  const still = made.db.get('SELECT path FROM assets WHERE id = ?', 'ast_page_w').path;
  const own = `${still}.own.png`; // another picture: the same bytes he has looked at once are not asked about again (src/qc/looked.js)
  fs.writeFileSync(own, Buffer.concat([fs.readFileSync(still), Buffer.from('own')]));
  await addAsset(made.db, made.item.id, from.assetId, 'page_still', own, PAGE_META);
  made.db.run('UPDATE assets SET privacy_checked = 0 WHERE id = ?', from.assetId);
  const drawn = [];
  const out = await render(made, { draw: async (job) => { drawn.push(...job.parts.map((p) => [p.inputs.page?.ref, p.cardOf])); return pictures()(job); } });
  assert.deepEqual(drawn, [[from.assetId, undefined]], out.lines.join('\n'));
  const files = JSON.parse(made.db.get('SELECT assets_json FROM renders WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', made.item.id).assets_json);
  assert.deepEqual(files.filter((a) => a.assetId === from.assetId).map((a) => [a.kind, a.privacy_checked]), [['page_still', false]]);
  await runQc({ db: made.db, settings: made.settings, contentId: made.item.id });
  const checks = JSON.parse(made.db.get('SELECT checks_json FROM qc_reports WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', made.item.id).checks_json);
  assert.equal(checks.find((c) => c.id === 'privacy.media').status, 'fail');
});

const noBrowser = !locateBrowser() && 'No browser on this computer';

test('after a change of the captions only, the effects drawn before are used again: not one picture is drawn', { skip: noFfmpeg || noBrowser, timeout: 900_000 }, async (t) => {
  Object.assign(process.env, { ASM_STAGE_CACHE: 'on', ASM_STAGE_MARGIN_BYTES: '0' });
  t.after(() => { process.env.ASM_STAGE_CACHE = 'off'; delete process.env.ASM_STAGE_MARGIN_BYTES; });
  let pictures = 0;
  // the real drawing, on the processor: a machine without a graphics chip keeps its parts when that was asked for
  const draw = (job) => renderFootageParts({ ...job, forceSoftware: true, freeMb: async () => 10_000, beforeFrame: () => { pictures += 1; } });
  // an effect under the captions and one over them, as in the whip test above
  const made = await video('kept', [PAGE, { effect: 'whip', scene: 2, first: 3 }]);
  const first = await render(made, { draw });
  assert.deepEqual(first.notes.filter((n) => !n.drawn), [], first.lines.join('\n'));
  assert.ok(pictures > 0, 'the first render draws');
  await assertBt709(first.file); // the finished video says BT.709 in all three tags
  pictures = 0;
  const { production } = made.settings;
  const boxed = { ...production, captions: { ...production.captions, highlightStyle: 'box' } };
  const second = await render({ ...made, settings: { ...made.settings, production: boxed } }, { draw });
  assert.notEqual(second.file, first.file, 'it is a new video');
  assert.deepEqual(second.notes.filter((n) => !n.drawn), []);
  assert.equal(pictures, 0, second.lines.join('\n'));
});
