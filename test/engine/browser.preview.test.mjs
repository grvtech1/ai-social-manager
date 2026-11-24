// browser.preview.test.mjs - exact range preview end to end on the offline 3D fixture (Slice 1A, B1). Takes the render lock (SwiftShader, 540x960, 1 s windows).
// Measured, not assumed: the first frame against single-frame renders, the sound origin from the decoded audio, frame count / duration / pts, window reuse
// from render's counters and file times, and that make/ (the last final output) and win/ (the cache) are untouched by previews.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSpec, mouthPath } from '../../src/reels/engine/lib/spec.mjs';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { OUT_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { makeRangeFixture, writeBeepWav, CUES, decodeAudio, onsets, videoClock, frameRgb, mad, frameMd5s } from './helpers/range-fixture.mjs';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine'), FPS = 30, FRAME = 1 / FPS;
const fx = makeRangeFixture(test), work = makeTmp(test, 'range-run-'), scratch = path.join(work, 'scratch'), reel = path.join(scratch, 'rangefx');
const KEYS = ['--preview', '--seg', '1', '--gate', 'off', '--no-lint', '--gpu', 'swiftshader', '--scratch', scratch, '--reel-id', 'rangefx'];
const runDir = path.join(reel, 'runs', 'range'), previewMp4 = path.join(runDir, 'preview.mp4');

function run(script, args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(RUNNER, script), ...args], { cwd: RUNNER, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => { const last = out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? ''; resolve({ code, out, err, R: last.startsWith('RESULT ') ? JSON.parse(last.slice(7)) : null }); });
  });
}
async function preview(spec, extra) {
  const r = await run('preview.mjs', [spec, ...extra, ...KEYS]);
  assert.equal(r.R?.code, 'ok', `preview ${extra.join(' ')}: ${r.R?.code} ${r.R?.message} ${r.err.slice(-600)}`);
  return r.R;
}
/** single-frame renders (png, same page, same size as the windows) at reel times */
async function stills(times) {
  const S = loadSpec(fx.spec), out = {};
  await withSession(S, { gpu: 'swiftshader', dsf: 0.5, mouthFile: mouthPath(S, path.join(OUT_DIR, 'mouth.json')), owner: 'reel engine runner (tests)' }, async (s) => {
    for (const t of times) { await s.seek(t); const f = path.join(work, `still-${t.toFixed(4)}.png`); fs.writeFileSync(f, await s.shot()); out[t] = f; }
  });
  return out;
}
/** name -> size:mtime:sha256 of every file under dir */
function snapshot(dir) {
  const out = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const f = path.join(e.parentPath ?? e.path, e.name), st = fs.statSync(f);
    out[path.relative(dir, f)] = `${st.size}:${st.mtimeMs}:${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}`;
  }
  return out;
}
const winMtimes = () => Object.fromEntries(fs.readdirSync(path.join(reel, 'win')).filter((f) => f.endsWith('.mp4')).map((f) => [f.slice(0, 3), fs.statSync(path.join(reel, 'win', f)).mtimeMs]));
function assertSoundOrigin(t, mp4, range, cuesIn) {
  const found = onsets(decodeAudio(mp4));
  assert.equal(found.length, cuesIn.length, `beeps found ${JSON.stringify(found)}, expected ${cuesIn.length}`);
  cuesIn.forEach((c, i) => {
    const want = c.t - range.start, err = found[i].t - want;
    t.diagnostic(`cue ${c.hz} Hz at reel ${c.t} s -> preview ${found[i].t.toFixed(5)} s (want ${want.toFixed(5)}), error ${(err * 1000).toFixed(2)} ms = ${(err / FRAME).toFixed(3)} frames, measured ${found[i].hz} Hz`);
    assert.ok(Math.abs(err) < FRAME, `cue ${c.t}: error ${(err * 1000).toFixed(2)} ms >= one frame`);
    assert.ok(Math.abs(found[i].hz - c.hz) < 150, `cue ${c.t}: measured ${found[i].hz} Hz, expected ${c.hz}`);
  });
}
function assertClock(t, mp4, frames, { audio = true } = {}) {
  const c = videoClock(mp4), dur = frames / FPS;
  t.diagnostic(`clock: ${c.frames} frames, fps ${c.fps} (avg ${c.avgFps}), first pts ${c.pts[0]}, video ${c.videoDur} s, container ${c.formatDur} s, audio ${c.audioDur} s`);
  assert.equal(c.frames, frames); assert.equal(c.fps, FPS); assert.equal(c.avgFps, FPS);
  assert.equal(c.pts[0], 0);
  c.pts.forEach((p, i) => assert.ok(Math.abs(p - i / FPS) < 1e-3, `frame ${i} at ${p} s`));
  assert.ok(Math.abs(c.videoDur - dur) < 1e-3 && Math.abs(c.formatDur - dur) < 1e-3, `duration ${c.videoDur} / ${c.formatDur}, expected ${dur}`);
  // -shortest can end the audio up to one AAC frame (1024 samples = 21.3 ms at 48 kHz) before the picture, never after it
  if (audio) assert.ok(c.audioDur !== null && c.audioDur <= dur + 1e-3 && dur - c.audioDur <= 1024 / 48000 + 1e-3, `audio ${c.audioDur} s vs ${dur}`);
  else assert.equal(c.audioDur, null, 'no audio stream when there is no audio');
}

const A = { text: '0.5:1.7', start: 0.5, frames: 36 }, B = { text: '1.2:2.5', start: 1.2, frames: 39 };
let firstA = null, md5A = null, made = null;

test('a preview that starts after zero and ends between window boundaries: first frame, sound origin, duration and clock are exact', async (t) => {
  const R = await preview(fx.spec, ['--range', A.text]);
  assert.deepEqual(R.range, { f0: 15, f1: 51, frames: 36, start: 0.5, end: 1.7, fps: FPS });
  assert.deepEqual(R.audio, { mode: 'full', file: fx.mix });
  assert.deepEqual(R.windows, { total: 2, cached: 0, rendered: 2 }, 'fresh cache: windows 0 and 1 rendered');
  assert.equal(R.outputs[0].path, previewMp4);
  assertClock(t, previewMp4, A.frames);
  assertSoundOrigin(t, previewMp4, A, [CUES[0]]);
  firstA = path.join(work, 'previewA-1.mp4'); fs.copyFileSync(previewMp4, firstA); md5A = frameMd5s(firstA);
  // the first frame: against the cached window's frames 13..17 (its direct source; only the trim re-encode between them) and against single-frame
  // renders at the same reel times (png, no codec): both must pick frame 15 = 0.5 s, and the preview may lose at most 1/255 more than the window did
  const first = frameRgb(firstA, 0), w0 = path.join(reel, 'win', fs.readdirSync(path.join(reel, 'win')).find((f) => /^w00-[0-9a-f]{12}\.mp4$/.test(f)));
  const near = [-2, -1, 0, 1, 2], times = near.map((k) => (15 + k) / FPS), st = await stills(times);
  const dWin = near.map((k) => mad(first, frameRgb(w0, 15 + k))), dStill = times.map((x) => mad(first, frameRgb(st[x]))), floor = mad(frameRgb(w0, 15), frameRgb(st[times[2]]));
  t.diagnostic(`first frame MAD vs window frames 13..17: ${dWin.map((x) => x.toFixed(3)).join(' / ')}`);
  t.diagnostic(`first frame MAD vs single-frame renders at frames 13..17: ${dStill.map((x) => x.toFixed(3)).join(' / ')}; window frame 15 vs its still (codec floor): ${floor.toFixed(3)}`);
  const argmin = (d) => d.indexOf(Math.min(...d));
  assert.equal(argmin(dWin), 2, 'the first frame is not window frame 15'); assert.ok(dWin[2] < 1.5, `first frame vs window frame 15: ${dWin[2]}`);
  assert.equal(argmin(dStill), 2, 'the first frame is not the single-frame render at 0.5 s'); assert.ok(dStill[2] <= floor + 1, `first frame vs still ${dStill[2]} > codec floor ${floor} + 1`);
});

test('an overlapping second preview reuses the shared window (counters + file time) and its own cue lands on its clock', async (t) => {
  const before = winMtimes();
  const R = await preview(fx.spec, ['--range', B.text]);
  assert.deepEqual(R.windows, { total: 2, cached: 1, rendered: 1 }, 'window 1 reused, window 2 rendered');
  assert.equal(winMtimes().w01, before.w01, 'window 1 was not rewritten');
  assertClock(t, previewMp4, B.frames);
  assertSoundOrigin(t, previewMp4, B, [CUES[1]]);
});

test('the same range again renders nothing and gives identical frames', async (t) => {
  const before = winMtimes();
  const R = await preview(fx.spec, ['--range', A.text]);
  assert.deepEqual(R.windows, { total: 2, cached: 2, rendered: 0 });
  assert.deepEqual(winMtimes(), before);
  assert.deepEqual(frameMd5s(previewMp4), md5A, 'frames differ from the first preview of the same range');
  t.diagnostic(`identical: ${md5A.length} frame md5s`);
});

test('two previews of one reel at the same time: one writes the run folder, the other is engine_busy; the file is the winner\'s range', async () => {
  const [p, q] = await Promise.all([run('preview.mjs', [fx.spec, '--range', A.text, ...KEYS]), run('preview.mjs', [fx.spec, '--range', B.text, ...KEYS])]);
  const codes = [p.R?.code, q.R?.code].sort();
  assert.deepEqual(codes, ['engine_busy', 'ok'], `codes ${p.R?.code} ${p.R?.message} / ${q.R?.code} ${q.R?.message}`);
  const win = p.R.code === 'ok' ? { R: p.R, frames: A.frames } : { R: q.R, frames: B.frames };
  assert.equal(videoClock(previewMp4).frames, win.frames, 'the file holds the range the ok RESULT names');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(previewMp4)).digest('hex'), win.R.outputs[0].sha256);
  assert.ok(!fs.existsSync(path.join(runDir, '.lock')), 'the lock was released');
});

test('previews never touch the last final output (make/) or the window cache entries; zero start, pretrimmed audio and a silent reel', async (t) => {
  const mk = await run('make.mjs', [fx.spec, '--skip', 'mux,review', ...KEYS]);
  assert.equal(mk.R?.code, 'ok', `make: ${mk.R?.message} ${mk.err.slice(-400)}`);
  assert.deepEqual(mk.R.windows, { total: 3, cached: 3, rendered: 0 });
  made = path.join(reel, 'make', 'range-preview-video.mp4');
  const keep = { make: snapshot(path.join(reel, 'make')), win: snapshot(path.join(reel, 'win')) };

  // zero start: the first frame is the reel's first frame, the cue keeps its reel time
  const Z = { text: '0:1.3', start: 0, frames: 39 };
  await preview(fx.spec, ['--range', Z.text]);
  assertClock(t, previewMp4, Z.frames);
  assertSoundOrigin(t, previewMp4, Z, [CUES[0]]);
  const z = mad(frameRgb(previewMp4, 0), frameRgb(made, 0));
  t.diagnostic(`zero start: first frame MAD vs the full make video frame 0 = ${z.toFixed(3)}`);
  assert.ok(z < 2, `zero-start first frame differs from the full video: ${z}`);

  // pretrimmed: the caller's file already starts at the range start (beep at 0.9 - 0.5 = 0.4 s)
  const pre = writeBeepWav(path.join(work, 'pre.wav'), 1.2, [{ t: CUES[0].t - A.start, hz: CUES[0].hz }]);
  const P = await preview(fx.spec, ['--range', A.text, '--audio', pre, '--audio-mode', 'pretrimmed']);
  assert.deepEqual(P.audio, { mode: 'pretrimmed', file: pre });
  assertClock(t, previewMp4, A.frames);
  assertSoundOrigin(t, previewMp4, A, [CUES[0]]);

  // silent: a spec without audio gives a picture-only file (same reel id: the windows are shared)
  const quiet = makeRangeFixture(t, { audio: false });
  const Q = await preview(quiet.spec, ['--range', A.text]);
  assert.deepEqual(Q.audio, { mode: 'none', file: null });
  assert.deepEqual(Q.windows, { total: 2, cached: 2, rendered: 0 });
  assertClock(t, previewMp4, A.frames, { audio: false });

  assert.deepEqual(snapshot(path.join(reel, 'make')), keep.make, 'make/ changed');
  assert.deepEqual(snapshot(path.join(reel, 'win')), keep.win, 'the window cache changed');
});
