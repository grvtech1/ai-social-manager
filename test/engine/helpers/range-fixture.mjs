// range-fixture.mjs - the offline 3D fixture of the range preview tests (Slice 1A, B1): test/fixtures/range.spec.json (3 s, 30 fps, two mapped
// scenes: card 0-1.5 s, num 1.5-3 s) copied into a test folder with a generated mix: one beep per scene at known reel seconds (CUES), silence
// elsewhere. Plus the measuring helpers: audio onsets (decoded), the video clock (ffprobe) and decoded frames as raw rgb24 for picture comparisons.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HERE } from '../helpers.mjs';
import { makeTmp } from './tmpdir.mjs';
import { FFMPEG, FFPROBE } from '../../../src/reels/engine/lib/paths.mjs';

export const RATE = 48000;
export const CUES = Object.freeze([{ t: 0.9, hz: 1000 }, { t: 2.2, hz: 2000 }]);      // scene card beeps at 0.9 s, scene num at 2.2 s
const BEEP_S = 0.06, AMP = 0.5;

/** a mono 16-bit wav of `dur` seconds: silence + a sine beep of BEEP_S at every cue (cue.t is relative to the file start) */
export function writeBeepWav(file, dur, cues) {
  const n = Math.round(dur * RATE), pcm = Buffer.alloc(n * 2);
  for (const c of cues) {
    const s0 = Math.round(c.t * RATE), s1 = Math.min(n, s0 + Math.round(BEEP_S * RATE));
    for (let i = Math.max(0, s0); i < s1; i++) pcm.writeInt16LE(Math.round(AMP * 32767 * Math.sin((2 * Math.PI * c.hz * (i - s0)) / RATE)), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, pcm]));
  return file;
}

/** the fixture in a fresh test folder -> { dir, spec, mix }. audio:false = a spec without any audio */
export function makeRangeFixture(t, { audio = true } = {}) {
  const dir = makeTmp(t, 'range-fx-'), src = path.join(HERE, 'fixtures');
  fs.mkdirSync(path.join(dir, 'scenes'));
  for (const f of ['scenes/card.js', 'scenes/num.js', 'mouth.json']) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  const raw = JSON.parse(fs.readFileSync(path.join(src, 'range.spec.json'), 'utf8'));
  const mix = audio ? writeBeepWav(path.join(dir, 'mix.wav'), raw.duration, CUES) : null;
  const spec = path.join(dir, 'range.spec.json');
  fs.writeFileSync(spec, JSON.stringify(audio ? { ...raw, audio: { mix: 'mix.wav' } } : raw));
  return { dir, spec, mix };
}

/** the decoded audio of `file` (first audio stream) as mono float samples at RATE, or null when the file has no audio stream */
export function decodeAudio(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:a:0?', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`decode audio failed: ${r.stderr}`);
  if (!r.stdout.length) return null;
  return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length));
}

/** the beeps in `samples`: [{ t: onset seconds, hz: frequency from zero crossings over the beep }] */
export function onsets(samples, { threshold = 0.1, gapS = 0.2 } = {}) {
  const found = [];
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) < threshold) continue;
    const len = Math.round(0.04 * RATE);
    let zc = 0; for (let j = i + 1; j < Math.min(samples.length, i + len); j++) if ((samples[j - 1] < 0) !== (samples[j] < 0)) zc++;
    found.push({ t: i / RATE, hz: Math.round(zc / 2 / 0.04) });
    i += Math.round(gapS * RATE);
  }
  return found;
}

/** the video clock: frames, fps (r_frame_rate as a number), every frame's pts_time, the video stream duration, the container duration, audio stream present */
export function videoClock(file) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,r_frame_rate,avg_frame_rate,duration,nb_frames:format=duration', '-show_entries', 'frame=pts_time',
    '-select_streams', 'v:0', '-of', 'json', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr}`);
  const j = JSON.parse(r.stdout), v = j.streams[0], [n, d] = v.r_frame_rate.split('/').map(Number), [an, ad] = v.avg_frame_rate.split('/').map(Number);
  const a = spawnSync(FFPROBE, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=duration', '-of', 'json', file], { encoding: 'utf8' });
  const audio = JSON.parse(a.stdout).streams;
  return { frames: j.frames.length, fps: n / d, avgFps: an / ad, pts: j.frames.map((f) => Number(f.pts_time)), videoDur: Number(v.duration), formatDur: Number(j.format.duration),
    audioDur: audio.length ? Number(audio[0].duration) : null };
}

/** frame `i` of a video (or the only frame of an image) as raw rgb24 */
export function frameRgb(file, i = 0) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${i})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
  if (r.status !== 0 || !r.stdout.length) throw new Error(`decode frame ${i} of ${file} failed: ${r.stderr}`);
  return r.stdout;
}

/** mean absolute difference of two equal-size rgb24 buffers, in 0-255 units */
export function mad(a, b) {
  if (a.length !== b.length) throw new Error(`frame sizes differ: ${a.length} vs ${b.length}`);
  let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** md5 of every decoded frame (ffmpeg framemd5), video stream only */
export function frameMd5s(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`framemd5 failed: ${r.stderr}`);
  return r.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());
}
