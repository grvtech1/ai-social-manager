// Made-up pictures for the effects render tests (no person): a video whose every frame differs, and ways to compare frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { locateBrowser } from '../src/media/cdp.js';

export const noBrowser = locateBrowser() ? false : 'No browser on this computer (Microsoft Edge or Google Chrome)';
export const W = 270;
export const H = 480;
const Y = W * H;
const FRAME = Y * 1.5;
export const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'footage-render-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

export function ff(args) {
  const run = spawnSync(locateFfmpeg().ffmpeg, ['-v', 'error', '-nostdin', '-y', '-threads', '4', ...args], { maxBuffer: 1 << 30 });
  assert.equal(run.status, 0, String(run.stderr));
  return run.stdout;
}

/** A video whose every frame differs: the brightness says its number, over stripes and colour ramps. Encoded as the app's own are. */
export function numbered(name, frames) {
  const file = path.join(dir, name);
  ff(['-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=30,format=yuv420p,geq=lum='40+2*mod(N,60)+X/10+20*gt(mod(X+Y,40),19)':cb='116+Y/32':cr='138-X/24'`,
    '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-bf', '2', '-g', '15', '-pix_fmt', 'yuv420p', file]);
  return file;
}
export const planes = (file) => {
  const raw = ff(['-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-']);
  return Array.from({ length: raw.length / FRAME }, (_, i) => raw.subarray(i * FRAME, (i + 1) * FRAME));
};
/** Largest difference between two pictures, over all three planes. */
export const worst = (a, b) => a.reduce((max, value, i) => Math.max(max, Math.abs(value - b[i])), 0);

let source = null;
/** Numbered frames, made once per test file (15 s unless the file's first call asks for less). */
export const video = (length = 450) => { source ??= { file: numbered('numbered.mp4', length) }; source.frames ??= planes(source.file); return source; };
export const files = (length) => ({ presenter: video(length).file, joined: video(length).file });

/** A part that moves nothing: an untouched picture, `count` real frames from `first`, then the last held. */
export const still = ({ startFrame = 5, frames = 6, first = startFrame, count = frames } = {}) => ({
  id: 'still', hook: 'under', startFrame, frames, moments: 32, sounds: [], notes: [],
  scene: { v: 1, camera: [], room: 1.3, fringe: 0, shutter: 0.5, grain: 0, seed: 0 },
  inputs: { a: { role: 'presenter', first, count, holdLast: count < frames } },
});
/** The tests' small pictures need no 3 GB: low memory has its own test. */
export const ROOMY = { freeMb: async () => 10_000 };
export const nothingLeft = (name) => assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith(name)), []);
