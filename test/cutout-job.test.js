// The cut-out job on a drawn video, in its own process, with stand-ins for the models: the right frames, kept for the next
// render, and nothing left behind when it is refused, stopped or breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { cutOutFrames } from '../src/media/cutout/cutout.js';
import { NOT_CLEAN, UNKNOWN_WALL } from '../src/media/cutout/check.js';
import { startClock, TOO_SLOW } from '../src/media/cutout/process.js';
import { LOW_MEMORY } from '../src/media/footage-render.js';
import { partWriter } from '../src/media/footage-render-frames.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { sha256 } from '../src/core/util.js';
import { draw, SIZE } from './cutout-helpers.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-job-'));
const root = path.join(dir, 'kept');
const nets = fileURLToPath(new URL('./cutout-drawn-nets.mjs', import.meta.url));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

async function video(name, pictures) {
  const file = path.join(dir, name);
  const writer = partWriter(file, SIZE);
  for (const { picture } of pictures) await writer.write(picture);
  await writer.end();
  return file;
}

// Frames 0 to 5 as filmed, 6 and 7 with the punch-in. He moves a little, the light too.
const ZOOM = { startFrame: 6, frames: 2 };
const drawn = Array.from({ length: 8 }, (_, n) => draw({ side: n / 3, zoom: n >= ZOOM.startFrame ? 1.12 : 1, light: [1 + n / 200, 1, 1 - n / 300], seed: n + 1 }));
const source = await video('him.mp4', drawn);
const wall = { file: await video('wall.mp4', [draw({ him: false, noise: 0 }), draw({ him: false, noise: 0, zoom: 1.12 })]), known: null, wallKnown: 100, zoomedAt: 1, zooms: [ZOOM] };
const PATIENT = { startMs: 20 * 60_000, pictureMs: 20 * 60_000 }; // the process gives way to every other one: on a full laptop it hardly runs
const cut = (first, count, more = {}) => cutOutFrames({
  source, frames: { first, count }, wall, root, nets, size: SIZE, models: async () => ({ finding: 'not used', matting: 'not used' }), freeMb: async () => 16_000, ...PATIENT, ...more,
});
const as = async (mode, run) => {
  process.env.CUTOUT_TEST = mode;
  try { return await run(); } finally { delete process.env.CUTOUT_TEST; }
};
const folders = () => (fs.existsSync(root) ? fs.readdirSync(root) : []);
const off = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;

test('cut-out job: exactly the frames of the part, over a punch-in too, and the empty wall of its first frame', async () => {
  const made = await cut(4, 4);
  assert.equal(made.failed, undefined, made.failed);
  assert.deepEqual([made.width, made.height, made.rows.length, made.again], [SIZE.width, SIZE.height, 4, false]);
  for (let n = 4; n < 8; n += 1) assert.ok(off(made.at(n), drawn[n].truth) < 2.5, `frame ${n}: ${off(made.at(n), drawn[n].truth)}`);
  assert.equal(made.at(3), null);
  assert.equal(made.at(8), null);
  const empty = draw({ him: false, noise: 0, light: [1 + 4 / 200, 1, 1 - 4 / 300] }).picture;
  assert.ok(off(made.wall, empty) < 2, `the wall: ${off(made.wall, empty)}`);
});

test('cut-out job: a second render takes it from the computer, other frames are cut out anew', async () => {
  const again = await as('broken', () => cut(4, 4));
  assert.equal(again.again, true);
  assert.ok(off(again.at(5), drawn[5].truth) < 2.5);
  await assert.rejects(as('broken', () => cut(3, 4)), /the model file is broken/);
});

test('cut-out job: found again when his picture was encoded anew, or changed at another place', async () => {
  const again = path.join(dir, 'again.mp4'); // the same pictures in another file
  execFileSync(locateFfmpeg().ffmpeg, ['-v', 'error', '-i', source, '-c:v', 'libx264', '-qp', '0', '-threads', '1', '-metadata', 'comment=another encode', again], { windowsHide: true });
  assert.notEqual(sha256(fs.readFileSync(again)), sha256(fs.readFileSync(source)));
  assert.equal((await as('broken', () => cut(4, 4, { source: again }))).again, true);
  await cut(0, 2); // looks at frames 0 to 2
  const other = await video('other.mp4', drawn.map((d, n) => (n === 5 ? drawn[7] : d)));
  assert.equal((await as('broken', () => cut(0, 2, { source: other }))).again, true);
  await assert.rejects(as('broken', () => cut(4, 4, { source: other })), /the model file is broken/);
});

test('cut-out job: the clock rings after a silence, not while pictures come, and in time for the video in any case', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let rung = 0;
  const clock = (more) => { rung = 0; return startClock({ timeoutMs: 5 * 60_000, stepMs: 3 * 60_000, totalMs: Infinity, ...more }, () => { rung += 1; }); };
  const seconds = (n) => t.mock.timers.tick(n * 1000);
  clock();
  seconds(299);
  assert.equal(rung, 0);
  seconds(1);
  assert.equal(rung, 1, 'nothing was heard');
  const slow = clock();
  for (let k = 0; k < 100; k += 1) { seconds(179); slow.step(); }
  assert.equal(rung, 0, 'slow is not hanging');
  seconds(180);
  assert.equal(rung, 1, 'and then it hangs');
  const all = clock({ totalMs: 60 * 60_000 });
  for (let k = 0; k < 20; k += 1) { seconds(179); all.step(); }
  assert.equal(rung, 0);
  seconds(20);
  assert.equal(rung, 1, 'the hour is over, also between two pictures');
  clock().stop();
  seconds(600);
  assert.equal(rung, 0, 'it was ready');
});

test('cut-out job: one that hangs, or that would keep the video waiting, is ended with a sentence and leaves nothing', async () => {
  const before = folders().length;
  // the stand-in hangs for a minute and would then go on: ended in time is the only way to this answer
  assert.deepEqual(await as('hangs at the second', () => cut(1, 3, { pictureMs: 1500 })), { failed: TOO_SLOW });
  assert.deepEqual(await as('a second each', () => cut(1, 3, { totalMs: 2000 })), { failed: TOO_SLOW });
  assert.deepEqual(await as('broken', () => cut(1, 3, { totalMs: 0 })), { failed: TOO_SLOW }, 'no time is left: not even started');
  assert.equal(folders().length, before);
  assert.equal((await as('broken', () => cut(4, 4, { totalMs: 0 }))).again, true, 'one that is kept needs no time');
});

test('cut-out job: one that lies beside him is refused with a sentence, also the second time', async () => {
  const refused = await as('beside him', () => cut(0, 3));
  assert.equal(refused.failed, NOT_CLEAN);
  assert.equal(refused.at, undefined);
  assert.deepEqual([(await cut(0, 3)).failed, (await cut(0, 3)).again], [NOT_CLEAN, true]);
});

test('cut-out job: without a known wall, the model file or free memory nothing starts', async () => {
  const before = folders().length;
  const models = async () => assert.fail('nothing should be asked for');
  assert.deepEqual(await cut(1, 2, { models, wall: { ...wall, wallKnown: 89 } }), { failed: UNKNOWN_WALL });
  assert.deepEqual(await cut(1, 2, { models, wall: { ...wall, file: null } }), { failed: UNKNOWN_WALL });
  assert.deepEqual(await cut(1, 2, { models: async () => ({ failed: 'not here' }) }), { failed: 'not here' });
  const low = { failed: LOW_MEMORY, lowMemory: true };
  assert.deepEqual(await cut(1, 2, { freeMb: async () => 900, memoryWaitMs: 20, memoryPollMs: 5 }), low);
  assert.deepEqual(await as('no memory', () => cut(1, 2)), low);
  assert.equal(folders().length, before);
});

test('cut-out job: a video that is too short is an error, and leaves nothing', async () => {
  const before = folders().length;
  await assert.rejects(cut(6, 5), /shorter/);
  assert.equal(folders().length, before);
});

test('cut-out job: stopped in the middle, no process and no half file stays', async () => {
  const stop = new AbortController();
  const reason = new Error('stopped by the owner');
  const before = folders();
  const job = as('slow', () => cut(2, 3, { signal: stop.signal }));
  job.catch(() => {});
  while (!folders().some((name) => !before.includes(name) && fs.existsSync(path.join(root, name, 'him.bin')))) await sleep(50);
  await sleep(300);
  stop.abort(reason);
  await assert.rejects(job, reason);
  assert.deepEqual(folders(), before);
  const left = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.ParentProcessId -eq $env:ASKED_BY -or $_.CommandLine.Contains($env:ASKED_FOR)) } | ForEach-Object { $_.CommandLine }";
  if (process.platform === 'win32') {
    const said = execFileSync('powershell.exe', ['-NoProfile', '-Command', left], { encoding: 'utf8', env: { ...process.env, ASKED_BY: String(process.pid), ASKED_FOR: path.basename(dir) }, windowsHide: true });
    assert.deepEqual(said.split(/\r?\n/).filter((line) => /worker\.mjs|ffmpeg/i.test(line) && !line.includes('ASKED_FOR')), []);
  }
});
