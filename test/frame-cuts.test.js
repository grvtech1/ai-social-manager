// The pictures of a video that are joined end to end are whole frames, the voice is not. Rounding each point by itself added up: ten points of
// 1.985 s put the last picture 135 ms after its words. pictureSlots rounds the running total, so no cut is ever more than half a frame off.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cutSlot, pictureSlots } from '../src/media/frame-cuts.js';
import { encodeStockClip } from '../src/media/split.js';
import { fingerprintFixes, renderSettings } from '../src/media/render.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { sha256 } from '../src/core/util.js';
import { freshDb, settingsFor } from './helpers.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const HALF_FRAME = 1 / 60 + 1e-9;
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** How far each cut of the joined pictures (their frames added up) is from the same cut in the voice, in seconds. */
const cutErrors = (durations) => {
  const slots = pictureSlots(durations);
  return durations.map((_, i) => sum(slots.slice(0, i + 1).map((s) => s.frames)) / 30 - sum(durations.slice(0, i + 1)));
};
const worstMs = (durations) => Math.round(1000 * Math.max(...cutErrors(durations).map(Math.abs)));

for (const beat of [2.038, 2.033, 1.985]) {
  test(`ten points of ${beat} s: every cut of the picture is within half a frame of the voice`, () => {
    const worst = worstMs(Array(10).fill(beat));
    assert.ok(worst <= 17, `the worst cut is ${worst} ms off`);
  });
}

test('mixed points, 3 to 25 of them: never more than half a frame, the total too, and the voice is not changed', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let run = 0; run < 200; run += 1) {
    const durations = Object.freeze(Array.from({ length: 3 + (run % 23) }, () => 1.2 + 5 * random()));
    const errors = cutErrors(durations);
    assert.ok(errors.every((e) => Math.abs(e) <= HALF_FRAME), `run ${run}: ${errors.map((e) => (e * 1000).toFixed(1))}`);
  }
});

test('a slot starts where the one before it ends, and lasts at least one frame', () => {
  const slots = pictureSlots([2.038, 0.005, 0.005, 1.985, 3]);
  slots.forEach((s, i) => {
    assert.ok(s.frames >= 1, `slot ${i} has ${s.frames} frames`);
    assert.ok(Math.abs(s.start * 30 - sum(slots.slice(0, i).map((x) => x.frames))) < 1e-6, `slot ${i} starts at ${s.start}`);
  });
  assert.deepEqual(pictureSlots([]), []);
});

test('a slot cut in two (the cold open and the rest of the hook) keeps exactly its frames, so no later cut moves', () => {
  for (let i = 0; i < 4000; i += 1) {
    const [slot] = pictureSlots([2.2 + (i * 7919 % 5000) / 1000]);
    const parts = cutSlot(slot, 1.5 + (i * 104729 % 600) / 1000);
    assert.equal(parts.length, 2);
    assert.equal(parts[0].frames + parts[1].frames, slot.frames);
    assert.ok(parts.every((p) => p.frames >= 1 && Math.floor((p.frames * 1000) / 30) / 1000 === p.seconds));
  }
  const [slot] = pictureSlots([2]);
  assert.deepEqual(cutSlot(slot, 1.99).map((p) => p.frames), [60], 'less than a frame is left: one part');
  assert.deepEqual(cutSlot(slot, 5).map((p) => p.frames), [60]);
});

test('`seconds` gives an encoder exactly `frames` frames, whether it rounds the length or keeps every frame that starts before it', () => {
  for (let frames = 1; frames <= 900; frames += 1) {
    const [{ seconds, frames: got }] = pictureSlots([frames / 30]);
    const written = Number(seconds.toFixed(3)); // the encoders write -t to the millisecond
    assert.deepEqual([got, Math.round(written * 30), Math.ceil(written * 30 - 1e-9)], [frames, frames, frames], `${seconds} s`);
  }
});

const savedShot = { shot: {
  schema: 'aipop.shot/1', opKey: sha256('op'), payloadDigest: sha256('payload'),
  line: { contentId: 'vid_1', versionId: 'ver_1', lineId: 'ln_1', textHash: 'abc', occurrence: 1, secondsWanted: 2 },
  master: { sha256: sha256('master'), bytes: 6, frames: 60, fps: 30, durationS: 2, width: 1080, height: 1920, vcodec: 'h264', firstPts: 0, hasAudio: false },
  origin: { route: '3d-kit', mode: 'master', specSha256: sha256('spec'), kitCommit: 'unknown', template: 'hero3d', reelId: 'reel_1', sourceJobId: 'job_1' },
  events: [], sound: { stemSha256: null, receiptSha256: null },
  rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
} };

test('only a video with a saved 3D shot in its joined pictures renders fresh once; every other fingerprint is as it was', () => {
  const db = freshDb();
  try {
    const add = (id, meta) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, meta_json, created_at) VALUES (?, 'ai_video', 'x.mp4', 'x.mp4', 'x', 'generated', 'owned', ?, 'now')", id, JSON.stringify(meta));
    add('ast_shot', savedShot);
    add('ast_cat', { prompt: 'a cat' });
    const fixes = (assetId, layout) => fingerprintFixes(db, settingsFor(db, {}), { presenter: {}, scenes: [{ visual: { type: 'icon' }, broll: { kind: 'ai', assetId } }] }, layout);
    for (const layout of ['full', 'split', 'mixed']) assert.equal(fixes('ast_shot', layout).frameCuts, true, layout);
    assert.equal('frameCuts' in fixes('ast_shot', 'face'), false, 'face-first: each picture is laid at its own time, nothing adds up');
    assert.equal('frameCuts' in fixes('ast_cat', 'full'), false, 'an ordinary clip');
    const held = (given) => renderSettings(settingsFor(db, {}), null, null, null, null, null, false, null, null, given);
    assert.equal(held(fixes('ast_shot', 'full')).frameCuts, 1, 'and it is part of what the fingerprint is made of');
    assert.equal('frameCuts' in held(fixes('ast_cat', 'full')), false);
  } finally {
    db.close();
  }
});

/** The frames of a video at which its middle (clear of the captions and the tags) turns from dark to light or back. */
async function flipsOf(file, dir) {
  const raw = path.join(dir, 'gray.raw');
  await ffmpeg(['-y', '-i', file, '-vf', 'crop=200:200:440:760,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', raw]);
  const light = [...fs.readFileSync(raw)].map((v) => v > 127);
  return { frames: light.length, flips: light.flatMap((v, i) => (i && v !== light[i - 1] ? [i] : [])) };
}

test('a saved 3D shot of 60 frames fills a slot of 62 (the most it is ever asked for): held on its last frame, no frame short', { skip: noFfmpeg, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hold-'));
  try {
    const shot = path.join(dir, 'shot.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=270x480:r=30:d=2', '-pix_fmt', 'yuv420p', shot]);
    for (const beats of [[2.038, 2.038, 2.038, 2.038], [2, 2]]) {
      const slot = pictureSlots(beats).at(-1);
      const out = await encodeStockClip({ dir, index: slot.frames, asset: { path: shot }, duration: slot.seconds, frame: { clipH: 480, top: 0 }, exact: true });
      const frames = Number((await probe(out)).streams.find((s) => s.codec_type === 'video').nb_frames);
      assert.equal(frames, slot.frames);
    }
    assert.equal(pictureSlots([2.038, 2.038, 2.038, 2.038]).at(-1).frames, 62);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a real render of ten points of 1.985 s: each picture changes with its words, to within a frame, and the video ends with the voice', { skip: noFfmpeg, timeout: 420_000 }, async () => {
  const { paths } = await import('../src/config.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { setBroll, withDisclosures } = await import('../src/content/presenter.js');
  const { renderContent } = await import('../src/media/render.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const db = freshDb();
  const BEAT = 1.985;
  const total = 10 * BEAT;
  try {
    const settings = settingsFor(db, {
      production: { motion: 'none', progressBar: false, voice: { provider: 'upload' }, tighten: { enabled: false }, cleanup: { enabled: false } },
      hardware: { x264Preset: 'ultrafast' },
    });
    const idea = getIdea('counter-arguments');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    fs.mkdirSync(paths.uploads, { recursive: true });
    const add = async (id, kind, args, meta = null) => {
      const file = path.join(paths.uploads, `${id}.${kind === 'ai_video' ? 'mp4' : 'wav'}`);
      await ffmpeg(['-y', '-f', 'lavfi', '-i', ...args, file]);
      db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, privacy_checked, content_id, meta_json, created_at)
              VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', 1, 1, ?, ?, '2026-12-25T00:00:00Z')`, id, kind, file, path.basename(file), sha256(id), item.id, JSON.stringify(meta));
      return id;
    };
    const clips = [
      await add('ast_dark', 'ai_video', ['color=c=black:s=270x480:r=30:d=3', '-pix_fmt', 'yuv420p']),
      await add('ast_light', 'ai_video', ['color=c=white:s=270x480:r=30:d=3', '-pix_fmt', 'yuv420p']),
    ];
    // A voice of ten equal points, each start marked as he marks them while he records ("next point").
    await add('ast_voice', 'audio_narration', [`sine=frequency=220:duration=${total}:sample_rate=48000`], { markers: Array.from({ length: 9 }, (_, i) => (i + 1) * BEAT) });
    const base = packageFromIdea(idea, settings);
    const scenes = Array.from({ length: 10 }, (_, i) => ({ ...base.scenes[i ? 1 : 0], id: `s${i + 1}` }));
    const pkg = scenes.reduce((p, s, i) => setBroll(p, s.id, { kind: 'ai', assetId: clips[i % 2], prompt: 'test' }), { ...base, scenes });
    addVersion(db, item.id, withDisclosures(pkg, { syntheticVideo: true }), { createdBy: 'template' });
    const { renderId } = await renderContent({ db, secrets: null, settings, contentId: item.id });
    const r = db.get('SELECT * FROM renders WHERE id = ?', renderId);
    const starts = JSON.parse(r.timings_json).scenes.map((s) => s.start);
    starts.forEach((s, i) => assert.ok(Math.abs(s - i * BEAT) < 0.002, `point ${i + 1} is spoken from ${s} s`));
    const { frames, flips } = await flipsOf(r.video_path, r.dir);
    const off = flips.map((f, i) => Math.round((f / 30 - starts[i + 1]) * 1000));
    assert.equal(flips.length, 9, `pictures change at frames ${flips}`);
    assert.ok(off.every((ms) => Math.abs(ms) <= 17), `picture minus words at each cut: ${off.join(', ')} ms`);
    assert.ok(Math.abs(frames - total * 30) <= 1, `${frames} frames for ${total} s of voice`);
  } finally {
    db.close();
  }
});
