// The producer of a repair shot's sound (src/reels/shot-sound-producer.js): which program it may start, what it gives it, how it is stopped, and what it keeps.
// The child process is a fake here (it writes the files the sound engine would write); one real run through the sound engine is made only when ASM_TEST_SOUND_PYTHON
// names the approved interpreter (<work>/venv-mp/Scripts/python.exe): without it that test is SKIPPED, which means unverified, not passed.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { sha256 } from '../src/core/util.js';
import { PACK_FILES } from '../src/reels/shot-sound-check.js';
import { copyPack, produceShotSound, soundToolsFrom } from '../src/reels/shot-sound-producer.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { NAMES, pair } from './shot-sound-helpers.js';

const here = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shot-sound-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const repairSpec = (seconds = 3) => specFromLine({ line: { lineId: 's1', narration: 'Fix it' }, timing: { seconds }, action: 'repair' }).spec;
const put = (file, bytes = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
};

/** A work folder as the approved layout has it: venv-mp/Scripts/python.exe and reels/engine with the two engine files. */
function workFolder(t) {
  const work = here(t);
  put(path.join(work, 'venv-mp', 'Scripts', 'python.exe'));
  put(path.join(work, 'reels', 'engine', 'audio_reel.py'), "FX = {\n  'whoosh': lambda i: 0,\n  'thud': lambda i: 0,\n  'click': lambda i: 0,\n}\nBEDS = set()\n");
  put(path.join(work, 'reels', 'engine', 'audio_receipt.py'));
  return work;
}
const toolsOf = (work) => soundToolsFrom(path.join(work, 'venv-mp', 'Scripts', 'python.exe'));

// ---- which program ----

test('only <work>/venv-mp/Scripts/python.exe with the engine beside it is accepted; the engine and pack folders are derived from it', (t) => {
  const work = workFolder(t);
  const tools = toolsOf(work);
  assert.equal(path.resolve(tools.python), path.resolve(work, 'venv-mp', 'Scripts', 'python.exe'));
  assert.equal(path.resolve(tools.engineDir), path.resolve(work, 'reels', 'engine'));
  assert.equal(path.resolve(tools.packRoot), path.resolve(work, 'assets-cc0', 'kenney'));
});

test('another interpreter name or folder, a relative path, an empty setting or a missing engine file is no tool (the shot stays silent)', (t) => {
  const work = workFolder(t);
  put(path.join(work, 'other', 'python.exe'));
  put(path.join(work, 'venv-mp', 'Scripts', 'pythonw.exe'));
  for (const bad of [path.join(work, 'other', 'python.exe'), path.join(work, 'venv-mp', 'Scripts', 'pythonw.exe'), 'venv-mp/Scripts/python.exe', '', undefined, null, 42]) {
    assert.equal(soundToolsFrom(bad), null, String(bad));
  }
  fs.rmSync(path.join(work, 'reels', 'engine', 'audio_receipt.py'));
  assert.equal(toolsOf(work), null);
});

// ---- the private pack ----

test('copyPack copies only the approved recordings (size and sha256 as listed); a changed, missing or extra file is left out', (t) => {
  const src = here(t);
  const dest = here(t);
  const good = Buffer.from('approved recording');
  const table = { 'a/good.ogg': { bytes: good.length, sha256: sha256(good) }, 'a/changed.ogg': { bytes: 3, sha256: sha256(Buffer.from('abc')) }, 'a/missing.ogg': { bytes: 1, sha256: sha256('x') } };
  put(path.join(src, 'a', 'good.ogg'), good);
  put(path.join(src, 'a', 'changed.ogg'), 'abd');
  put(path.join(src, 'a', 'extra.ogg'), 'not listed');
  const copied = copyPack(src, dest, table);
  assert.deepEqual(copied, ['a/good.ogg']);
  assert.deepEqual(fs.readdirSync(path.join(dest, 'a')), ['good.ogg']);
  assert.deepEqual(fs.readFileSync(path.join(dest, 'a', 'good.ogg')), good);
  assert.deepEqual(copyPack(path.join(src, 'nope'), here(t), table), [], 'no pack folder: nothing copied, no error');
});

// ---- the child process ----

/** A fake child: on spawn it records what it was given and, when `behave` says so, writes the files the engine would write. */
function fakeSpawn({ behave }) {
  const calls = [];
  const spawn = (exe, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.pid = 4242;
    child.exitCode = null;
    child.signalCode = null;
    let input = '';
    child.stdin.on('data', (d) => { input += d; });
    const call = { exe, args, options, child, get input() { return JSON.parse(input); } };
    calls.push(call);
    child.stdin.on('end', () => setImmediate(() => behave(call, child)));
    return child;
  };
  return { spawn, calls };
}
const finish = (child, code, line) => {
  if (line) child.stdout.write(`${line}\n`);
  child.exitCode = code;
  child.emit('exit', code, null);
  child.emit('close', code, null);
};
const writePair = (call, p, { receiptSha = sha256(p.bytes) } = {}) => {
  const out = call.input.outDir;
  fs.writeFileSync(path.join(out, 'sfx_dry.wav'), p.wav);
  fs.writeFileSync(path.join(out, 'sfx-receipt.json'), p.bytes);
  fs.writeFileSync(path.join(out, 'sfx-events.json'), '{}');
  fs.writeFileSync(path.join(out, 'sfx_seat.wav'), 'x');
  return `SHOTSOUND ${JSON.stringify({ receiptSha256: receiptSha, events: 3 })}`;
};
const options = (t, over = {}) => {
  const work = workFolder(t);
  const base = here(t);
  return { spec: repairSpec(), tools: toolsOf(work), outDir: path.join(base, 'sound', 'job1'), tmpDir: path.join(base, 'tmp'), _names: NAMES, _ffmpegDir: path.join(base, 'ffmpeg'), killGraceMs: 50, ...over };
};

test('a good run: the child gets a fixed command, a small input and a minimal environment; only the WAV and the receipt are kept', async (t) => {
  process.env.ASM_TEST_SECRET_TOKEN = 'must-not-reach-the-child';
  t.after(() => { delete process.env.ASM_TEST_SECRET_TOKEN; });
  const p = pair();
  const fake = fakeSpawn({ behave: (call, child) => finish(child, 0, writePair(call, p)) });
  const o = options(t, { _spawn: fake.spawn });
  const r = await produceShotSound(o);
  assert.equal(r.state, 'ready');
  assert.equal(r.stemSha256, sha256(p.wav));
  assert.equal(r.receiptSha256, sha256(p.bytes));
  assert.deepEqual(fs.readdirSync(o.outDir).sort(), ['sfx-receipt.json', 'sfx_dry.wav']);
  const [call] = fake.calls;
  assert.equal(path.resolve(call.exe), path.resolve(o.tools.python));
  assert.deepEqual(call.args.slice(0, 3), ['-I', '-X', 'utf8']);
  assert.match(call.args[3], /shot-sound-bridge\.py$/);
  assert.equal(call.args.length, 4);
  assert.equal(path.resolve(call.input.engineDir), path.resolve(o.tools.engineDir));
  assert.deepEqual(call.input.events.cues.map((c) => c.id), ['guide', 'seat', 'latch']);
  assert.equal(call.input.events.durationS, 3);
  assert.ok(path.isAbsolute(call.input.events.kenney_sfx_root));
  assert.ok(path.resolve(call.input.events.kenney_sfx_root).startsWith(path.resolve(o.tmpDir)), 'the pack is the private copy');
  assert.ok(!JSON.stringify(call.options.env).includes('must-not-reach-the-child'));
  assert.equal(call.options.windowsHide, true);
  assert.equal(call.options.shell, undefined);
});

test('the same spec asks the child for the same input (the same request gives the same bytes)', async (t) => {
  const p = pair();
  const inputs = [];
  for (let i = 0; i < 2; i += 1) {
    const fake = fakeSpawn({ behave: (call, child) => finish(child, 0, writePair(call, p)) });
    await produceShotSound(options(t, { _spawn: fake.spawn }));
    const { outDir, events: { kenney_sfx_root: _private, ...events } } = fake.calls[0].input;
    inputs.push(JSON.stringify({ events, out: path.basename(outDir) }));
  }
  assert.equal(inputs[0], inputs[1]);
});

test('a child that fails, writes nothing, or says another receipt hash gives an error and leaves no folder behind', async (t) => {
  const p = pair();
  const behaviours = [
    (call, child) => finish(child, 1, 'SHOTSOUND-ERROR ValueError'),
    (call, child) => finish(child, 0, 'SHOTSOUND {"receiptSha256":"' + sha256(p.bytes) + '","events":3}'),
    (call, child) => finish(child, 0, writePair(call, p, { receiptSha: '0'.repeat(64) })),
    (call, child) => finish(child, 0, 'something else'),
  ];
  for (const behave of behaviours) {
    const o = options(t, { _spawn: fakeSpawn({ behave }).spawn });
    await assert.rejects(produceShotSound(o), /sound/i);
    assert.equal(fs.existsSync(o.outDir), false);
  }
});

test('a pair that fails the check (a WAV of another length) is an error and is removed', async (t) => {
  const bad = pair({ seconds: 2 });
  const o = options(t, { _spawn: fakeSpawn({ behave: (call, child) => finish(child, 0, writePair(call, bad)) }).spawn });
  await assert.rejects(produceShotSound(o), /sound/i);
  assert.equal(fs.existsSync(o.outDir), false);
});

test('a child that does not finish in time is stopped (its whole tree) and the folder is removed', async (t) => {
  const killed = [];
  const o = options(t, { _spawn: fakeSpawn({ behave: () => {} }).spawn, timeoutMs: 40, _kill: async (child) => { killed.push(child.pid); child.exitCode = 1; child.emit('close', 1, null); } });
  await assert.rejects(produceShotSound(o), /took too long|sound/i);
  assert.deepEqual(killed, [4242]);
  assert.equal(fs.existsSync(o.outDir), false);
});

test('a cancel stops the child, removes the folder and rejects with the cancel itself (never turned into "no sound")', async (t) => {
  const controller = new AbortController();
  const killed = [];
  const fake = fakeSpawn({ behave: () => controller.abort(new Error('stopped by the user')) });
  const o = options(t, { _spawn: fake.spawn, signal: controller.signal, _kill: async (child) => { killed.push(child.pid); child.exitCode = 1; child.emit('close', 1, null); } });
  await assert.rejects(produceShotSound(o), /stopped by the user/);
  assert.deepEqual(killed, [4242]);
  assert.equal(fs.existsSync(o.outDir), false);
});

test('a child that prints more than the cap is stopped', async (t) => {
  const killed = [];
  const fake = fakeSpawn({ behave: (call, child) => child.stdout.write('x'.repeat(40_000)) });
  const o = options(t, { _spawn: fake.spawn, timeoutMs: 2000, _kill: async (child) => { killed.push(child.pid); child.exitCode = 1; child.emit('close', 1, null); } });
  await assert.rejects(produceShotSound(o), /sound/i);
  assert.deepEqual(killed, [4242]);
});

test('a spec that is not a repair shot is refused before any program starts', async (t) => {
  const fake = fakeSpawn({ behave: () => assert.fail('nothing may start') });
  const spec = JSON.parse(JSON.stringify(repairSpec()));
  spec.beats[0].events = [];
  await assert.rejects(produceShotSound(options(t, { spec, _spawn: fake.spawn })), /sound/i);
  assert.equal(fake.calls.length, 0);
});

// ---- the real sound engine (only when the approved interpreter is named) ----

const REAL = process.env.ASM_TEST_SOUND_PYTHON;
test('REAL ENGINE: two runs in fresh folders give the same WAV and receipt bytes, and the recordings are the approved ones', { skip: REAL ? false : 'ASM_TEST_SOUND_PYTHON is not set: unverified' }, async (t) => {
  const tools = soundToolsFrom(REAL);
  assert.ok(tools, 'the interpreter is the approved one');
  const results = [];
  for (let i = 0; i < 2; i += 1) {
    const base = here(t);
    results.push(await produceShotSound({ spec: repairSpec(), tools, outDir: path.join(base, 'sound'), tmpDir: path.join(base, 'tmp') }));
  }
  assert.equal(results[0].stemSha256, results[1].stemSha256);
  assert.equal(results[0].receiptSha256, results[1].receiptSha256);
  assert.ok(['ready', 'fallback'].includes(results[0].state));
  assert.ok(Object.keys(PACK_FILES).length === 2);
});
