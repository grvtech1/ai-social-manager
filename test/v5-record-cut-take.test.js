// A take that was never stopped (the browser died) is only the first pieces of a recording. Is it still a good file? The streams here are
// written the way MediaRecorder writes them: to a pipe, so there is no length and no index in the header, with WebM clusters of unknown size
// (Safari writes fragmented MP4). Each one is cut in the middle of its fifth second, uploaded to a throw-away server the way "Use this take"
// does it, and then read by the steps the app uses on a take: its look and sound, the 16 kHz sound for the words, and the join into a video.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locateFfmpeg, probe } from '../src/media/ffmpeg.js';
import { measureTakeLook } from '../src/media/take-measure.js';
import { joinTakes } from '../src/media/assemble.js';
import { soundArgs } from '../src/cloud/asr-kaggle.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 21800 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const found = (() => { try { return locateFfmpeg(); } catch { return null; } })();
const skip = !found && 'ffmpeg not found';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cut-'));
let child;
let cookie;
let token;

const run = (bin, args) => {
  const r = spawnSync(bin, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, String(r.stderr).slice(-600));
  return r.stdout;
};
const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15'];
const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
const live = (args) => run(found.ffmpeg, ['-v', 'error', ...args, 'pipe:1']);
const webm = (inputs, codecs) => live([...inputs, '-t', '6', ...codecs, '-cluster_time_limit', '1000', '-f', 'webm']);

const CLUSTER = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
/** Where each cluster starts and its time in ms; its size is set to "unknown", as a browser writes it (it cannot go back to fill it in). */
function clusters(bytes) {
  const at = [];
  for (let i = bytes.indexOf(CLUSTER); i >= 0; i = bytes.indexOf(CLUSTER, i + 4)) {
    const length = Math.clz32(bytes[i + 4]) - 23;
    bytes[i + 4] = (1 << (9 - length)) - 1;
    bytes.fill(0xff, i + 5, i + 4 + length);
    const time = i + 4 + length; // the cluster's first child is its time (E7, a size byte, the number)
    at.push({ i, ms: [...bytes.subarray(time + 2, time + 2 + (bytes[time + 1] & 0x7f))].reduce((t, v) => t * 256 + v, 0) });
  }
  return at;
}
/** FFmpeg writes a length it knows in advance even to a pipe; a browser cannot know it: the field becomes empty space of the same size. */
function noLength(bytes) {
  const i = bytes.indexOf(Buffer.from([0x44, 0x89, 0x88]));
  assert.ok(i > 0 && i < bytes.indexOf(CLUSTER), 'the length field is in the header');
  bytes.fill(0, i, i + 11);
  bytes.set([0xec, 0x89], i);
  return bytes;
}
/** Everything up to the middle of the first cluster that starts after 3.5 s: the bytes, and the seconds the cut lies between. */
function cutWebm(bytes) {
  const at = clusters(noLength(bytes));
  const k = at.findIndex((c) => c.ms >= 3500);
  assert.ok(k > 0 && at[k + 1], `a cluster after 3.5 s (${at.map((c) => c.ms).join()})`);
  return { bytes: bytes.subarray(0, Math.floor((at[k].i + at[k + 1].i) / 2) + 7), from: at[k].ms / 1000, to: at[k + 1].ms / 1000 };
}

async function upload(kind, name, type, bytes) {
  const q = new URLSearchParams({ kind, usage_rights: 'owned', voice_consent: '1', filename: name });
  const res = await fetch(`${base}/api/assets?${q}`, { method: 'POST', headers: { 'Content-Type': type, 'X-CSRF-Token': token, Cookie: cookie }, body: bytes });
  const body = await res.text();
  assert.equal(res.status, 201, body);
  return JSON.parse(body).data.path;
}

/** Seconds of sound the words would be found in. */
async function heardSeconds(file) {
  const wav = path.join(work, `${path.basename(file)}.wav`);
  run(found.ffmpeg, soundArgs(file, wav));
  return Number((await probe(wav)).format.duration);
}
const frames = (file) => Number(String(run(found.ffprobe, ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file])).trim().replace(/,.*$/, ''));

test.before(async () => {
  if (skip) return;
  const data = fs.mkdtempSync(path.join(work, 'data-'));
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: data }, stdio: 'ignore' });
  const end = Date.now() + 30_000;
  for (;;) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    assert.ok(Date.now() < end && child.exitCode === null, 'the scratch server did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
  cookie = `asm_session=${fs.readFileSync(path.join(data, 'session.key'), 'utf8').trim()}`;
  token = (await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text()).match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((r) => child.once('exit', r));
  }
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
});

test('a cut camera take uploads, keeps its sound and picture up to the cut, and joins into a video', { skip }, async () => {
  const whole = webm([...picture, ...sound], ['-c:v', 'libvpx', '-b:v', '300k', '-g', '15', '-c:a', 'libopus']);
  const cut = cutWebm(whole);
  const file = await upload('take_video', 'line-1-take-1.webm', 'video/webm', cut.bytes);
  assert.equal((await probe(file)).format.duration, undefined, 'no length in the header: neither has a take that was stopped properly');
  const look = await measureTakeLook(file);
  assert.ok(look.look, 'a frame was read');
  assert.ok(Number.isFinite(look.lufs), 'its sound was measured');
  const heard = await heardSeconds(file);
  assert.ok(heard >= cut.from - 0.2 && heard <= cut.to + 0.2, `sound up to the cut (${cut.from} to ${cut.to} s): ${heard} s`);
  const seen = frames(file) / 15;
  assert.ok(seen >= cut.from - 0.2 && seen <= cut.to + 0.2, `picture up to the cut (${cut.from} to ${cut.to} s): ${seen} s`);
  const out = path.join(work, 'joined.mp4');
  await joinTakes({ segments: [{ file, in: 0.5, out: 3.5 }], out });
  const joined = await probe(out);
  assert.ok(Math.abs(Number(joined.format.duration) - 3) < 0.2, `joined ${joined.format.duration} s`);
  assert.deepEqual(joined.streams.map((s) => s.codec_type).sort(), ['audio', 'video']);
});

test('a cut voice take uploads and keeps its sound up to the cut', { skip }, async () => {
  const cut = cutWebm(webm(sound, ['-c:a', 'libopus']));
  const file = await upload('audio_narration', 'script-take-1.webm', 'audio/webm', cut.bytes);
  const heard = await heardSeconds(file);
  assert.ok(heard >= cut.from - 0.2 && heard <= cut.to + 0.2, `sound up to the cut (${cut.from} to ${cut.to} s): ${heard} s`);
});

test('a cut MP4 take, as Safari writes one, uploads and keeps what was whole', { skip }, async () => {
  const whole = live([...picture, ...sound, '-t', '6', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4']);
  const file = await upload('take_video', 'line-2-take-1.mp4', 'video/mp4', whole.subarray(0, Math.floor(whole.length * 0.75)));
  const heard = await heardSeconds(file);
  assert.ok(heard >= 3 && heard <= 5.6, `sound up to the cut: ${heard} s`);
  assert.ok(frames(file) / 15 >= 3, 'picture up to the cut');
});
