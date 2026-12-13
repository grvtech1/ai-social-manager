// A synthetic take whose luma carries its frame number (16 + 4 * N), so a joined picture says which source frame each of
// its frames came from. Not a test file: the tests import it.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from '../src/media/ffmpeg.js';

export const SOURCE_FRAMES = 48;
const STEP = 4; // luma per frame: a lossy encode moves a level by a step or two
const PLAIN = 4; // pixels per side of the corner read back

/** An indexed take (lossless, 30 fps, 360x640) in `dir`; with `audio` it has a tone. */
export async function indexedTake(dir, { audio = false } = {}) {
  const file = path.join(dir, `indexed${audio ? '-audio' : ''}.mov`);
  const seconds = SOURCE_FRAMES / 30 + 0.1;
  const sound = audio ? ['-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:duration=${seconds}`, '-c:a', 'pcm_s16le'] : [];
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=360x640:r=30:d=${seconds}`, ...sound, '-vf', "geq=lum='16+4*N':cb=128:cr=128,format=yuv420p",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '12', '-frames:v', String(SOURCE_FRAMES), file]);
  return file;
}

/** The source frame number of each frame of `video` (read from its luma). */
export async function frameNumbers(video, dir) {
  const raw = path.join(dir, 'frames.raw');
  await ffmpeg(['-i', video, '-vf', `crop=${PLAIN}:${PLAIN}:0:0,format=yuv420p`, '-f', 'rawvideo', raw]);
  const buf = fs.readFileSync(raw);
  const per = PLAIN * PLAIN * 3 / 2; // yuv420p: the luma plane comes first
  return Array.from({ length: buf.length / per }, (_, i) => Math.round((buf[i * per] - 16) / STEP));
}
