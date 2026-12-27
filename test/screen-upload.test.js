// Integration tests: upload a tiny webm → remuxed mp4 with duration; cursor meta merged; wrong surface → no cursor.
// Boots the real server so all the upload middleware runs end-to-end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 21000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-su-'));
let child;
let token;
let cookie;

// Locate ffmpeg without going through the job-context wrapper.
function findFfmpeg() {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/).find(Boolean) : null;
}

/** Create a small VP8 WebM (black, 15 fps) — small enough to transcode in parallel without exhausting memory. */
function makeTestWebm(outFile, { size = '320x240', seconds = 0.5 } = {}) {
  const ff = findFfmpeg();
  if (!ff) throw new Error('ffmpeg not found on PATH');
  const r = spawnSync(ff, [
    '-y', '-f', 'lavfi', '-i', `color=black:size=${size}:rate=15`,
    '-t', String(seconds),
    '-c:v', 'libvpx', '-b:v', '100k',
    outFile,
  ], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.slice(-300)}`);
}

/** The PC's main screen as the cursor tracker sees it (the same PowerShell bounds), or null. */
function primaryScreen() {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; "$($b.Width) $($b.Height)"'], { encoding: 'utf8', windowsHide: true });
  const [w, h] = String(r.stdout ?? '').trim().split(/\s+/).map(Number);
  return w > 0 && h > 0 ? { w, h } : null;
}
// A test video of the main screen's shape, a quarter of its size (even sides).
const screenShaped = (s) => `${Math.round(s.w / 8) * 2}x${Math.round(s.h / 8) * 2}`;

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const r = await fn(); if (r) return r; } catch { /* not ready */ }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body ?? {}) });
const upload = (q, bytes) => fetch(`${base}/api/assets?${new URLSearchParams(q)}`, { method: 'POST', headers: { 'Content-Type': 'video/webm', 'X-CSRF-Token': token, Cookie: cookie }, body: bytes });

const onWindows = process.platform === 'win32';

test.before(async () => {
  // Skip all tests in this suite if ffmpeg is not available.
  if (!findFfmpeg()) return;
  child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', 'src/server.js'],
    { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir }, stdio: 'ignore' },
  );
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok);
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  const html = await (await get('/')).text();
  token = html.match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    if (token && cookie) await post('/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); } catch { /* Windows may hold it briefly */ }
  }
});

test('webm screen_recording upload → stored as mp4 with a duration', { skip: !findFfmpeg() && 'ffmpeg not found' }, async () => {
  const webmFile = path.join(os.tmpdir(), `test-${Date.now()}.webm`);
  try {
    makeTestWebm(webmFile);
    const bytes = fs.readFileSync(webmFile);
    const res = await upload(
      { kind: 'screen_recording', usage_rights: 'owned', filename: 'test.webm' },
      bytes,
    );
    // Read body once — assert.equal with a template that calls res.text() consumes the body,
    // preventing res.json(). Read first, parse after the assertion.
    const resText = await res.text();
    assert.equal(res.status, 201, `upload failed: ${resText}`);
    const { data: asset } = JSON.parse(resText);
    // Path must be .mp4 after remux
    assert.match(asset.path, /\.mp4$/, `expected .mp4 path, got ${asset.path}`);
    // The file must exist and be a real mp4
    assert.ok(fs.existsSync(asset.path), 'remuxed file must exist');
    // Probe the remuxed file to confirm it has a duration
    const { ffmpegVersion } = await import('../src/media/ffmpeg.js');
    assert.ok(ffmpegVersion(), 'ffmpeg must be available for the probe check');
    const { probe } = await import('../src/media/ffmpeg.js');
    const info = await probe(asset.path);
    const dur = Number(info?.format?.duration);
    assert.ok(dur > 0 && dur < 2, `expected duration 0–2 s, got ${dur}`);
  } finally {
    try { fs.rmSync(webmFile, { force: true }); } catch { /* ignore */ }
  }
});

test(
  'cursor meta merged into meta_json (win32 only)',
  { skip: (!onWindows || !findFfmpeg()) && 'win32 + ffmpeg only' },
  async () => {
    const webmFile = path.join(os.tmpdir(), `test-${Date.now()}.webm`);
    try {
      const screen = primaryScreen();
      assert.ok(screen, 'the main screen size is readable');
      makeTestWebm(webmFile, { size: screenShaped(screen), seconds: 2 });
      await new Promise((r) => setTimeout(r, 100)); // the two programs above stop this process for seconds: see first that the server has closed the idle connection
      const startRes = await post('/api/screen-record/start', {});
      const startText = await startRes.text();
      assert.equal(startRes.status, 200, `start failed: ${startText}`);
      const { data: { trackId } } = JSON.parse(startText);
      const recStart = Date.now();
      // PowerShell needs ~0.5 s to load Windows Forms before its first sample.
      await new Promise((r) => setTimeout(r, 2200));
      const res = await upload(
        { kind: 'screen_recording', usage_rights: 'owned', filename: 'test.webm', track: trackId, rec_start: String(recStart), surface: 'monitor' },
        fs.readFileSync(webmFile),
      );
      const resText = await res.text();
      assert.equal(res.status, 201, `upload failed: ${resText}`);
      const { data: asset } = JSON.parse(resText);
      const cursor = JSON.parse(asset.meta_json || '{}').screen?.cursor;
      assert.ok(cursor, 'a whole-screen recording of the main screen\'s shape keeps the mouse data');
      const [w, h] = screenShaped(screen).split('x').map(Number);
      assert.deepEqual([cursor.w, cursor.h], [w, h], 'sized as the video');
      assert.ok(Array.isArray(cursor.path) && Array.isArray(cursor.clicks));
      for (const [t, x, y] of cursor.path) assert.ok(t >= 0 && t <= 2.1 && x >= 0 && x <= 1 && y >= 0 && y <= 1, 'times inside the video, positions 0–1');
    } finally {
      try { fs.rmSync(webmFile, { force: true }); } catch { /* ignore */ }
    }
  },
);

test(
  'a recording of another shape (a window, another monitor) keeps no mouse data',
  { skip: (!onWindows || !findFfmpeg()) && 'win32 + ffmpeg only' },
  async () => {
    const webmFile = path.join(os.tmpdir(), `test-${Date.now()}.webm`);
    try {
      const screen = primaryScreen();
      // A square video never has a screen's shape.
      assert.ok(screen && Math.abs(screen.w / screen.h - 1) > 0.1);
      makeTestWebm(webmFile, { size: '240x240' });
      const startRes = await post('/api/screen-record/start', {});
      const { data: { trackId } } = await startRes.json();
      const recStart = Date.now();
      await new Promise((r) => setTimeout(r, 600));
      const res = await upload(
        { kind: 'screen_recording', usage_rights: 'owned', filename: 'test.webm', track: trackId, rec_start: String(recStart), surface: 'monitor' },
        fs.readFileSync(webmFile),
      );
      const resText = await res.text();
      assert.equal(res.status, 201, `upload failed: ${resText}`);
      const { data: asset } = JSON.parse(resText);
      assert.ok(!JSON.parse(asset.meta_json || '{}').screen?.cursor, 'no mouse data for a recording of another shape');
    } finally {
      try { fs.rmSync(webmFile, { force: true }); } catch { /* ignore */ }
    }
  },
);

test(
  'a screen recording keeps no scene markers, and is queued for its scan',
  { skip: !findFfmpeg() && 'ffmpeg not found' },
  async () => {
    const webmFile = path.join(os.tmpdir(), `test-${Date.now()}.webm`);
    try {
      makeTestWebm(webmFile);
      const res = await upload({ kind: 'screen_recording', usage_rights: 'owned', filename: 'test.webm', markers: '0.2' }, fs.readFileSync(webmFile));
      const resText = await res.text();
      assert.equal(res.status, 201, `upload failed: ${resText}`);
      const { data: asset } = JSON.parse(resText);
      assert.equal(JSON.parse(asset.meta_json || '{}').markers, undefined, 'markers are for narration and camera clips only');
      const scan = await (await get(`/api/assets/${asset.id}/screen`)).json();
      assert.ok(['queued', 'running', 'done'].includes(scan.data.state), `scan state: ${scan.data.state}`);
    } finally {
      try { fs.rmSync(webmFile, { force: true }); } catch { /* ignore */ }
    }
  },
);

test(
  'wrong surface → no cursor data in meta_json',
  { skip: (!onWindows || !findFfmpeg()) && 'win32 + ffmpeg only' },
  async () => {
    const webmFile = path.join(os.tmpdir(), `test-${Date.now()}.webm`);
    try {
      makeTestWebm(webmFile);
      const startRes = await post('/api/screen-record/start', {});
      assert.equal(startRes.status, 200);
      const { data: { trackId } } = await startRes.json();
      const recStart = Date.now();
      await new Promise((r) => setTimeout(r, 100));
      const bytes = fs.readFileSync(webmFile);
      // Upload with surface=window instead of monitor
      const res = await upload(
        { kind: 'screen_recording', usage_rights: 'owned', filename: 'test.webm', track: trackId, rec_start: String(recStart), surface: 'window' },
        bytes,
      );
      const resText = await res.text();
      assert.equal(res.status, 201, `upload failed: ${resText}`);
      const { data: asset } = JSON.parse(resText);
      const meta = JSON.parse(asset.meta_json || '{}');
      assert.ok(!meta.screen?.cursor, 'no cursor when surface is not monitor');
    } finally {
      try { fs.rmSync(webmFile, { force: true }); } catch { /* ignore */ }
    }
  },
);
