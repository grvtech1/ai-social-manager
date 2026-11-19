// v13.mjs - small helpers shared by the v1.3 tests: run a runner tool as a child, read its RESULT line, copy the demo fixture into a temp folder
// (to edit a spec without touching the fixture), write a test WAV, synthesize frames. Every temp folder goes through makeTmp (removed after the test).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeTmp } from './tmpdir.mjs';

export const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures'), DEMO = path.join(FIX, 'demo.spec.json');
export const tool = (name) => path.join(RUNNER, name);

export function run(script, args, env = process.env, { cwd = RUNNER } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}
export function result(r) {
  const line = r.out.split(/\r?\n/).filter((l) => l.startsWith('RESULT ')).pop();
  if (!line) throw new Error(`no RESULT line:\n${r.out}\n${r.err}`);
  return JSON.parse(line.slice(7));
}

/** a private lock / queue so a child never touches the shared ones */
export function arena(t) {
  const d = makeTmp(t, 'v13-arena-');
  const env = { ...process.env, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'), REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_SPEED_FILE: path.join(d, 'speed.json'),
    REEL_GPU_VERDICT_FILE: path.join(d, 'gpu.json'), REEL_LOCK_POLL_MS: '60', REEL_LOCK_WAIT_MIN: '0.1' };
  return { d, env, scratch: path.join(d, 'scratch') };
}

/** the demo fixture (spec, timeline, sources, mouth, scenes) copied into a temp folder; edit(raw) may change the spec. -> path of the copied spec */
export function demoCopy(t, edit = null) {
  const d = makeTmp(t, 'v13-demo-');
  for (const f of ['demo.spec.json', 'timeline.json', 'sources.md', 'mouth.json']) fs.copyFileSync(path.join(FIX, f), path.join(d, f));
  fs.cpSync(path.join(FIX, 'scenes'), path.join(d, 'scenes'), { recursive: true });
  const file = path.join(d, 'demo.spec.json');
  if (edit) { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); edit(raw); fs.writeFileSync(file, JSON.stringify(raw, null, 2)); }
  return file;
}

/** a mono 16-bit PCM WAV from float samples (-1..1) */
export function writeWav(file, samples, sr = 16000) {
  const n = samples.length, b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 2 * n, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + 2 * i);
  fs.writeFileSync(file, b);
}

/** syllable-like speech stand-in: a 180 Hz tone whose loudness pulses `rate` times a second, dipping to `floor` (voiced but a syllable boundary) between
 *  syllables; `pauses` = [[a, b]] seconds of silence */
export function speechLike(secs, { sr = 16000, rate = 4, pauses = [], floor = 0.2 } = {}) {
  const x = new Float32Array(Math.round(secs * sr));
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    if (pauses.some(([a, b]) => t >= a && t < b)) continue;
    const env = floor + (1 - floor) * Math.pow(Math.max(0, Math.sin(Math.PI * rate * t)), 2);
    x[i] = 0.5 * env * Math.sin(2 * Math.PI * 180 * t);
  }
  return x;
}
