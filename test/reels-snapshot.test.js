// TDD Round 2: snapshot safety (A) and URL check golden test (B).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-snapshot.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';

const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'breach-proj');

// ── test helpers ─────────────────────────────────────────────────────────────

function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  const scope = { signal: ctrl.signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

async function monoWav(dir, name = 'voice.wav', durationS = 3) {
  const out = path.join(dir, name);
  await runInJob(() =>
    ffmpeg(['-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${durationS}`,
      '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', out], { timeoutMs: 20_000 })
  );
  return out;
}

async function minimalSpec(db, settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('agents-explained');
  const pkg = packageFromIdea(idea, settings);
  return {
    package: pkg,
    ttsProvider: 'indicf5-clone',
    assets: [{ kind: 'tts_voice', name: 'AI clone', origin: 'generated', license: 'IndicF5 MIT', usage_rights: 'owned' }],
    coverAt: 0.5, note: 'snapshot test', how: 'synthetic', costUsd: 0,
  };
}

/** Passthrough validator — for tests that only care about non-path behaviour */
const PASSTHROUGH_VALIDATOR = (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s });

/** Passthrough snapshot — no copy; use projectDir as-is */
const PASSTHROUGH_SNAP = (src) => src;

// ─── A: junction inside project ─────────────────────────────────────────────

test('A: junction inside project → refused before render', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-junc-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    // Create a junction (junctions on Windows do not require admin)
    const targetDir = path.join(dir, 'target');
    fs.mkdirSync(targetDir);
    let junctionCreated = false;
    try {
      fs.symlinkSync(targetDir, path.join(projectDir, 'linked'), 'junction');
      junctionCreated = true;
    } catch {
      // Skip: junction creation not available
    }
    if (!junctionCreated) return;

    const voiceFile = path.join(projectDir, 'assets', 'vo.wav');
    fs.writeFileSync(voiceFile, Buffer.alloc(44));
    const spec = await minimalSpec(db, settings);
    const specFile = path.join(projectDir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));

    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings, projectDir, voiceFile, specFile,
        renderer: async () => { throw new Error('must not reach renderer'); },
        _validatePaths: PASSTHROUGH_VALIDATOR,
        // Use real snapshotProject (default) so junction is detected
      })),
      (err) => {
        assert.ok(err.code === 'reels_unsafe_project' || /junction|symlink|unsafe/i.test(err.message),
          `expected unsafe project error for junction, got ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── A: hardlinked file inside project ──────────────────────────────────────

test('A: hardlinked captions.srt → refused before render', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-hl-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    const voiceFile = path.join(projectDir, 'assets', 'vo.wav');
    fs.writeFileSync(voiceFile, Buffer.alloc(44));

    // Create a hardlink: captions.srt is a hardlink to an external file
    const externalSrt = path.join(dir, 'external.srt');
    fs.writeFileSync(externalSrt, '1\n00:00:00,000 --> 00:00:01,000\nhello\n');
    const hardsrt = path.join(projectDir, 'captions.srt');
    try {
      fs.linkSync(externalSrt, hardsrt);
    } catch {
      // Skip: hardlink creation not available (cross-device or permissions)
      return;
    }

    const spec = await minimalSpec(db, settings);
    const specFile = path.join(projectDir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));

    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings, projectDir, voiceFile, specFile,
        renderer: async () => { throw new Error('must not reach renderer'); },
        _validatePaths: PASSTHROUGH_VALIDATOR,
      })),
      (err) => {
        assert.ok(err.code === 'reels_unsafe_project' || /hardlink|unsafe/i.test(err.message),
          `expected hardlink refusal, got ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── A: symlink inside project ───────────────────────────────────────────────

test('A: symlink inside project → refused before render', async () => {
  if (process.platform === 'win32') {
    // Windows symlink creation needs admin or developer mode; skip if not available
    let canSymlink = false;
    const testSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-sym-src-'));
    const testLink = path.join(os.tmpdir(), `asm-sym-test-${Date.now()}`);
    try {
      fs.symlinkSync(testSrc, testLink);
      canSymlink = true;
    } catch { /* no admin */ } finally {
      try { fs.rmSync(testLink, { recursive: true, force: true }); } catch { }
      try { fs.rmSync(testSrc, { recursive: true, force: true }); } catch { }
    }
    if (!canSymlink) return; // skip on Windows without dev mode
  }

  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-sym-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    const voiceFile = path.join(projectDir, 'assets', 'vo.wav');
    fs.writeFileSync(voiceFile, Buffer.alloc(44));

    // Plant a symlink inside the project
    const target = path.join(dir, 'secret');
    fs.writeFileSync(target, 'secret data');
    fs.symlinkSync(target, path.join(projectDir, 'linked-file'));

    const spec = await minimalSpec(db, settings);
    const specFile = path.join(projectDir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));

    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings, projectDir, voiceFile, specFile,
        renderer: async () => { throw new Error('must not reach renderer'); },
        _validatePaths: PASSTHROUGH_VALIDATOR,
      })),
      (err) => {
        assert.ok(err.code === 'reels_unsafe_project' || /symlink|unsafe/i.test(err.message),
          `expected symlink refusal, got ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── A: non-JSON spec — content must not appear in error message ─────────────

test('A: non-JSON spec content does not leak into error message', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-njson-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    const voiceFile = path.join(projectDir, 'assets', 'vo.wav');
    fs.writeFileSync(voiceFile, Buffer.alloc(44));

    // Write a spec that is not valid JSON; it contains a "secret" string
    const SECRET = 'my-very-secret-api-key-12345';
    const specFile = path.join(projectDir, 'spec.json');
    fs.writeFileSync(specFile, `not json at all { ${SECRET} }`);

    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings, projectDir, voiceFile, specFile,
        renderer: async () => { throw new Error('must not reach renderer'); },
        _validatePaths: PASSTHROUGH_VALIDATOR,
        _snapshotProject: PASSTHROUGH_SNAP,
      })),
      (err) => {
        assert.ok(/spec.*json|not valid json/i.test(err.message),
          `error message must mention spec/JSON, got: ${err.message}`);
        assert.ok(!err.message.includes(SECRET),
          `error message must NOT contain spec content: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── A: _validatePaths fail-closed (no default) ──────────────────────────────

test('A: reelsRenderJob throws when no _validatePaths is provided (fail-closed)', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-failclosed-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'spec.json'), '{}');
    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings,
        projectDir, voiceFile: path.join(projectDir, 'v.wav'), specFile: path.join(projectDir, 'spec.json'),
        renderer: async () => { throw new Error('must not reach renderer'); },
        // _validatePaths intentionally omitted
      })),
      (err) => {
        assert.ok(/validator|validate.*path|_validatePaths/i.test(err.message),
          `must fail closed with a validator-missing error, got: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── B: golden test — real breach-v3 project files must PASS URL check ──────

test('B: real breach-v3/hf/proj composition files pass the URL check (golden)', async () => {
  // This test ensures the URL check does not false-positive on the real project.
  // The project contains xmlns="http://www.w3.org/2000/svg" and "$schema": "https://..."
  // which must be allowlisted. Only real fetch positions (src=, href=, url(), fetch() etc.)
  // should be flagged.
  assert.ok(fs.existsSync(FIXTURE_DIR),
    `Fixture dir missing: ${FIXTURE_DIR} — run cp from breach-v3/hf/proj`);

  // Use the exported checkCompositionUrls via runHyperFrames with a fake spawn
  // that exits immediately so we can get past the check.
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const { EventEmitter } = await import('node:events');

  // Fake spawn: exits code 0 immediately; outFile is created separately
  const fakeSpawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const stdout = new EventEmitter(); stdout.setEncoding = () => {};
    const stderr = new EventEmitter(); stderr.setEncoding = () => {};
    Object.assign(child, { stdout, stderr, pid: 99999 });
    child.kill = () => {};
    // Exit 0 after a tick
    setImmediate(() => child.emit('close', 0));
    return child;
  };

  // Create a temp dir that mirrors the fixture structure
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-golden-'));
  try {
    // Copy fixture files to temp dir
    function copyDir(src, dst) {
      fs.mkdirSync(dst, { recursive: true });
      for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name);
        const d = path.join(dst, e.name);
        if (e.isDirectory()) copyDir(s, d);
        else fs.copyFileSync(s, d);
      }
    }
    copyDir(FIXTURE_DIR, tmp);

    // Create the out/ dir with render.mp4 so the check succeeds
    fs.mkdirSync(path.join(tmp, 'out'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'out', 'render.mp4'), Buffer.alloc(100));

    // runHyperFrames should NOT throw reels_http_ref on the real fixture
    // It will throw hf_render_failed (because the fake render.mp4 is invalid) but NOT http_ref
    try {
      await runHyperFrames(tmp, { _spawn: fakeSpawn });
      // If it somehow succeeds (because render.mp4 "exists" even though invalid), that's also OK
    } catch (err) {
      assert.notEqual(err.code, 'reels_http_ref',
        `Real breach-v3 project must NOT be rejected by URL check, but got: ${err.code}: ${err.message}`);
      // hf_render_failed is expected (fake mp4 didn't actually render), that's OK
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ─── B: external src= URL IS flagged ────────────────────────────────────────

test('B: external src= URL in html is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-b-src-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<html><body><img src="https://cdn.example.com/image.png"></body></html>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `src= with external URL must be flagged, got: ${err.code}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── B: xmlns with w3.org URL is NOT flagged ────────────────────────────────

test('B: xmlns="http://www.w3.org/2000/svg" in html is NOT flagged', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const { EventEmitter } = await import('node:events');

  const fakeSpawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const s = new EventEmitter(); s.setEncoding = () => {};
    const e = new EventEmitter(); e.setEncoding = () => {};
    Object.assign(child, { stdout: s, stderr: e, pid: 1 });
    child.kill = () => {};
    setImmediate(() => child.emit('close', 0));
    return child;
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-b-xmlns-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<html><body><svg xmlns="http://www.w3.org/2000/svg"><rect/></svg></body></html>');
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'out', 'render.mp4'), Buffer.alloc(10));
    try {
      await runHyperFrames(dir, { _spawn: fakeSpawn });
    } catch (err) {
      assert.notEqual(err.code, 'reels_http_ref',
        `xmlns with w3.org must NOT be flagged, but got: ${err.code}: ${err.message}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: .svg file with external URL is flagged ─────────────────────────────

test('M5: .svg file containing external src= URL is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-svg-'));
  try {
    fs.writeFileSync(path.join(dir, 'presenter.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://cdn.example.com/sprite.png"/></svg>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `svg with external URL must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: .htm file is scanned ────────────────────────────────────────────────

test('M5: .htm file containing external src= URL is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-htm-'));
  try {
    fs.writeFileSync(path.join(dir, 'slide.htm'),
      '<html><body><img src="https://cdn.example.com/img.jpg"></body></html>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `.htm file must be scanned; got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: unquoted src=https:// is flagged ────────────────────────────────────

test('M5: unquoted src=https:// in HTML is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-unq-'));
  try {
    // HTML5 allows unquoted attribute values; must still be caught
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<html><body><script src=https://cdn.example.com/lib.js></script></body></html>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `unquoted src=https must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: protocol-relative src="//host" is flagged ───────────────────────────

test('M5: protocol-relative src="//cdn.example.com/..." in HTML is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-prel-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<html><body><script src="//cdn.example.com/lib.js"></script></body></html>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `protocol-relative src= must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: static import from https:// is flagged ──────────────────────────────

test('M5: static import...from "https://..." in JS is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-simport-'));
  try {
    fs.writeFileSync(path.join(dir, 'main.js'),
      'import lib from "https://cdn.example.com/lib.js";\nconsole.log(lib);');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `static import from https must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: sendBeacon with https URL is flagged ────────────────────────────────

test('M5: navigator.sendBeacon("https://...") in JS is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-beacon-'));
  try {
    fs.writeFileSync(path.join(dir, 'analytics.js'),
      'navigator.sendBeacon("https://analytics.example.com/collect", JSON.stringify(data));');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `sendBeacon with https URL must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: XMLHttpRequest .open() with https URL is flagged ────────────────────

test('M5: XMLHttpRequest .open("GET", "https://...") in JS is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-xhr-'));
  try {
    fs.writeFileSync(path.join(dir, 'request.js'),
      'const xhr = new XMLHttpRequest();\nxhr.open("GET", "https://api.example.com/data");\nxhr.send();');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `XHR .open with https URL must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M5: WebSocket with wss:// URL is flagged ────────────────────────────────

test('M5: new WebSocket("wss://...") in JS is flagged as reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m5-ws-'));
  try {
    fs.writeFileSync(path.join(dir, 'socket.js'),
      'const ws = new WebSocket("wss://ws.example.com/socket");\nws.onmessage = (e) => console.log(e.data);');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref', `new WebSocket with wss URL must be flagged, got: ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── B: $schema in JSON is NOT flagged ──────────────────────────────────────

test('B: "$schema" key in JSON config is NOT flagged', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const { EventEmitter } = await import('node:events');

  const fakeSpawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const s = new EventEmitter(); s.setEncoding = () => {};
    const e = new EventEmitter(); e.setEncoding = () => {};
    Object.assign(child, { stdout: s, stderr: e, pid: 1 });
    child.kill = () => {};
    setImmediate(() => child.emit('close', 0));
    return child;
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-b-schema-'));
  try {
    fs.writeFileSync(path.join(dir, 'hyperframes.json'),
      JSON.stringify({ '$schema': 'https://hyperframes.heygen.com/schema/hyperframes.json', paths: {} }));
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'out', 'render.mp4'), Buffer.alloc(10));
    try {
      await runHyperFrames(dir, { _spawn: fakeSpawn });
    } catch (err) {
      assert.notEqual(err.code, 'reels_http_ref',
        `$schema must NOT be flagged, but got: ${err.code}: ${err.message}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
