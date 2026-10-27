// Polish + depth (editor plan Phase 3.2, review 104's deeper look): his own room softly out of focus behind him, a
// touch darker and cooler, with a fine grain; him on top with exactly the light polish. Synthetic clips and the
// stand-in cut-out (test/fixtures/fake-rvm-worker.mjs): no model, no person.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { DEPTH, DEPTH_MAX_SECONDS, DEPTH_VERSION, composeDepth, depthCacheInput, depthCacheKey, depthClip, depthGraph } from '../src/media/depth.js';
import { lookFilter, lookOf } from '../src/media/look.js';
import { MATTE_EDGES, MATTE_SUFFIX, studioCacheInput } from '../src/media/matte.js';
import { encodePresenter } from '../src/media/split.js';
import { previewPackage } from '../src/media/render.js';
import { sha256File } from '../src/core/util.js';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';

const FAKE = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-worker.mjs');
const STAND_IN = { ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath, ASM_MATTE_RVM_SCRIPT: FAKE };
const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}

/** Over every frame of a region (crop w:h:x:y): mean luma and chroma, and the spread of luma (90th - 10th percentile). */
async function region(file, crop, cwd) {
  const { stdout } = await ffmpeg(['-i', file, '-vf', `crop=${crop},signalstats,metadata=print:file=-`, '-an', '-f', 'null', '-'], { cwd });
  const all = (key) => [...stdout.matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([\\d.]+)`, 'g'))].map((m) => Number(m[1]));
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const [low, high] = [all('YLOW'), all('YHIGH')];
  return { y: mean(all('YAVG')), u: mean(all('UAVG')), v: mean(all('VAVG')), spread: mean(high.map((x, i) => x - low[i])) };
}

/**
 * 1.5 s at 1080x1920 with sound: a light wall with a dark grid in its top band (to see the blur), and him: a warm skin
 * tone where the stand-in cut-out finds him (the middle half of the frame), with a dark bar inside (to see he stays sharp).
 */
async function roomClip(dir) {
  const graph = [
    'color=c=0xC8C8C8:s=1080x1920:r=30:d=1.5,format=rgb24[base]',
    'color=c=0xC8C8C8:s=1080x360:r=30:d=1.5,format=rgb24,drawgrid=w=24:h=24:t=4:c=0x606060[grid]',
    '[base][grid]overlay=0:40:format=rgb,drawbox=x=270:y=480:w=540:h=960:color=0xC08060:t=fill,drawbox=x=520:y=800:w=40:h=300:color=0x402010:t=fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]',
  ].join(';');
  const clip = path.join(dir, 'room.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=1.5', '-filter_complex', graph, '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '6',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-shortest', clip], { cwd: dir });
  return clip;
}

test('the cache key holds the recording, the look measured on it, the recipe and the cut-out, apart from the studio\'s', () => {
  const look = lookFilter({ face: 110, background: 180 });
  const key = depthCacheKey('abc', look);
  assert.equal(key, depthCacheKey('abc', look));
  assert.notEqual(key, depthCacheKey('abd', look), 'another recording');
  assert.notEqual(key, depthCacheKey('abc', lookFilter({ face: 100, background: 180 })), 'another look measured on it');
  assert.notEqual(key, depthCacheKey('abc', look, 'rvm'), 'another cut-out');
  const input = depthCacheInput('abc', look);
  assert.deepEqual([input.kind, input.version, input.room, input.model], ['depth', DEPTH_VERSION, DEPTH, 'Xenova/modnet']);
  assert.notDeepEqual(input, studioCacheInput('abc', defaultSettings()));
});

test('the graph: the room weighted at full size, blurred at a quarter, shaded, cooled and grained; him with the polish', () => {
  const look = lookFilter({ face: 110, background: 180 });
  const g = depthGraph({ W: 1080, H: 1920, edge: MATTE_EDGES.normal, look, keepMatte: true });
  assert.match(g, /\[mw\]lut=y='if\(gt\(val,24\),0,255\)',erosion,erosion,erosion,format=gbrp,split=2\[wa\]\[wb\]/, 'the room for certain, 3 px clear of him');
  assert.match(g, /\[rf\]\[wa\]blend=all_mode=multiply,scale=270:480:flags=area,gblur=sigma=1\.250\[rb\]/, 'weighted before it is made smaller');
  assert.match(g, /\[wb\]scale=270:480:flags=area,gblur=sigma=1\.250,split=2\[wq\]\[wt\]/, 'the divisor from the same weights');
  assert.match(g, /\[rb\]\[wq\]blend=all_expr='if\(gt\(B,2\),min\(255,A\*255\/B\),A\)'\[rn\]/);
  assert.match(g, /\[rplain\]\[rn\]\[trust\]maskedmerge,lutrgb=r='val\*0\.9207':g='val\*0\.9300':b='val\*0\.9412'\[rs\]/, 'the plain blur where no room is near; 7% darker, a touch cooler');
  assert.match(g, /noise=c0s=5:c0f=t\+u\[bg\]/, 'the grain on luma only');
  assert.ok(g.includes(`[f0]${look},`), 'him with exactly the polish');
  assert.match(g, /split=3\[ma\]\[mw\]\[mo\]/, 'the finished matte kept (text can sit behind him)');
  // A smaller clip is blurred as much of its picture, and kept as far clear of him: both follow the height.
  const smaller = depthGraph({ W: 720, H: 1280, edge: MATTE_EDGES.normal, look });
  assert.match(smaller, /gblur=sigma=0\.833,split=2\[wq\]\[wt\]/);
  assert.match(smaller, /0,255\)',erosion,erosion,format=gbrp/);
});

test('depthClip: the room blurred, 7% darker and cooler, no shadow round him; him exactly as the light polish makes him', { skip: noFfmpeg, timeout: 300_000 }, async (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'depth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = await roomClip(dir);
  const look = lookFilter({ face: 130, background: 188 });
  const lines = [];
  const out = await withEnv(STAND_IN, () => depthClip({ dir, video: clip, look, log: (m) => lines.push(m) }));
  assert.equal(out, path.join(paths.data, 'cache', 'studio', `${depthCacheKey(await sha256File(clip), look, 'rvm')}.mp4`));
  const info = await probe(out);
  const v = info.streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height, v.pix_fmt, v.color_space], [1080, 1920, 'yuv420p', 'bt709']);
  assert.ok(info.streams.some((s) => s.codec_type === 'audio'), 'his sound is kept');
  assert.ok(Math.abs(Number(info.format.duration) - 1.5) < 0.1, `duration ${info.format.duration}`);
  assert.ok(fs.existsSync(out + MATTE_SUFFIX), 'his finished matte beside the clip');
  assert.deepEqual(JSON.parse(fs.readFileSync(`${out}.json`, 'utf8')), { kind: 'depth', depth: DEPTH_VERSION, youLuma: 140, roomLuma: 60, edge: 'normal', cutout: 'rvm' });
  assert.ok(!fs.existsSync(path.join(dir, 'depth_matte.mkv')), 'the working matte is not left behind');

  // The room far from him: the grid melts into the wall, and a plain part is 7% darker and a touch cooler.
  const [gridIn, gridOut] = [await region(clip, '880:240:100:100', dir), await region(out, '880:240:100:100', dir)];
  assert.ok(gridOut.spread < gridIn.spread * 0.5, `grid spread ${gridIn.spread.toFixed(1)} -> ${gridOut.spread.toFixed(1)}`);
  const [wallIn, wallOut] = [await region(clip, '880:240:100:1620', dir), await region(out, '880:240:100:1620', dir)];
  const shaded = 16 + DEPTH.shade * (wallIn.y - 16);
  assert.ok(Math.abs(wallOut.y - shaded) < 2, `wall ${wallIn.y.toFixed(1)} -> ${wallOut.y.toFixed(1)} (7% darker: ${shaded.toFixed(1)})`);
  assert.ok(wallOut.u - wallOut.v > wallIn.u - wallIn.v + 0.3, `cooler: U-V ${(wallIn.u - wallIn.v).toFixed(2)} -> ${(wallOut.u - wallOut.v).toFixed(2)}`);
  // No shadow round him: the wall just beside him (4-12 px from his edge) is as light as the wall far away. A plain
  // blur pulls his darker skin into it (3.75 levels here; AI-PopUp-work/rechecks/depth/halo-check.mjs).
  const beside = await region(out, '8:500:258:800', dir);
  assert.ok(Math.abs(beside.y - wallOut.y) < 1.5, `beside him ${beside.y.toFixed(1)}, far wall ${wallOut.y.toFixed(1)}`);

  // Him: through the presenter encode, exactly as the light polish alone makes him (same tones, same sharpness).
  const settings = defaultSettings();
  const shot = { dir, settings, pkg: { presenter: { mode: 'camera', focusY: 0.5 } }, asset: { path: clip }, total: 1.5, narrationWav: null, frame: { presH: 1920 }, faceAt: 0.5, faceY: 0.5 };
  await encodePresenter({ ...shot, sourceFile: clip, out: 'polish.mp4', look });
  await encodePresenter({ ...shot, sourceFile: out, out: 'depth.mp4' });
  for (const crop of ['200:400:330:560', '140:200:470:850']) {
    const [polish, depth] = [await region(path.join(dir, 'polish.mp4'), crop, dir), await region(path.join(dir, 'depth.mp4'), crop, dir)];
    for (const k of ['y', 'u', 'v', 'spread']) assert.ok(Math.abs(polish[k] - depth[k]) < 1.5, `him ${crop} ${k}: polish ${polish[k].toFixed(2)}, depth ${depth[k].toFixed(2)}`);
  }

  // Made once: the next render with the same cuts and look reuses it.
  const again = [];
  assert.equal(await withEnv(STAND_IN, () => depthClip({ dir, video: clip, look, log: (m) => again.push(m) })), out);
  assert.match(again.join(' '), /reusing/);
});

test('a patch of wall the cut-out is unsure of stays wall: the plain blur fills in where no sure room is near', { skip: noFfmpeg, timeout: 120_000 }, async (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'depth-haze-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A plain wall with him in the middle half; the matte also takes a 120 px patch of the wall for half him (MODNet's
  // unsure blobs in a busy room). Without the fill the patch's middle has no room near, and it came out black.
  await ffmpeg(['-filter_complex', 'color=c=0xC8C8C8:s=540x960:r=30:d=1,format=rgb24,drawbox=x=135:y=240:w=270:h=480:color=0xC08060:t=fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]', '-map', '[v]', '-c:v', 'libx264', '-crf', '6', 'clip.mp4'], { cwd: dir });
  await ffmpeg(['-i', 'clip.mp4', '-vf', "format=gray,lut=y=0,drawbox=x=135:y=240:w=270:h=480:color=white:t=fill,lut=y='if(gt(val,128),255,0)',drawbox=x=20:y=780:w=120:h=120:color=0x808080:t=fill", '-c:v', 'ffv1', 'matte.mkv'], { cwd: dir });
  const out = await composeDepth({ dir, video: path.join(dir, 'clip.mp4'), matte: path.join(dir, 'matte.mkv'), out: path.join(dir, 'depth.mp4'), look: lookFilter({ face: 130 }) });
  const [patch, wall] = [await region(out, '30:30:65:825', dir), await region(out, '240:100:240:790', dir)];
  assert.ok(patch.y > wall.y - 3, `the patch ${patch.y.toFixed(1)} against the wall ${wall.y.toFixed(1)}`);
});

test('without a cut-out here the clip keeps the light polish alone (null), and a failed full-resolution one says so', { skip: noFfmpeg, timeout: 120_000 }, async (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'depth-none-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = path.join(dir, 'me.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x705040:s=360x640:r=30:d=1', '-pix_fmt', 'yuv420p', clip]);
  const look = lookFilter({ face: 90 });
  const notes = [];
  assert.equal(await depthClip({ dir, video: clip, look, log: (m) => notes.push(m) }), null, 'tests never download the model');
  assert.match(notes.join(' '), /depth skipped: the cut-out model is not downloaded/);
  const failed = [];
  assert.equal(await withEnv({ ...STAND_IN, FAKE_RVM_FAIL: '1' }, () => depthClip({ dir, video: clip, look, log: (m) => failed.push(m) })), null);
  assert.match(failed.join(' '), /depth: the full-resolution cut-out failed, using the standard one/);
  assert.ok(!fs.existsSync(path.join(dir, 'depth_matte.mkv')));
  await assert.rejects(depthClip({ dir, video: clip, look: null }), /look measured/);
  // A clip longer than a short video's is refused before any cut-out (it would hold the laptop for an hour or more).
  const long = path.join(dir, 'long.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0x705040:s=64x64:r=1:d=${DEPTH_MAX_SECONDS + 1}`, '-pix_fmt', 'yuv420p', long]);
  const quiet = [];
  await assert.rejects(withEnv(STAND_IN, () => depthClip({ dir, video: long, look, log: (m) => quiet.push(m) })), /depth is for clips up to 5 minutes, this one runs 5\.0/);
  assert.deepEqual(quiet, [], 'no cut-out started');
});

test('a cancelled render stops the cut-out at once, and does not fall back to a second one', { skip: noFfmpeg, timeout: 60_000 }, async (t) => {
  const { withJobContext } = await import('../src/core/job-context.js');
  const { cutOut } = await import('../src/media/matte.js');
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'depth-cancel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = path.join(dir, 'me.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x705040:s=64x64:r=30:d=1', '-pix_fmt', 'yuv420p', clip]);
  const controller = new AbortController();
  const lines = [];
  const started = Date.now();
  setTimeout(() => controller.abort(new Error('cancelled by him')), 400);
  await assert.rejects(withEnv({ ...STAND_IN, FAKE_RVM_SLOW: '1' }, () => withJobContext({ signal: controller.signal, active: true, ownsLease: () => true },
    () => cutOut({ video: clip, out: path.join(dir, 'm.mkv'), label: 'depth', log: (m) => lines.push(m) }))), /cancelled by him/);
  assert.ok(Date.now() - started < 20_000, 'the slow worker was stopped, not waited for');
  assert.ok(!lines.some((l) => /using the standard one/.test(l)), lines.join('\n'));
});

test('the look: depth is a camera clip in his own room only; the quick look shows the polish without the cut-out', () => {
  const pkg = (presenter) => ({ presenter });
  assert.equal(lookOf(pkg({ mode: 'camera', look: 'depth' })), 'depth');
  assert.equal(lookOf(pkg({ mode: 'camera', look: 'depth', background: 'studio' })), 'original');
  assert.equal(lookOf(pkg({ mode: 'avatar', look: 'depth' })), 'original');
  const depth = { scenes: [], presenter: { mode: 'camera', look: 'depth' } };
  assert.deepEqual(previewPackage(depth).presenter, { mode: 'camera', look: 'polish' });
  assert.equal(depth.presenter.look, 'depth', 'the video itself is untouched');
  assert.deepEqual(previewPackage({ presenter: { mode: 'camera', look: 'depth', background: 'studio' } }).presenter, { mode: 'camera', look: 'polish', background: 'original' });
  const polish = { presenter: { mode: 'camera', look: 'polish' } };
  assert.equal(previewPackage(polish), polish);
});

test('a depth video renders: the same face as with the light polish (never polished twice), only the room darker', { skip: noFfmpeg, timeout: 600_000 }, async () => {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { applyPresenter } = await import('../src/content/presenter.js');
  const { renderContent } = await import('../src/media/render.js');
  const { nowIso } = await import('../src/core/util.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
    // A light wall and his face (darker, warm) where the stand-in cut-out finds him: the middle half of the picture.
    const clip = path.join(paths.uploads, 'depth-camera.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-filter_complex', 'color=c=0xC8C8C8:s=720x1280:r=30:d=6,format=rgb24,drawbox=x=180:y=320:w=360:h=640:color=0x9C7462:t=fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]', '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-crf', '8', '-c:a', 'aac', '-shortest', clip]);
    const sha = await sha256File(clip);
    const rendered = {};
    for (const look of ['polish', 'depth']) {
      const item = createContentItem(db, { title: `Recorded tutorial (${look})`, series: 'ai-in-30', pillar: 'tutorial' });
      const assetId = `ast_depth_${look}`;
      db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at) VALUES (?,'presenter_video',?,'camera.mp4',?,'user_upload','owned',1,1,?,?)", assetId, clip, sha, item.id, nowIso());
      addVersion(db, item.id, applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId, layout: 'face', background: 'original', look }), { createdBy: 'test' });
      const lines = [];
      const { renderId } = await withEnv(STAND_IN, () => renderContent({ db, secrets: null, settings, contentId: item.id, log: (m) => lines.push(String(m)) }));
      rendered[look] = { render: db.get('SELECT * FROM renders WHERE id = ?', renderId), lines };
    }
    const { render: depth, lines } = rendered.depth;
    assert.equal(depth.status, 'succeeded');
    assert.ok(lines.some((l) => /depth: .*frames cut out, your room softly out of focus/.test(l)), lines.join('\n'));
    assert.equal(JSON.parse(depth.timings_json).look.depth, DEPTH_VERSION, 'noted with the look (covers take the polish from it)');
    assert.equal(JSON.parse(depth.timings_json).captionClearance.status, 'unknown', 'the rectangular stand-in matte cannot measure anatomy');
    assert.equal(JSON.parse(rendered.polish.render.timings_json).look.depth, undefined);
    const v = (await probe(depth.video_path)).streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([v.width, v.height], [1080, 1920]);
    // After the opening title: his face the same in both, the wall beside him darker with depth. Where the face box
    // lands in the frame (face-first scales the clip and moves it down so the face sits at FACE_FULL_AT).
    const { facePlacement } = await import('../src/media/slides.js');
    const place = facePlacement({ iw: 720, ih: 1280, faceY: settings.presenter.focusY });
    const top = Math.round(320 * place.scale - place.cropY + place.shift);
    const [faceBox, wallBox] = [`160:160:460:${top + 200}`, `120:200:60:${top + 200}`];
    const at = async (render, crop) => {
      const frames = path.join(path.dirname(render.video_path), `look-${crop.replaceAll(':', '-')}.mp4`);
      await ffmpeg(['-ss', '5.2', '-t', '0.6', '-i', render.video_path, '-an', '-c:v', 'libx264', '-crf', '0', frames]);
      return region(frames, crop, path.dirname(frames));
    };
    const [faceP, faceD] = [await at(rendered.polish.render, faceBox), await at(depth, faceBox)];
    assert.ok(faceP.v > faceP.u + 10, `the box measured is his warm face, not the wall: ${JSON.stringify(faceP)}`);
    assert.ok(Math.abs(faceP.y - faceD.y) < 2 && Math.abs(faceP.u - faceD.u) < 1.5 && Math.abs(faceP.v - faceD.v) < 1.5, `face: polish ${JSON.stringify(faceP)}, depth ${JSON.stringify(faceD)}`);
    const [wallP, wallD] = [await at(rendered.polish.render, wallBox), await at(depth, wallBox)];
    assert.ok(wallD.y < wallP.y - 3, `wall: polish ${wallP.y.toFixed(1)}, depth ${wallD.y.toFixed(1)}`);
  } finally {
    db.close();
  }
});

test('QC says when the look he chose is not in the video (never a silent fallback)', async () => {
  const { lookCheck } = await import('../src/qc/run.js');
  const pkg = (look) => ({ presenter: { mode: 'camera', look } });
  const polished = { look: { version: 1, face: 110, background: 180 } };
  const deep = { look: { ...polished.look, depth: DEPTH_VERSION } };
  assert.equal(lookCheck(pkg('depth'), deep), null);
  assert.equal(lookCheck(pkg('polish'), polished), null);
  assert.equal(lookCheck(pkg('original'), {}), null);
  assert.equal(lookCheck({ presenter: { mode: 'avatar', look: 'depth' } }, {}), null, 'no look to give');
  const noCut = lookCheck(pkg('depth'), polished);
  assert.deepEqual([noCut.id, noCut.status], ['look.applied', 'warn']);
  assert.match(noCut.detail, /light polish \+ depth, but your room could not be cut out, so the video has the light polish alone/);
  assert.match(lookCheck(pkg('polish'), {}).detail, /could not be measured, so it stays as recorded/);
  assert.match(lookCheck(pkg('depth'), null).detail, /stays as recorded/);
  // The reason the render gave, when it gave one.
  const why = lookCheck(pkg('depth'), { look: { ...polished.look, depthSkipped: 'depth is for clips up to 5 minutes, this one runs 7.2' } });
  assert.match(why.detail, /could not be cut out \(depth is for clips up to 5 minutes, this one runs 7\.2\), so the video has the light polish alone/);
});

test('Setup offers exactly the looks a video can have', async () => {
  const { settingsSchema } = await import('../src/core/settings.js');
  const { LOOK_NAMES, LOOK_LABELS } = await import('../src/content/package-schema.js');
  assert.deepEqual([...settingsSchema.shape.presenter.shape.look.options].sort(), [...LOOK_NAMES].sort());
  assert.deepEqual(Object.keys(LOOK_LABELS).sort(), [...LOOK_NAMES].sort());
});

test('setLook takes depth as his decision, with its own version note', async () => {
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { setLook } = await import('../src/content/presenter-actions.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, { ...packageFromIdea(idea, settings), presenter: { mode: 'camera', assetId: null, focusY: 0.4, look: 'polish' } }, { createdBy: 'owner' });
    assert.equal(setLook(db, settings, item.id, 'depth').look, 'depth');
    const v = currentVersion(db, item.id);
    assert.equal(v.package.presenter.look, 'depth');
    assert.equal(db.get('SELECT change_note FROM content_versions WHERE id = ?', v.id).change_note, 'Look: light polish + depth');
    const decision = db.get("SELECT detail_json FROM edit_decisions WHERE content_id = ? AND kind = 'look.presenter'", item.id);
    assert.deepEqual(JSON.parse(decision.detail_json), { from: 'polish', to: 'depth' });
    // Setup may make it the default for new camera videos.
    assert.equal(settingsFor(db, { presenter: { look: 'depth' } }).presenter.look, 'depth');
  } finally {
    db.close();
  }
});
