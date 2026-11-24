// preview.test.mjs - exact range preview (Slice 1A, B1), no browser: the run folder (never the make output or the window cache), the audio source and
// mode, the mux command, and the CLI refusing every invalid request BEFORE a browser or an encoder starts (Chrome and ffmpeg point at nothing here,
// so a request that got that far would end tool_missing / render_failed instead of usage).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { resolveRange } from '../../src/reels/engine/lib/range.mjs';
import { previewPaths, previewAudio, muxArgs, muxPreview, lockRunDir } from '../../src/reels/engine/lib/preview.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { makeRangeFixture, decodeAudio, onsets } from './helpers/range-fixture.mjs';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine');

test('run folder: default <scratch>/runs/range, files preview.mp4 + preview-video.mp4; --run-dir is used as given', () => {
  const s = path.resolve('/x/scratch/reel-1');
  assert.deepEqual(previewPaths({ scratch: s }), { dir: path.join(s, 'runs', 'range'), mp4: path.join(s, 'runs', 'range', 'preview.mp4'), video: path.join(s, 'runs', 'range', 'preview-video.mp4') });
  assert.equal(previewPaths({ scratch: s, runDir: '/elsewhere/r1' }).dir, path.resolve('/elsewhere/r1'));
});

test('run folder: the make output folder, the window cache (or inside it) and the reel scratch itself are refused', () => {
  const s = path.resolve('/x/scratch/reel-1');
  for (const d of [path.join(s, 'make'), path.join(s, 'win'), path.join(s, 'win', 'sub'), s]) {
    assert.throws(() => previewPaths({ scratch: s, runDir: d }), (e) => e.code === 'usage' && /--run-dir/.test(e.message), d);
  }
  if (process.platform === 'win32') assert.throws(() => previewPaths({ scratch: s, runDir: path.join(s, 'MAKE') }), /--run-dir/);
});

test('run folder: a child folder of win/ named "..x" is inside the cache (not a parent step); a link to make/ is followed and refused', (t) => {
  const d = makeTmp(t, 'preview-guard-'), s = path.join(d, 'reel-1');
  assert.throws(() => previewPaths({ scratch: s, runDir: path.join(s, 'win', '..x') }), (e) => e.code === 'usage' && /--run-dir/.test(e.message));
  fs.mkdirSync(path.join(s, 'make'), { recursive: true });
  const link = path.join(d, 'link-to-make');
  fs.symlinkSync(path.join(s, 'make'), link, 'junction');
  assert.throws(() => previewPaths({ scratch: s, runDir: link }), (e) => e.code === 'usage' && /--run-dir/.test(e.message));
  fs.mkdirSync(path.join(s, 'win'), { recursive: true });
  const toWin = path.join(d, 'link-to-win');
  fs.symlinkSync(path.join(s, 'win'), toWin, 'junction');
  t.after(() => { for (const l of [link, toWin]) try { fs.rmdirSync(l); } catch { /* removed with the folder */ } });
  assert.throws(() => previewPaths({ scratch: s, runDir: path.join(toWin, 'not-yet', 'deeper') }), (e) => e.code === 'usage', 'a not-yet-existing folder below a link is checked through its nearest existing parent');
});

test('run folder lock: one writer (wx + pid); a second live writer is engine_busy; a dead or garbage lock is taken over; release removes it', (t) => {
  const d = makeTmp(t, 'preview-lock-'), dir = path.join(d, 'runs', 'range');
  const release = lockRunDir(dir);
  assert.equal(fs.readFileSync(path.join(dir, '.lock'), 'utf8'), String(process.pid));
  assert.throws(() => lockRunDir(dir), (e) => e.code === 'engine_busy' && e.message.includes(`pid ${process.pid}`));
  release();
  assert.ok(!fs.existsSync(path.join(dir, '.lock')));
  for (const stale of ['999999999', 'garbage', '']) {
    fs.writeFileSync(path.join(dir, '.lock'), stale);
    const r = lockRunDir(dir); assert.equal(fs.readFileSync(path.join(dir, '.lock'), 'utf8'), String(process.pid), `stale "${stale}" taken over`); r();
  }
  const file = path.join(d, 'a-file'); fs.writeFileSync(file, 'x');
  assert.throws(() => lockRunDir(path.join(file, 'sub')), (e) => e.code === 'usage' && /cannot write the run folder/.test(e.message));
});

test('audio: an explicit --audio wins (mode full by default, pretrimmed when asked); else spec mix; else spec voice; else none', (t) => {
  const fx = makeRangeFixture(t), S = loadSpec(fx.spec), other = path.join(fx.dir, 'other.wav');
  fs.copyFileSync(fx.mix, other);
  assert.deepEqual(previewAudio(S, { audio: other }), { file: other, mode: 'full' });
  assert.deepEqual(previewAudio(S, { audio: other, mode: 'pretrimmed' }), { file: other, mode: 'pretrimmed' });
  assert.deepEqual(previewAudio(S), { file: fx.mix, mode: 'full' });
  const voiceOnly = { ...S, raw: { ...S.raw, audio: { voice: 'other.wav' } } };
  assert.deepEqual(previewAudio(voiceOnly), { file: other, mode: 'full' });
  const silent = { ...S, raw: { ...S.raw, audio: undefined } };
  assert.equal(previewAudio(silent), null);
});

test('audio: a mode without --audio, an unknown mode and a missing file are usage errors', (t) => {
  const fx = makeRangeFixture(t), S = loadSpec(fx.spec);
  assert.throws(() => previewAudio(S, { mode: 'pretrimmed' }), (e) => e.code === 'usage' && /--audio-mode needs --audio/.test(e.message));
  assert.throws(() => previewAudio(S, { audio: fx.mix, mode: 'bogus' }), (e) => e.code === 'usage' && /--audio-mode bogus/.test(e.message));
  assert.throws(() => previewAudio(S, { audio: path.join(fx.dir, 'nope.wav') }), (e) => e.code === 'usage' && /not found/.test(e.message));
  const gone = { ...S, raw: { ...S.raw, audio: { mix: 'gone.wav' } } };
  assert.throws(() => previewAudio(gone), (e) => e.code === 'usage' && /not found/.test(e.message));
});

test('mux: picture stream-copied; audio cut to the snapped range (full) or padded only (pretrimmed), -shortest; no audio = video only', () => {
  const r = resolveRange('0.5:1.7', { dur: 3, fps: 30 });
  const full = muxArgs({ video: 'v.mp4', audio: { file: 'a.wav', mode: 'full' }, range: r, part: 'o.part.mp4' });
  assert.deepEqual(full.slice(full.indexOf('-i')), ['-i', 'v.mp4', '-i', 'a.wav', '-map', '0:v', '-map', '1:a', '-af', 'atrim=start=0.500000:end=1.700000,asetpts=PTS-STARTPTS,apad',
    '-c:a', 'aac', '-b:a', '192k', '-shortest', '-c:v', 'copy', '-movflags', '+faststart', '-f', 'mp4', 'o.part.mp4']);
  const pre = muxArgs({ video: 'v.mp4', audio: { file: 'a.wav', mode: 'pretrimmed' }, range: r, part: 'o.part.mp4' });
  assert.equal(pre[pre.indexOf('-af') + 1], 'apad');
  const none = muxArgs({ video: 'v.mp4', audio: null, range: r, part: 'o.part.mp4' });
  assert.deepEqual(none.slice(none.indexOf('-i')), ['-i', 'v.mp4', '-map', '0:v', '-an', '-c:v', 'copy', '-movflags', '+faststart', '-f', 'mp4', 'o.part.mp4']);
});

// ---- the mux itself (synthetic picture, no browser)
function testVideo(dir, frames) {
  const f = path.join(dir, 'v.mp4');
  const r = spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x284:rate=30', '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return f;
}

test('muxPreview: writes the file whole (no .part left), measures it, and the cut audio lands on the picture clock', (t) => {
  const fx = makeRangeFixture(t), r = resolveRange('0.5:1.7', { dur: 3, fps: 30 }), out = path.join(fx.dir, 'p.mp4');
  const m = muxPreview({ video: testVideo(fx.dir, 36), audio: { file: fx.mix, mode: 'full' }, range: r, out });
  assert.equal(m.frames, 36); assert.equal(m.bytes, fs.statSync(out).size); assert.match(m.sha256, /^[0-9a-f]{64}$/);
  assert.ok(!fs.existsSync(path.join(fx.dir, 'p.part.mp4')));
  const beeps = onsets(decodeAudio(out));
  assert.equal(beeps.length, 1); assert.ok(Math.abs(beeps[0].t - 0.4) < 1 / 30, `beep at ${beeps[0].t}`);
});

test('muxPreview: a picture with the wrong frame count is mux_failed and leaves neither the output nor the part file', (t) => {
  const fx = makeRangeFixture(t), r = resolveRange('0.5:1.7', { dur: 3, fps: 30 }), out = path.join(fx.dir, 'p.mp4');
  assert.throws(() => muxPreview({ video: testVideo(fx.dir, 30), audio: null, range: r, out }), (e) => e.code === 'mux_failed' && /frame count 30 != 36/.test(e.message));
  assert.ok(!fs.existsSync(out) && !fs.existsSync(path.join(fx.dir, 'p.part.mp4')));
  assert.throws(() => muxPreview({ video: path.join(fx.dir, 'none.mp4'), audio: null, range: r, out }), (e) => e.code === 'mux_failed');
});

test('muxPreview: an older preview.mp4 is removed before the mux, so a failed mux never leaves the previous range under that name', (t) => {
  const fx = makeRangeFixture(t), r = resolveRange('0.5:1.7', { dur: 3, fps: 30 }), out = path.join(fx.dir, 'p.mp4');
  fs.writeFileSync(out, 'an older preview');
  assert.throws(() => muxPreview({ video: testVideo(fx.dir, 30), audio: null, range: r, out }), (e) => e.code === 'mux_failed');
  assert.ok(!fs.existsSync(out));
});

/** muxPreview in a child with other tool paths -> { code, message } of what it threw (or { ok }) */
function childMux(env, video, out) {
  const mod = new URL('../../src/reels/engine/lib/preview.mjs', import.meta.url).href, range = new URL('../../src/reels/engine/lib/range.mjs', import.meta.url).href;
  const code = `const { muxPreview } = await import(${JSON.stringify(mod)}); const { resolveRange } = await import(${JSON.stringify(range)});
    try { muxPreview({ video: ${JSON.stringify(video)}, audio: null, range: resolveRange('0.5:1.7', { dur: 3, fps: 30 }), out: ${JSON.stringify(out)} }); console.log('OUT ' + JSON.stringify({ ok: true })); }
    catch (e) { console.log('OUT ' + JSON.stringify({ code: e.code ?? e.name, message: e.message })); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: RUNNER, encoding: 'utf8', env: { ...process.env, ...env } });
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith('OUT '));
  assert.ok(line, `child printed nothing: ${r.stderr.slice(-300)}`);
  return JSON.parse(line.slice(4));
}

test('muxPreview: a missing ffmpeg is tool_missing; a part file ffprobe cannot read is mux_failed (not internal)', (t) => {
  const fx = makeRangeFixture(t), video = testVideo(fx.dir, 36), out = path.join(fx.dir, 'p.mp4');
  assert.equal(childMux({ REEL_FFMPEG: path.join(fx.dir, 'no-ffmpeg.exe') }, video, out).code, 'tool_missing');
  const bad = childMux({ REEL_FFPROBE: process.execPath }, video, out);           // "node -v error ..." prints a version, not JSON
  assert.equal(bad.code, 'mux_failed', bad.message);
  assert.ok(!fs.existsSync(path.join(fx.dir, 'p.part.mp4')));
});

// ---- the CLI
function run(args, env) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(RUNNER, 'preview.mjs'), ...args], { cwd: RUNNER, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8'); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => c.kill(), 60000);
    c.on('close', (code) => { clearTimeout(timer); const last = out.split(/\r?\n/).filter((l) => l.trim()).pop() ?? ''; resolve({ code, out, err, R: last.startsWith('RESULT ') ? JSON.parse(last.slice(7)) : null }); });
  });
}
function arena(t) {
  const d = makeTmp(t, 'preview-cli-'), nothing = path.join(d, 'no-such-tool.exe');
  return { d, scratch: path.join(d, 'scratch'), env: { ...process.env, REEL_CHROME: nothing, REEL_FFMPEG: nothing, REEL_FFPROBE: nothing, REEL_LOCK: path.join(d, 'lock'), REEL_QUEUE: path.join(d, 'queue'),
    REEL_FX_LOCK: path.join(d, 'fx.lock'), REEL_STATE_DIR: path.join(d, 'state'), REEL_OUT_DIR: path.join(d, 'out'), REEL_SPEED_FILE: path.join(d, 'speed.json') } };
}

test('CLI: invalid ranges are refused as usage before anything starts (no lock, no window folder, no run folder)', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t);
  for (const [bad, why] of [['2:1', /after the start/], ['1:1', /after the start/], ['0:3.5', /beyond the reel/], ['abc', /a:b/], ['-1:2', /number of seconds/], ['0:0.01', /shorter than one frame/]]) {
    const r = await run([fx.spec, '--range', bad, '--scratch', a.scratch, '--reel-id', 'fx'], a.env);
    assert.ok(r.R, `${bad}: no RESULT (exit ${r.code}) ${r.err.slice(0, 300)}`);
    assert.equal(r.R.code, 'usage', `${bad}: ${r.R.code} ${r.R.message}`); assert.equal(r.code, 1); assert.equal(r.R.tool, 'preview');
    assert.match(r.R.message, why);
  }
  assert.ok(!fs.existsSync(a.scratch), 'nothing was written to the scratch folder');
  assert.ok(!fs.existsSync(a.env.REEL_LOCK) && !fs.existsSync(a.env.REEL_QUEUE), 'the render lock was never taken');
});

test('CLI: a bad audio request or a run folder on the make output is refused the same way', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t), base = [fx.spec, '--range', '0.5:1.7', '--scratch', a.scratch, '--reel-id', 'fx'];
  for (const [extra, why] of [[['--audio-mode', 'pretrimmed'], /--audio-mode needs --audio/], [['--audio', path.join(fx.dir, 'nope.wav')], /not found/],
    [['--audio', fx.mix, '--audio-mode', 'x'], /--audio-mode x/], [['--run-dir', path.join(a.scratch, 'fx', 'make')], /--run-dir/]]) {
    const r = await run([...base, ...extra], a.env);
    assert.equal(r.R?.code, 'usage', `${extra.join(' ')}: ${r.R?.code} ${r.R?.message} ${r.err.slice(0, 200)}`);
    assert.match(r.R.message, why);
  }
  assert.ok(!fs.existsSync(path.join(a.scratch, 'fx', 'win')) && !fs.existsSync(a.env.REEL_LOCK));
});

test('CLI: a broken settings file still ends with RESULT usage (tool preview)', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t), bad = path.join(a.d, 'bad.settings.json');
  fs.writeFileSync(bad, JSON.stringify({ nonsense: 'x' }));
  const r = await run([fx.spec, '--range', '0:1'], { ...a.env, REEL_SETTINGS: bad });
  assert.equal(r.R?.code, 'usage', r.err.slice(0, 300)); assert.equal(r.R.tool, 'preview'); assert.match(r.R.message, /unknown key "nonsense"/);
});

test('CLI: a flag without a value (last token, or followed by another flag) is refused, never defaulted', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t), base = [fx.spec, '--scratch', a.scratch, '--reel-id', 'fx'];
  for (const [argv, why] of [[[...base, '--range'], /--range needs a value/], [[fx.spec, '--range', '--audio', fx.mix, '--scratch', a.scratch], /--range needs a value/],
    [[...base, '--range', '0:1', '--audio-mode'], /--audio-mode needs a value/], [[...base, '--range', '0:1', '--run-dir'], /--run-dir needs a value/],
    [[...base, '--range', '0:1', '--audio'], /--audio needs a value/]]) {
    const r = await run(argv, a.env);
    assert.equal(r.R?.code, 'usage', `${argv.slice(1).join(' ')}: ${r.R?.code} ${r.R?.message}`);
    assert.match(r.R.message, why);
  }
  assert.ok(!fs.existsSync(path.join(a.scratch, 'fx')), 'nothing was written');
});

test('CLI: the range is checked against the reel length on its frame grid (2.99 s at 30 fps = 90 frames = 3.0 s)', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t), raw = JSON.parse(fs.readFileSync(fx.spec, 'utf8'));
  fs.writeFileSync(fx.spec, JSON.stringify({ ...raw, duration: 2.99, beats: raw.beats.map((b) => (b.b === 3 ? { ...b, b: 2.99 } : b)) }));
  const base = [fx.spec, '--scratch', a.scratch, '--reel-id', 'fx', '--no-lint', '--gpu', 'swiftshader'];
  const past = await run([...base, '--range', '2:3.02'], a.env);
  assert.equal(past.R?.code, 'usage'); assert.match(past.R.message, /beyond the reel \(3 s\)/);
  // accepted: it reaches the render child, which finds the render lock held (by this test) and gives up at once (--lock-wait 0)
  fs.mkdirSync(a.env.REEL_LOCK); fs.writeFileSync(path.join(a.env.REEL_LOCK, 'owner.txt'), `test ${new Date().toISOString()} pid=${process.pid}`);
  const ok = await run([...base, '--range', '2:3', '--lock-wait', '0'], a.env);
  assert.notEqual(ok.R?.code, 'usage', `${ok.R?.code} ${ok.R?.message}`); assert.equal(ok.R.stage, 'render', `${ok.R.code} ${ok.R.message}`);
  assert.deepEqual(ok.R.range, { f0: 60, f1: 90, frames: 30, start: 2, end: 3, fps: 30 });
});

test('CLI: a run folder another live preview is writing is engine_busy before any render; an unwritable run folder is usage', async (t) => {
  const fx = makeRangeFixture(t), a = arena(t), base = [fx.spec, '--range', '0.5:1.7', '--scratch', a.scratch, '--reel-id', 'fx'];
  const dir = path.join(a.scratch, 'fx', 'runs', 'range');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, '.lock'), String(process.pid));
  const busy = await run(base, a.env);
  assert.equal(busy.R?.code, 'engine_busy', `${busy.R?.code} ${busy.R?.message}`); assert.match(busy.R.message, new RegExp(`pid ${process.pid}`));
  const file = path.join(a.d, 'a-file'); fs.writeFileSync(file, 'x');
  const bad = await run([...base, '--run-dir', path.join(file, 'sub')], a.env);
  assert.equal(bad.R?.code, 'usage', `${bad.R?.code} ${bad.R?.message}`); assert.match(bad.R.message, /cannot write the run folder/);
  assert.ok(!fs.existsSync(path.join(a.scratch, 'fx', 'win')) && !fs.existsSync(a.env.REEL_LOCK), 'no window render and no render lock');
});
