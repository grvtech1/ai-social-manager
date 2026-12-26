// The sound step of the `master` mode of the engine.reels job (src/jobs/engine-reels.js, src/jobs/shot-sound-step.js): a repair master gets its own sound pair after its picture is
// checked; every failure of the sound keeps the picture and says so once; a title master, a preview and a full render never start it. Fake: the engine runner (it copies a tiny REAL
// 1080x1920 master) and the sound producer (src/reels/shot-sound-producer.js has its own tests). Real: the job, the spec and snapshot, the disk guard, ffprobe.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../src/core/errors.js';
import { sha256 } from '../src/core/util.js';
import { SNAPSHOT_FOLDER, engineReelsJob } from '../src/jobs/engine-reels.js';
import { masterResultOk } from '../src/web/engine-reels-support.js';
import { queueShotJob, real, tinyFile, world3d } from './looks-master-helpers.js';
import { pair } from './shot-sound-helpers.js';

const GOOD = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '' };
const answer = (extra = {}) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });
const settingsWith = () => ({ engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5 } });
const TOOLS = Object.freeze({ python: 'fake-python', engineDir: 'fake-engine', packRoot: 'fake-pack' });

async function runner(t, { action, mode = 'master', record = true, sound } = {}) {
  const w = world3d(t);
  const entry = queueShotJob(w, { mode, seconds: 1, action, record });
  const good = await tinyFile('master');
  const logs = [];
  const sounds = [];
  const made = pair({ seconds: 1 });
  const run = async (o) => {
    if (o.options.dryRun) return answer({ windows: { total: 3, cached: 1, rendered: 0 } });
    if (o.tool === 'preview') {
      const [a, b] = o.options.range.split(':').map(Number);
      const out = path.join(o.options.runDir, 'preview.mp4');
      fs.mkdirSync(o.options.runDir, { recursive: true });
      fs.writeFileSync(out, Buffer.alloc(1000, 3));
      const f0 = Math.round(a * 30);
      const f1 = Math.round(b * 30);
      return answer({ windows: { total: 2, cached: 1, rendered: 1 }, range: { f0, f1, frames: f1 - f0, start: f0 / 30, end: f1 / 30, fps: 30 }, audio: { mode: 'none' }, outputs: [{ kind: 'preview', path: out, bytes: 1000, sha256: 'c'.repeat(64) }] });
    }
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.copyFileSync(good, o.options.out);
    return answer({ windows: { total: 3, cached: 1, rendered: 2 }, gpu: { used: 'd3d11' }, secs: 90, outputs: [{ kind: 'video', path: o.options.out, bytes: fs.statSync(o.options.out).size, sha256: null }] });
  };
  const makeSound = sound ?? (async (o) => {
    sounds.push(o);
    fs.mkdirSync(o.outDir, { recursive: true });
    fs.writeFileSync(path.join(o.outDir, 'sfx_dry.wav'), made.wav);
    fs.writeFileSync(path.join(o.outDir, 'sfx-receipt.json'), made.bytes);
    return Object.freeze({ state: 'ready', stemSha256: sha256(made.wav), receiptSha256: sha256(made.bytes), seatFrame: 18, events: [] });
  });
  const never = (what) => async () => { throw new Error(`${what} must not be called`); };
  const job = (extra = {}, payload = entry.payload) => engineReelsJob({
    db: null, jobId: 'job-sound-1', settings: settingsWith(), payload, log: (m, d, l = 'info') => logs.push({ m, l }), reelsRoot: w.root,
    _run: run, _import: never('the filing'), _muxPreview: async () => {}, _prepareAudio: never('the audio check'),
    _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(w.base, 'media'), systemDir: w.base },
    _tools: { reelEngineScratchDir: w.scratch }, _env: {}, _soundTools: TOOLS, _makeSound: makeSound, ...extra,
  });
  const folder = path.join(w.scratch, entry.reelId, 'make');
  return { ...w, entry, logs, sounds, job, folder, made, soundDir: path.join(folder, 'sound', 'job-sound-1'), leftovers: () => (fs.existsSync(path.join(w.scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(w.scratch, SNAPSHOT_FOLDER)) : []) };
}
const rejects = async (promise) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err, 'the job must fail');
  return err;
};
const warns = (r) => r.logs.filter((l) => l.l === 'warn' && /without sound/.test(l.m));

test('a repair master makes its pair after the picture: the result names the template, the contact frame, "ready" and both hashes', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const result = await r.job();
  assert.ok(masterResultOk(result), 'still a master result the saving step reads');
  assert.equal(result.template, 'repair3d');
  assert.equal(result.soundState, 'ready');
  assert.equal(result.seatFrame, 18);
  assert.deepEqual(result.sound, { stemSha256: sha256(r.made.wav), receiptSha256: sha256(r.made.bytes) });
  assert.ok(fs.existsSync(path.join(r.folder, 'master.mp4')));
  assert.equal(r.sounds.length, 1);
  assert.equal(path.resolve(r.sounds[0].outDir), path.resolve(r.soundDir), 'the pair sits beside its picture, in a folder of this job');
  assert.equal(r.sounds[0].spec.beats[0].params.seatT, 0.6);
  assert.equal(r.sounds[0].tools, TOOLS);
  assert.equal(warns(r).length, 0);
  assert.deepEqual(r.leftovers(), []);
});

test('a title master has the result it always had: no template, no sound field, the sound step is never called', real, async (t) => {
  const r = await runner(t);
  const result = await r.job();
  assert.deepEqual(Object.keys(result).sort(), ['bytes', 'gpu', 'kit', 'masterFile', 'minutes', 'mode', 'reelId', 'sha256', 'windows'].sort());
  assert.equal(r.sounds.length, 0);
  assert.equal(fs.existsSync(path.join(r.folder, 'sound')), false);
});

test('a preview of a repair shot never makes sound', real, async (t) => {
  const r = await runner(t, { action: 'repair', mode: 'preview' });
  await r.job();
  assert.equal(r.sounds.length, 0);
});

test('no sound engine set up: the picture is kept, one warning, "silent" with both hashes null', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const result = await r.job({ _soundTools: null });
  assert.ok(masterResultOk(result));
  assert.equal(result.soundState, 'silent');
  assert.deepEqual(result.sound, { stemSha256: null, receiptSha256: null });
  assert.equal(result.template, 'repair3d');
  assert.ok(fs.existsSync(path.join(r.folder, 'master.mp4')));
  assert.equal(warns(r).length, 1);
  assert.ok(warns(r)[0].m.startsWith('The shot is ready without sound.'));
  assert.ok(!/[A-Za-z]:\\|\/Users\//.test(warns(r)[0].m), 'no path in the line');
});

test('the sound engine fails (any error): the same silent result, one warning, no pair folder left', real, async (t) => {
  const r = await runner(t, { action: 'repair', sound: async (o) => { fs.mkdirSync(o.outDir, { recursive: true }); throw new Error('python stopped at C:\\secret\\place'); } });
  const result = await r.job();
  assert.equal(result.soundState, 'silent');
  assert.equal(warns(r).length, 1);
  assert.ok(!r.logs.some((l) => l.m.includes('secret')), 'the engine text never reaches the log');
  assert.ok(fs.existsSync(path.join(r.folder, 'master.mp4')));
  assert.equal(fs.existsSync(r.soundDir), false);
});

test('a cancel during the sound stops the job: no master.mp4, no pair, nothing left in the snapshot folder', real, async (t) => {
  const controller = new AbortController();
  const r = await runner(t, { action: 'repair', sound: async (o) => { fs.mkdirSync(o.outDir, { recursive: true }); controller.abort(new AppError('cancelled', 'Stopped.', { status: 409 })); throw controller.signal.reason; } });
  const err = await rejects(r.job({ signal: controller.signal }));
  assert.equal(err.code, 'cancelled');
  assert.equal(fs.existsSync(path.join(r.folder, 'master.mp4')), false);
  assert.equal(fs.existsSync(r.soundDir), false);
  assert.equal(warns(r).length, 0, 'a cancel is not "ready without sound"');
  assert.deepEqual(r.leftovers(), []);
});

test('a cancel right after the sound is made also stops the job before the picture is put in place', real, async (t) => {
  const controller = new AbortController();
  const r = await runner(t, { action: 'repair' });
  const made = r.sounds;
  const err = await rejects(r.job({ signal: controller.signal, _makeSound: async (o) => { made.push(o); fs.mkdirSync(o.outDir, { recursive: true }); controller.abort(new AppError('cancelled', 'Stopped.', { status: 409 })); return Object.freeze({ state: 'ready', stemSha256: '1'.repeat(64), receiptSha256: '2'.repeat(64), seatFrame: 18, events: [] }); } }));
  assert.equal(err.code, 'cancelled');
  assert.equal(fs.existsSync(path.join(r.folder, 'master.mp4')), false);
  assert.equal(fs.existsSync(r.soundDir), false, 'the pair of a stopped job is removed');
});

test('a repair spec that changed after it was queued is refused (the picture is not the one asked for)', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const payload = { ...r.entry.payload, specSha256: 'f'.repeat(64) };
  const err = await rejects(r.job({}, payload));
  assert.match(err.message, /changed/i);
  assert.equal(r.sounds.length, 0);
  assert.equal(fs.existsSync(path.join(r.folder, 'master.mp4')), false);
});

test('a repair master whose scene file is not the repair template gets no sound (it is not recognised as a repair)', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const scene = path.join(r.entry.projectDir, 'scenes', 'repair.js');
  fs.appendFileSync(scene, '\n// changed\n');
  const payload = { ...r.entry.payload };
  delete payload.specSha256; // the scene is not part of the spec hash: the template check is what judges it
  const result = await r.job({}, payload);
  assert.equal(r.sounds.length, 0);
  assert.equal(result.template, undefined);
});

test('a newer master of the reel removes the pairs of older jobs (their pictures are replaced) and keeps its own', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const older = path.join(r.folder, 'sound', 'job-older');
  fs.mkdirSync(older, { recursive: true });
  fs.writeFileSync(path.join(older, 'sfx_dry.wav'), 'old');
  await r.job();
  assert.equal(fs.existsSync(older), false);
  assert.ok(fs.existsSync(path.join(r.soundDir, 'sfx_dry.wav')));
});

test('a sound folder that is a junction to somewhere else is never followed: nothing in its target is removed or written', real, async (t) => {
  const r = await runner(t, { action: 'repair' });
  const away = path.join(r.base, 'elsewhere');
  fs.mkdirSync(path.join(away, 'job-other'), { recursive: true });
  fs.writeFileSync(path.join(away, 'job-other', 'keep.txt'), 'mine');
  fs.mkdirSync(r.folder, { recursive: true });
  fs.symlinkSync(away, path.join(r.folder, 'sound'), 'junction');
  await r.job(); // the job may keep the picture silent or not; it must not touch the target
  assert.equal(fs.readFileSync(path.join(away, 'job-other', 'keep.txt'), 'utf8'), 'mine');
});
