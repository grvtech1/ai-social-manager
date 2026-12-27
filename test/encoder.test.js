// The encoder of the join and of the last pass (media/encoder.js): x264 unless the chip is asked for and works, the same
// pass again with x264 when the chip fails, and BT.709 said in all three colour tags.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { BT709, joinArgs, lastPassArgs, withEncoder } from '../src/media/encoder.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { encodeFrames } from '../src/media/frame-encode.js';
import { encodeStockClip, stackSplit } from '../src/media/split.js';
import { joinTakes } from '../src/media/assemble.js';
import { encodeScene, renderSettings } from '../src/media/render.js';
import { frameReader } from '../src/media/footage-render-frames.js';
import { defaultSettings } from '../src/core/settings.js';

const skip = !ffmpegVersion() && 'FFmpeg not installed';
const folder = () => {
  ensureDataDirs();
  return fs.mkdtempSync(path.join(paths.data, 'encoder-'));
};
const value = (args, name) => args[args.indexOf(name) + 1];
const works = async () => true;

test('the arguments: the chip always with a bitrate, both with room up to 16 Mbit/s', () => {
  const chip = lastPassArgs('chip', { preset: 'medium', crf: 18 });
  assert.equal(value(chip, '-c:v'), 'h264_qsv');
  assert.equal(value(chip, '-b:v'), '10M', 'without it the chip takes another way of rating');
  assert.equal(value(chip, '-global_quality'), '18');
  const plain = lastPassArgs('x264', { preset: 'medium', crf: 18 });
  assert.deepEqual([value(plain, '-c:v'), value(plain, '-preset'), value(plain, '-crf')], ['libx264', 'medium', '18']);
  for (const args of [chip, plain]) assert.deepEqual([value(args, '-maxrate'), value(args, '-bufsize')], ['16M', '32M']);
  assert.equal(value(joinArgs('chip', { preset: 'veryfast', crf: 17 }), '-global_quality'), '14');
  assert.deepEqual(joinArgs('x264', { preset: 'veryfast', crf: 17 }).slice(0, 6), ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17']);
});

test('the chip is off until it is switched on', async () => {
  assert.equal(defaultSettings().hardware.encoder, 'x264');
  const used = [];
  await withEncoder('x264', async (encoder) => used.push(encoder), { works: () => assert.fail('the chip is not even asked about') });
  await withEncoder(undefined, async (encoder) => used.push(encoder), { works });
  assert.deepEqual(used, ['x264', 'x264']);
});

test('the chip in the settings makes another render; without it a render keeps the fingerprint it had', () => {
  const settings = defaultSettings();
  assert.equal('encoder' in renderSettings(settings, null), false);
  assert.equal(renderSettings({ ...settings, hardware: { ...settings.hardware, encoder: 'auto' } }, null).encoder, 'auto');
});

test('a chip that does not work, or fails later, gives the same pass with x264 and one line in the log', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'made.mp4');
  const lines = [];
  const used = [];
  const pass = async (encoder) => {
    used.push(encoder);
    // the chip breaks off with a file half written
    if (encoder === 'chip') {
      fs.writeFileSync(out, 'half a file');
      throw new Error('the chip gave up');
    }
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30', '-frames:v', '15', ...lastPassArgs(encoder, { preset: 'ultrafast', crf: 23 }), out]);
  };
  await withEncoder('auto', pass, { works, log: (line) => lines.push(line) });
  assert.deepEqual(used, ['chip', 'x264']);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /x264/);
  const stream = (await probe(out)).streams[0];
  assert.deepEqual([stream.codec_name, Number(stream.nb_frames)], ['h264', 15]);

  used.length = 0;
  lines.length = 0;
  await withEncoder('auto', pass, { works: async () => false, log: (line) => lines.push(line) });
  assert.deepEqual(used, ['x264']);
  assert.equal(lines.length, 1);
});

test('the tag says BT.709 three times also when the pictures came in tagged otherwise', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'tagged.mp4');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30', '-frames:v', '5',
    '-vf', `format=yuv420p,setparams=colorspace=smpte170m:color_primaries=bt470bg:color_trc=smpte170m,${BT709}`,
    ...lastPassArgs('x264', { preset: 'ultrafast', crf: 23 }), out]);
  const stream = (await probe(out)).streams[0];
  assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer, stream.color_range], ['bt709', 'bt709', 'bt709', 'tv']);
});

const RED = [200, 60, 40];
/** The colour a player shows at (x, y) of a video tagged BT.709. */
async function shown(file, { width, height }, x, y) {
  const reader = frameReader(file, { first: 1, count: 1, width, height });
  try {
    const picture = await reader.next();
    return [...picture.subarray(4 * (y * width + x), 4 * (y * width + x) + 3)];
  } finally {
    await reader.stop();
  }
}
const near = (got, what) => assert.ok(got.every((v, i) => Math.abs(v - RED[i]) <= 3), `${what}: ${got.join(',')} for ${RED.join(',')}`);

test('a red made from RGB comes through the split screen as the same red, from either half', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [width, height] = [1080, 240];
  const picture = Buffer.alloc(width * height * 4);
  for (let i = 0; i < picture.length; i += 4) picture.set([...RED, 255], i);
  const drawn = path.join(dir, 'drawn.mp4');
  await encodeFrames({ out: drawn, w: width, h: height, count: 6, frameAt: () => picture });
  near(await shown(drawn, { width, height }, 500, 100), 'a drawn clip');

  const clip = await encodeStockClip({ dir, index: 0, asset: { path: drawn }, duration: 0.2, frame: { clipH: height, top: 0 } });
  near(await shown(clip, { width, height }, 500, 100), 'a clip half');

  await stackSplit({ dir, presenterFile: drawn, clipFiles: [clip], settings: {}, frame: { order: 'faceTop', presH: height }, total: 0.2, out: 'video.mp4' });
  const both = path.join(dir, 'video.mp4');
  near(await shown(both, { width, height: 2 * height }, 500, 100), 'the upper half');
  near(await shown(both, { width, height: 2 * height }, 500, height + 100), 'the lower half');
  const stream = (await probe(both)).streams[0];
  assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer], ['bt709', 'bt709', 'bt709']);
});

/** A still red video, its numbers made with `matrix` and saying `says` (nothing when null). */
async function redVideo(file, matrix, says = null, size = '1080x1920') {
  const tags = says ?? 'unknown';
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=0xC83C28:s=${size}:r=30:d=0.4,format=rgb24`,
    '-vf', `scale=out_range=tv:out_color_matrix=${matrix},format=yuv420p,setparams=colorspace=${tags}:color_primaries=${tags}:color_trc=${tags}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', file]);
  return file;
}
const PHONE = { width: 1080, height: 1920 };

test('a clip that does not say its colours is taken as BT.709: its red is not moved', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const untagged = await redVideo(path.join(dir, 'untagged.mp4'), 'bt709', null, '1080x240');
  const clip = await encodeStockClip({ dir, index: 0, asset: { path: untagged }, duration: 0.2, frame: { clipH: 240, top: 0 } });
  near(await shown(clip, { width: 1080, height: 240 }, 500, 100), 'an untagged clip');
});

test('a take tagged BT.601 is converted by the join, not only renamed', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const take = await redVideo(path.join(dir, 'take.mp4'), 'bt601', 'smpte170m');
  const out = path.join(dir, 'joined.mp4');
  await joinTakes({ segments: [{ file: take, in: 0, out: 0.3 }], out, preset: 'ultrafast' });
  near(await shown(out, PHONE, 500, 900), 'the joined take');
  const stream = (await probe(out)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer], ['bt709', 'bt709', 'bt709']);
});

test('a still and a screen recording of one scene come out in their own colours', { skip }, async (t) => {
  const dir = folder();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const png = path.join(dir, 'still.png');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xC83C28:s=1080x1920,format=rgb24', '-frames:v', '1', png]);
  const settings = (motion) => ({ ...defaultSettings(), production: { ...defaultSettings().production, motion } });
  for (const motion of ['none', 'dynamic']) {
    const still = await encodeScene({ dir, index: 0, steps: [{ file: png, start: 0 }], duration: 0.2, settings: settings(motion), prefix: motion });
    near(await shown(still, PHONE, 500, 100), `a still, motion ${motion}`);
  }
  const recording = await redVideo(path.join(dir, 'screen.mp4'), 'bt709', null, '640x360');
  const made = await encodeScene({
    dir, index: 1, steps: [{ file: png }], duration: 0.2, settings: settings('none'),
    asset: { kind: 'screen_recording', path: recording }, videoRect: { x: 40, y: 600, w: 1000, h: 564 }, prefix: 'screen',
  });
  near(await shown(made, PHONE, 500, 100), 'the still behind');
  near(await shown(made, PHONE, 540, 880), 'the recording');
});
