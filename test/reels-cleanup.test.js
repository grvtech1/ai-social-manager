// TDD Round 3 Task 1 + Task 2: snapshot cleanup and lstat race guard.
// Task 1: snapDir must be deleted after success, failure, abort, refused snapshot, refused dupe.
// Task 2: snapshotProject must reject when a file changes between pre-copy and post-copy lstat.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-cleanup.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';

// ── helpers ──────────────────────────────────────────────────────────────────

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

async function hfRenderMp4(dir, voiceWav, name = 'hf_raw.mp4') {
  const out = path.join(dir, name);
  await runInJob(() =>
    ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=3',
      '-i', voiceWav,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-af', 'aformat=channel_layouts=mono,pan=stereo|c0=c0|c1=c0',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
      '-shortest', out,
    ], { timeoutMs: 30_000 })
  );
  return out;
}

async function fakeRenderer(projectDir, { signal: _signal } = {}) {
  const outDir = path.join(projectDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'render.mp4');
  const voiceWav = path.join(projectDir, 'assets', 'vo.wav');
  await hfRenderMp4(path.dirname(outFile), voiceWav, path.basename(outFile));
  return { outFile };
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
    coverAt: 0.5, note: 'cleanup test', how: 'synthetic', costUsd: 0,
  };
}

/** Passthrough validator — used by most cleanup tests */
const PASSTHROUGH_VALIDATOR = (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s });

/**
 * Build a minimal project dir for cleanup tests.
 * specFile is INSIDE projectDir so it is captured by snapshotProject.
 * voiceFile is at assets/vo.wav — either a real WAV (needRealWav=true) or a placeholder.
 */
async function buildProject(baseDir, db, settings, { needRealWav = false } = {}) {
  const projectDir = path.join(baseDir, 'proj');
  fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
  const voiceFile = path.join(projectDir, 'assets', 'vo.wav');
  if (needRealWav) {
    await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
  } else {
    fs.writeFileSync(voiceFile, Buffer.alloc(44));
  }
  const spec = await minimalSpec(db, settings);
  const specFile = path.join(projectDir, 'spec.json');
  fs.writeFileSync(specFile, JSON.stringify(spec));
  return { projectDir, voiceFile, specFile };
}

// ── Task 1: T1a — snapDir deleted after render failure ───────────────────────

test('T1a: snapDir is deleted after a render failure (try/finally cleanup)', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-fail-'));
  let snapDirRef = null;
  try {
    const { projectDir, voiceFile, specFile } = await buildProject(baseDir, db, settings);

    // Injectable that creates a real temp dir and records it
    const _snapshotProject = (src) => {
      const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-fail-'));
      fs.cpSync(src, snapDir, { recursive: true, force: false });
      snapDirRef = snapDir;
      return snapDir;
    };

    await assert.rejects(
      () => runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile, specFile,
          renderer: async () => { throw new Error('simulated render failure'); },
          log: () => {},
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject,
        })
      ),
      /simulated render failure/,
    );

    assert.ok(snapDirRef !== null, 'snapshot must have been created before the render failure');
    assert.ok(!fs.existsSync(snapDirRef),
      `snapDir must be deleted after render failure; still exists: ${snapDirRef}`);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
    if (snapDirRef) { try { fs.rmSync(snapDirRef, { recursive: true, force: true }); } catch {} }
  }
});

// ── Task 1: T1b — snapDir deleted after abort ─────────────────────────────────

test('T1b: snapDir is deleted after abort signal (try/finally cleanup)', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-abort-'));
  let snapDirRef = null;
  try {
    const { projectDir, voiceFile, specFile } = await buildProject(baseDir, db, settings);

    const _snapshotProject = (src) => {
      const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-abort-'));
      fs.cpSync(src, snapDir, { recursive: true, force: false });
      snapDirRef = snapDir;
      return snapDir;
    };

    const ctrl = new AbortController();
    const scope = { signal: ctrl.signal, active: true, ownsLease: () => true };

    const jobPromise = withJobContext(scope, () =>
      reelsRenderJob({
        db, settings,
        projectDir, voiceFile, specFile,
        // Hanging renderer: waits until aborted
        renderer: (_dir, { signal: sig }) => new Promise((_res, rej) => {
          if (sig?.aborted) { rej(sig.reason); return; }
          sig?.addEventListener('abort', () => rej(sig.reason), { once: true });
        }),
        signal: ctrl.signal,
        log: () => {},
        _validatePaths: PASSTHROUGH_VALIDATOR,
        _snapshotProject,
      })
    );

    // By the time withJobContext returns, sync code has run: validate, snapshot, spec read.
    // The renderer is now waiting. Abort it now.
    ctrl.abort(Object.assign(new Error('aborted by test'), { code: 'job_timeout' }));
    await assert.rejects(jobPromise);

    assert.ok(snapDirRef !== null, 'snapshot must have been created before abort');
    assert.ok(!fs.existsSync(snapDirRef),
      `snapDir must be deleted after abort; still exists: ${snapDirRef}`);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
    if (snapDirRef) { try { fs.rmSync(snapDirRef, { recursive: true, force: true }); } catch {} }
  }
});

// ── Task 1: T1c — snapDir deleted after success (requires ffmpeg) ─────────────

test('T1c: snapDir is deleted after a successful render (try/finally cleanup)',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-ok-'));
    let snapDirRef = null;
    try {
      const { projectDir, voiceFile, specFile } = await buildProject(baseDir, db, settings, { needRealWav: true });

      const _snapshotProject = (src) => {
        const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-snap-ok-'));
        fs.cpSync(src, snapDir, { recursive: true, force: false });
        snapDirRef = snapDir;
        return snapDir;
      };

      await runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile, specFile,
          renderer: fakeRenderer,
          log: () => {},
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject,
        })
      );

      assert.ok(snapDirRef !== null, 'snapshot must have been created');
      assert.ok(!fs.existsSync(snapDirRef),
        `snapDir must be deleted after success; still exists: ${snapDirRef}`);
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true });
      if (snapDirRef) { try { fs.rmSync(snapDirRef, { recursive: true, force: true }); } catch {} }
    }
  }
);

// ── Task 1: T1d — snapshotProject self-cleans on hardlink rejection ───────────

test('T1d: snapshotProject self-cleans partial copy when hardlink is detected', async () => {
  const { snapshotProject } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-hl-'));
  const destBase = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-dest-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(projectDir, { recursive: true });

    // Plant a regular file first (to let the walk start), then a hardlink
    fs.writeFileSync(path.join(projectDir, 'a.txt'), 'normal file');
    const externalFile = path.join(dir, 'external.txt');
    fs.writeFileSync(externalFile, 'external');
    try {
      fs.linkSync(externalFile, path.join(projectDir, 'b_hardlinked.txt'));
    } catch {
      return; // hardlink creation not available on this FS — skip
    }

    const snapsBefore = fs.readdirSync(destBase);

    // snapshotProject is synchronous — use assert.throws (not assert.rejects)
    assert.throws(
      () => snapshotProject(projectDir, destBase),
      (err) => {
        assert.equal(err.code, 'reels_unsafe_project',
          `expected reels_unsafe_project, got ${err.code}: ${err.message}`);
        return true;
      }
    );

    // snapshotProject must NOT have left any snap directory behind
    const snapsAfter = fs.readdirSync(destBase);
    assert.deepEqual(snapsAfter, snapsBefore,
      `snapshotProject must self-clean on rejection; leftover entries: ${snapsAfter.join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(destBase, { recursive: true, force: true });
  }
});

// ── Task 1: T1e — refused duplicate creates no snapDir ───────────────────────

test('T1e: refused duplicate job (409) does not create a snapDir', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cl-dup-'));
  try {
    const { projectDir, voiceFile, specFile } = await buildProject(baseDir, db, settings);

    // Insert a fake running job for the same resolved projectDir
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at)
       VALUES ('job_already_running', 'reels.render', ?, 'running', 1, 1, 1, ?, ?, ?)`,
      JSON.stringify({ projectDir }), now, now, now
    );

    let snapshotCalled = false;
    const _snapshotProject = () => {
      snapshotCalled = true;
      throw new Error('_snapshotProject must NOT be called before duplicate check passes');
    };

    await assert.rejects(
      () => runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile, specFile,
          renderer: async () => { throw new Error('must not reach renderer'); },
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject,
          jobId: 'job_new',
        })
      ),
      (err) => {
        assert.ok(err.status === 409 || err.code === 'conflict',
          `expected 409/conflict for duplicate, got ${err.code} ${err.status}: ${err.message}`);
        return true;
      }
    );

    assert.ok(!snapshotCalled,
      'snapshotProject must NOT be called when duplicate check fires (duplicate check must run before snapshot)');
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

// ── Task 2: T2 — lstat race guard ────────────────────────────────────────────

// snapshotProject is synchronous — test description updated to match
test('T2: snapshotProject throws when file ino changes between pre-copy and post-copy lstat (TOCTOU)', async () => {
  const { snapshotProject } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-toctou-'));
  const destBase = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-toctou-dest-'));
  try {
    // A flat project with one regular file (no subdirs, so lstat calls are: pre-copy then post-copy)
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'scene.json'), JSON.stringify({ scene: 1 }));

    // Injectable _lstat: on the second call for a file, return different ino (simulating a swap)
    let fileStatCalls = 0;
    const _lstat = (p) => {
      const real = fs.lstatSync(p);
      if (real.isFile()) {
        fileStatCalls++;
        if (fileStatCalls === 2) {
          // Simulate a replaced file: same path, different inode number
          return {
            ino: (real.ino || 0) + 99999,
            dev: real.dev,
            size: real.size,
            nlink: real.nlink,
            isFile: () => true,
            isDirectory: () => false,
            isSymbolicLink: () => false,
          };
        }
      }
      return real;
    };

    // snapshotProject is synchronous — use assert.throws (not assert.rejects)
    assert.throws(
      () => snapshotProject(projectDir, destBase, { _lstat }),
      (err) => {
        assert.equal(err.code, 'reels_unsafe_project',
          `expected reels_unsafe_project for TOCTOU race, got ${err.code}: ${err.message}`);
        assert.ok(/changed|TOCTOU|swap|unsafe/i.test(err.message),
          `error message must describe the race: ${err.message}`);
        return true;
      }
    );

    // snapshotProject must have self-cleaned the partial copy
    const leftover = fs.readdirSync(destBase);
    assert.deepEqual(leftover, [],
      `snapshotProject must self-clean after TOCTOU rejection; leftover: ${leftover.join(', ')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(destBase, { recursive: true, force: true });
  }
});
