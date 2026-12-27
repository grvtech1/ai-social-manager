// Made-up red pictures and the colour a player shows of them, for the tests of the colours of made videos.
import './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { frameReader } from '../src/media/footage-render-frames.js';

export const skip = !ffmpegVersion() && 'FFmpeg not installed';
export const RED = [200, 60, 40];
export const PHONE = { width: 1080, height: 1920 };

/** An empty folder that is removed when the test `t` ends. */
export function folder(t) {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'colour-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A still red video, its numbers made with `matrix` and saying `says` (nothing when null). */
export async function redVideo(file, matrix, says = null, size = '1080x1920') {
  const tags = says ?? 'unknown';
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xC83C28:s=${size}:r=30:d=0.4,format=rgb24`,
    '-vf', `scale=out_range=tv:out_color_matrix=${matrix},format=yuv420p,setparams=colorspace=${tags}:color_primaries=${tags}:color_trc=${tags}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', file]);
  return file;
}

/** A red PNG. */
export async function redStill(file, size = '1080x1920') {
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=0xC83C28:s=${size},format=rgb24`, '-frames:v', '1', file]);
  return file;
}

/** The colour a player shows at (x, y) of frame `first` of a video tagged BT.709. */
export async function shown(file, { width, height }, x, y, first = 1) {
  const reader = frameReader(file, { first, count: 1, width, height });
  try {
    const picture = await reader.next();
    return [...picture.subarray(4 * (y * width + x), 4 * (y * width + x) + 3)];
  } finally {
    await reader.stop();
  }
}

export const near = (got, what, wanted = RED, by = 3) => assert.ok(got.every((v, i) => Math.abs(v - wanted[i]) <= by), `${what}: ${got.join(',')} for ${wanted.join(',')}`);

/** The three colour tags of the file's picture are BT.709. */
export async function assertBt709(file) {
  const stream = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer], ['bt709', 'bt709', 'bt709']);
}
