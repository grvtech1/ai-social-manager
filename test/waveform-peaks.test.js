// Tests for src/media/waveform-peaks.js (peaksFor) and src/web/api-waveform.js (registerWaveform).
// ffmpeg tests use tiny lavfi synthetic clips (1 s sine, silence, video-only) so they run fast
// and need no real media files.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { ensureDataDirs, paths } from '../src/config.js';

// ---------- helpers ----------

/** Find ffmpeg on PATH (same logic the app uses; we just need the binary). */
function findFfmpeg() {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8', windowsHide: true });
  const line = r.stdout?.split(/\r?\n/).find(Boolean);
  if (line) return line.trim();
  // WinGet fallback (same as app's locateFfmpeg)
  const base = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base).filter((x) => /^Gyan\.FFmpeg/i.test(x))) {
      for (const sub of fs.readdirSync(path.join(base, d))) {
        const p = path.join(base, d, sub, 'bin', 'ffmpeg.exe');
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

const FFMPEG = findFfmpeg();

/** Make a 1-second synthetic audio-only file with lavfi; returns the temp file path. */
function makeSineClip(dir, name = 'sine.wav') {
  if (!FFMPEG) throw new Error('ffmpeg not found on PATH');
  const out = path.join(dir, name);
  const r = spawnSync(FFMPEG, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=1',
    '-ac', '1',
    out,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg sine: ${r.stderr?.toString().slice(-300)}`);
  return out;
}

/** Make a 1-second silent audio file. */
function makeSilentClip(dir, name = 'silent.wav') {
  if (!FFMPEG) throw new Error('ffmpeg not found on PATH');
  const out = path.join(dir, name);
  const r = spawnSync(FFMPEG, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'aevalsrc=0:c=mono:s=44100:d=1',
    '-ac', '1',
    out,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg silent: ${r.stderr?.toString().slice(-300)}`);
  return out;
}

/** Make a 2-second video-only MP4 (no audio stream) using lavfi. */
function makeVideoOnlyClip(dir, name = 'noaudio.mp4') {
  if (!FFMPEG) throw new Error('ffmpeg not found on PATH');
  const out = path.join(dir, name);
  const r = spawnSync(FFMPEG, [
    '-hide_banner', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=2:r=1',
    '-an',
    out,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg noaudio: ${r.stderr?.toString().slice(-300)}`);
  return out;
}

// ---------- peaksFor ----------

test('peaksFor: sine clip gives the right number of buckets', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir);
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { peaks } = await peaksFor(clip, { buckets: 100 });
    assert.equal(peaks.length, 100, 'must return exactly the number of buckets requested');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('peaksFor: default buckets = 400', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir);
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { peaks } = await peaksFor(clip);
    assert.equal(peaks.length, 400, 'default is 400 buckets');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('peaksFor: all values are in range 0..1', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir);
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { peaks } = await peaksFor(clip, { buckets: 50 });
    for (const v of peaks) {
      assert.ok(v >= 0 && v <= 1, `peak ${v} is out of 0..1 range`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('peaksFor: sine is louder than silence (non-zero max peak vs all-zero)', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const sineClip = makeSineClip(dir, 'sine.wav');
    const silentClip = makeSilentClip(dir, 'silent.wav');
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { peaks: sinePeaks } = await peaksFor(sineClip, { buckets: 20 });
    const { peaks: silentPeaks } = await peaksFor(silentClip, { buckets: 20 });
    const sineMax = Math.max(...sinePeaks);
    const silentMax = Math.max(...silentPeaks);
    assert.ok(sineMax > 0, 'sine should have non-zero peaks');
    assert.ok(sineMax > silentMax, `sine (max=${sineMax}) should be louder than silence (max=${silentMax})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('peaksFor: file with no audio stream returns all zeros, no crash', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeVideoOnlyClip(dir);
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { peaks } = await peaksFor(clip, { buckets: 30 });
    assert.equal(peaks.length, 30);
    assert.ok(peaks.every((v) => v === 0), 'all peaks must be 0 for a video with no audio');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('peaksFor: returns duration > 0 for a sine clip', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir);
    const { peaksFor } = await import('../src/media/waveform-peaks.js');
    const { duration } = await peaksFor(clip, { buckets: 10 });
    assert.ok(duration > 0, `duration should be positive, got ${duration}`);
    assert.ok(duration < 3, `duration should be about 1s, got ${duration}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- registerWaveform route tests (fake router) ----------

/** Seed a minimal asset row into the DB; returns its id and path. */
function seedAsset(db, kind, filePath) {
  const id = newId('ast');
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, created_at)
     VALUES (?, ?, ?, ?, 'upload', 'owned', ?)`,
    id, kind, filePath, 'test.mp4', nowIso()
  );
  return id;
}

/** Build a fake router that collects handlers by "METHOD:/path". */
function fakeRouter() {
  const routes = {};
  const router = {
    get:  (p, h) => { routes[`GET:${p}`]  = h; },
    post: (p, h) => { routes[`POST:${p}`] = h; },
    put:  (p, h) => { routes[`PUT:${p}`]  = h; },
    del:  (p, h) => { routes[`DEL:${p}`]  = h; },
  };
  return { router, routes };
}

/**
 * Call a handler the way the HTTP layer does: res.writeHead/end accumulate the response body,
 * and any AppError thrown propagates up for the test to inspect.
 */
async function callRoute(routes, key, params = {}) {
  let body = '';
  const res = {
    statusCode: 200,
    writeHead(code) { this.statusCode = code; },
    end(b) { body = b ?? ''; },
  };
  await routes[key]({}, res, params);
  return { status: res.statusCode, data: JSON.parse(body).data };
}

test('registerWaveform: GET /api/assets/:id/waveform returns 404 for unknown asset', async () => {
  const db = freshDb('wv-route-404');
  try {
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    await assert.rejects(
      () => callRoute(routes, 'GET:/api/assets/:id/waveform', { id: 'ast_notexist' }),
      (err) => err.status === 404,
      'unknown asset must 404'
    );
  } finally {
    db.close();
  }
});

test('registerWaveform: GET /api/assets/:id/waveform returns 400 for wrong kind (screenshot)', async () => {
  const db = freshDb('wv-route-400');
  try {
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    ensureDataDirs();
    const id = seedAsset(db, 'screenshot', path.join(paths.uploads, 'fake.png'));
    // invalid() in this codebase returns status 422 (Unprocessable Entity), not 400.
    await assert.rejects(
      () => callRoute(routes, 'GET:/api/assets/:id/waveform', { id }),
      (err) => err.status === 422,
      'screenshot kind must be rejected with 422 (invalid)'
    );
  } finally {
    db.close();
  }
});

test('registerWaveform: GET /api/assets/:id/waveform succeeds for presenter_video and returns peaks array', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  const db = freshDb('wv-route-ok');
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir, 'clip.wav');
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    const id = seedAsset(db, 'presenter_video', clip);
    const { data } = await callRoute(routes, 'GET:/api/assets/:id/waveform', { id });
    assert.ok(Array.isArray(data.peaks), 'peaks should be an array');
    assert.equal(data.peaks.length, 400, 'default 400 buckets');
    assert.ok(typeof data.duration === 'number', 'duration should be a number');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registerWaveform: avatar_video and audio_narration also accepted', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  const db = freshDb('wv-route-kinds');
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir, 'clip.wav');
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    for (const kind of ['avatar_video', 'audio_narration']) {
      const id = seedAsset(db, kind, clip);
      const { data } = await callRoute(routes, 'GET:/api/assets/:id/waveform', { id });
      assert.ok(Array.isArray(data.peaks), `${kind}: peaks should be an array`);
    }
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// P1C (PR C4): the v5 Edit screen draws the waveform of his recording, a take.
test('registerWaveform: take_video (his recording on the Edit screen) is accepted', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  const db = freshDb('wv-route-take');
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir, 'take.wav');
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    const id = seedAsset(db, 'take_video', clip);
    const { data } = await callRoute(routes, 'GET:/api/assets/:id/waveform', { id });
    assert.ok(Array.isArray(data.peaks) && data.peaks.length > 0, 'take_video: peaks');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- one decode at a time (security review, 22 Oct: the phone could start a crowd of FFmpegs) ----------

test('sharedPeaks: the same clip asked twice at once shares one decode', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir, 'shared.wav');
    const { sharedPeaks } = await import('../src/media/waveform-peaks.js');
    const [a, b] = await Promise.all([sharedPeaks(clip), sharedPeaks(clip)]);
    assert.strictEqual(a, b, 'one result for both');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sharedPeaks: another clip while one decodes is refused with 429 (open it again in a moment)', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const a = makeSineClip(dir, 'a.wav');
    const b = makeSineClip(dir, 'b.wav');
    const { sharedPeaks } = await import('../src/media/waveform-peaks.js');
    const first = sharedPeaks(a);
    await assert.rejects(() => sharedPeaks(b), (err) => err.status === 429);
    await first;
    assert.ok((await sharedPeaks(b)).peaks.length > 0, 'free again once the first is done');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sharedPeaks: a clip already read is answered from memory; a changed file is read again', async (t) => {
  if (!FFMPEG) t.skip('ffmpeg not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wv-'));
  try {
    ensureDataDirs();
    const clip = makeSineClip(dir, 'cached.wav');
    const { sharedPeaks } = await import('../src/media/waveform-peaks.js');
    const first = await sharedPeaks(clip);
    assert.strictEqual(await sharedPeaks(clip), first, 'from memory');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(clip, later, later);
    assert.notStrictEqual(await sharedPeaks(clip), first, 'read again after the file changed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registerWaveform: a clip whose file is gone gives 404, not an empty waveform', async () => {
  const db = freshDb('wv-route-gone');
  try {
    ensureDataDirs();
    const { registerWaveform } = await import('../src/web/api-waveform.js');
    const { router, routes } = fakeRouter();
    registerWaveform(router, { db });
    const id = seedAsset(db, 'presenter_video', path.join(os.tmpdir(), `asm-no-such-clip-${newId('x')}.mp4`));
    await assert.rejects(() => callRoute(routes, 'GET:/api/assets/:id/waveform', { id }), (err) => err.status === 404);
  } finally {
    db.close();
  }
});

test('clearTakeLeftovers: a waveform file left by a crash is removed when the app starts', async () => {
  ensureDataDirs();
  const { clearTakeLeftovers } = await import('../src/media/take-check.js');
  const left = path.join(paths.tmp, `wv-${newId('pcm')}.raw`);
  const other = path.join(paths.tmp, `other-${newId('x')}.txt`);
  fs.writeFileSync(left, 'x');
  fs.writeFileSync(other, 'x');
  try {
    clearTakeLeftovers();
    assert.ok(!fs.existsSync(left), 'the waveform leftover is gone');
    assert.ok(fs.existsSync(other), 'other files stay');
  } finally {
    fs.rmSync(other, { force: true });
  }
});
