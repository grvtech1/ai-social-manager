// TDD: reels.render job — HyperFrames render, HF loudness finalize, app filing.
// 29 Oct 2026: outside scripts (AI-PopUp-work/reels/breach-v3/hf/) brought in-app as P3/H3.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-render.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion, audioStats } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';
import { paths } from '../src/config.js';

// ---- helpers ---------------------------------------------------------------

/** Run fn inside a real job context so ffmpeg.js assertJobActive() passes. */
function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  const scope = { signal: ctrl.signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

/**
 * Synthetic mono WAV at -14 LUFS (440 Hz sine, loudnorm single-pass to target).
 * This mirrors what the voice pipeline produces before finalize.mjs in production.
 * Note: mono BS.1770 measures the sine about -21 LUFS; loudnorm brings it to -14 LUFS.
 */
async function monoWav(dir, name = 'voice.wav', durationS = 3) {
  const out = path.join(dir, name);
  await runInJob(() =>
    ffmpeg(['-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${durationS}`,
      // Single-pass loudnorm to -14 LUFS: accurate for a constant-level sine signal.
      '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', out], { timeoutMs: 20_000 })
  );
  return out;
}

/** Tiny synthetic 1080×1920 MP4 with mono audio in a stereo container (HF output simulation). */
async function hfRenderMp4(dir, voiceWav, name = 'hf_raw.mp4') {
  const out = path.join(dir, name);
  await runInJob(() =>
    ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=3',
      '-i', voiceWav,
      '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      // Simulate HF: copy mono into both stereo channels at full level (BS.1770 will sum to +3 LU)
      '-af', 'aformat=channel_layouts=mono,pan=stereo|c0=c0|c1=c0',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
      '-shortest', out,
    ], { timeoutMs: 30_000 })
  );
  return out;
}

/**
 * A fake renderer: writes a tiny synthetic MP4 (simulating HF mono output) to
 * <projectDir>/out/render.mp4, then returns its path.
 * voiceWav MUST exist at <projectDir>/assets/vo.wav (standard HF project layout).
 */
async function fakeRenderer(projectDir, { signal: _signal } = {}) {
  const outDir = path.join(projectDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'render.mp4');
  const voiceWav = path.join(projectDir, 'assets', 'vo.wav');
  await hfRenderMp4(path.dirname(outFile), voiceWav, path.basename(outFile));
  return { outFile };
}

/**
 * A fake renderer that immediately rejects with a "not found" error, simulating
 * the case where the npx hyperframes package is not cached.
 */
function missingPackageRenderer() {
  return Promise.reject(new Error('npx: package hyperframes@0.8.210 not found in local cache — run `npx hyperframes@0.8.210 --version` once to cache it'));
}

/**
 * A fake renderer that hangs until its signal is aborted, to test cancellation.
 */
function hangingRenderer(_projectDir, { signal } = {}) {
  return new Promise((_res, rej) => {
    if (signal?.aborted) { rej(signal.reason); return; }
    signal?.addEventListener('abort', () => rej(signal.reason), { once: true });
    // intentionally never resolves
  });
}

/** Build a minimal valid import spec for the job (package comes from a real idea fixture). */
async function minimalSpec(db, settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('agents-explained');
  const pkg = packageFromIdea(idea, settings);
  return {
    package: pkg,
    ttsProvider: 'indicf5-clone',
    assets: [
      { kind: 'tts_voice', name: 'AI clone voice (IndicF5)', origin: 'generated', license: 'IndicF5 MIT', usage_rights: 'owned' },
    ],
    coverAt: 0.5,
    note: 'Test reel import (reels-render.test.js, 29 Oct 2026)',
    how: 'Test run: synthetic HF render + fake renderer',
    costUsd: 0,
  };
}

// ---- loudness tests --------------------------------------------------------

test('finalizeHfAudio: HF mono-in-stereo render reaches -14 ±0.5 LUFS after finalize',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { finalizeHfAudio } = await import('../src/media/hf-loudness.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-loud-'));
    try {
      const voiceWav = await monoWav(dir);
      const rawRender = await hfRenderMp4(dir, voiceWav);
      const outMp4 = path.join(dir, 'finalized.mp4');
      const { lufs } = await runInJob(() => finalizeHfAudio(rawRender, voiceWav, outMp4));
      assert.ok(Math.abs(lufs + 14) <= 0.5, `Expected ~-14 LUFS, got ${lufs} LUFS`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('finalizeHfAudio: silent voice → rejects with hf_loudness error code',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { finalizeHfAudio } = await import('../src/media/hf-loudness.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-silent-'));
    try {
      // Silent mono WAV (effectively -inf LUFS)
      const silentWav = path.join(dir, 'silent.wav');
      const rawRender = path.join(dir, 'raw.mp4');
      await runInJob(async () => {
        await ffmpeg(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=3',
          '-c:a', 'pcm_s16le', silentWav], { timeoutMs: 10_000 });
        await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=3',
          '-i', silentWav, '-map', '0:v', '-map', '1:a',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', rawRender,
        ], { timeoutMs: 30_000 });
      });
      await assert.rejects(
        () => runInJob(() => finalizeHfAudio(rawRender, silentWav, path.join(dir, 'out.mp4'))),
        (err) => {
          assert.ok(err.code === 'hf_loudness' || /LUFS|loudness/i.test(err.message), `unexpected error: ${err.message}`);
          return true;
        }
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ---- job tests (no real HyperFrames) ----------------------------------------

test('reelsRenderJob: happy path — fake renderer → render row filed, version created, QC enqueued, item not published',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-happy-'));
    try {
      // Set up fake HF project: assets/vo.wav is required by fakeRenderer
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');

      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir,
          voiceFile: voiceWav,
          specFile,
          renderer: fakeRenderer,
          log: () => {},
          signal: new AbortController().signal,
          _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
          _snapshotProject: (src) => src,
        })
      );

      // A render row must exist
      const render = db.get('SELECT * FROM renders WHERE id = ?', result.renderId);
      assert.ok(render, 'render row must be filed');
      assert.equal(render.status, 'succeeded');
      assert.ok(render.video_path, 'video_path must be set');
      assert.ok(render.tts_provider, 'tts_provider must be set');

      // A version row must exist
      const version = db.get('SELECT * FROM content_versions WHERE id = ?', result.versionId);
      assert.ok(version, 'version row must be filed');

      // State must be 'rendered' (not 'scripted', not 'published')
      const item = db.get('SELECT state FROM content_items WHERE id = ?', result.contentId);
      assert.equal(item.state, 'rendered');

      // QC job must be enqueued
      const qcJob = db.get(
        "SELECT id FROM jobs WHERE type = 'content.qc' AND json_extract(payload_json, '$.contentId') = ?",
        result.contentId
      );
      assert.ok(qcJob, 'content.qc job must be enqueued');

      // No publish job, no post row (db.get returns null when no row found)
      const pubJob = db.get("SELECT id FROM jobs WHERE type = 'publish.post'");
      assert.ok(!pubJob, 'must not enqueue a publish.post job');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('reelsRenderJob: abort signal aborts the renderer and the job rejects', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-cancel-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    // A minimal WAV placeholder (the renderer hangs; finalize never runs)
    fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
    const spec = await minimalSpec(db, settings);
    const specFile = path.join(dir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));

    const ctrl = new AbortController();
    const scope = { signal: ctrl.signal, active: true, ownsLease: () => true };
    const jobPromise = withJobContext(scope, () =>
      reelsRenderJob({
        db, settings,
        projectDir,
        voiceFile: path.join(projectDir, 'assets', 'vo.wav'),
        specFile,
        renderer: hangingRenderer,
        log: () => {},
        signal: ctrl.signal,
        _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
        _snapshotProject: (src) => src,
      })
    );
    // Abort immediately after starting
    ctrl.abort(Object.assign(new Error('cancelled by test'), { code: 'job_timeout' }));
    await assert.rejects(jobPromise);
    // Nothing must be filed
    assert.equal(db.all('SELECT id FROM renders').length, 0, 'no render filed on cancel');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reelsRenderJob: renderer package not cached → job rejects with clear message, nothing filed', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-miss-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
    const spec = await minimalSpec(db, settings);
    const specFile = path.join(dir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));

    await assert.rejects(
      () => runInJob(() => reelsRenderJob({
        db, settings,
        projectDir,
        voiceFile: path.join(projectDir, 'assets', 'vo.wav'),
        specFile,
        renderer: missingPackageRenderer,
        log: () => {},
        _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
        _snapshotProject: (src) => src,
      })),
      /cache|not found|hyperframes/i,
    );
    assert.equal(db.all('SELECT id FROM renders').length, 0, 'no render filed on renderer failure');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reelsRenderJob: filed item stays in rendered state — not published, no post, no publish.post job',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-nopub-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile, renderer: fakeRenderer, log: () => {},
          _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
          _snapshotProject: (src) => src,
        })
      );

      const item = db.get('SELECT state FROM content_items WHERE id = ?', result.contentId);
      assert.equal(item.state, 'rendered', 'state must be rendered, not published');

      const postRows = db.all('SELECT id FROM posts WHERE content_id = ?', result.contentId);
      assert.equal(postRows.length, 0, 'no post rows must exist');

      const publishJobs = db.all("SELECT id FROM jobs WHERE type = 'publish.post' OR type = 'publish.reconcile'");
      assert.equal(publishJobs.length, 0, 'no publish jobs must be queued');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ── Fix 3: cross-drive filing ─────────────────────────────────────────────────

test('reelsRenderJob: EXDEV on renameSync → falls back to cpSync+rmSync and still files the render',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-exdev-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      // Inject a renameSync that throws EXDEV once, simulating a cross-drive move.
      let renames = 0;
      const _renameSync = (src, dst) => {
        if (++renames === 1) {
          const err = Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
          throw err;
        }
        fs.renameSync(src, dst);
      };

      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile: voiceWav, specFile,
          renderer: fakeRenderer,
          log: () => {},
          _renameSync,
          _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
          _snapshotProject: (src) => src,
        })
      );

      // The fake renameSync MUST have been called (proves injection is wired)
      assert.ok(renames >= 1, '_renameSync injection was not used — EXDEV path was never triggered');

      // Despite EXDEV on the first rename, the render must be filed
      const render = db.get('SELECT * FROM renders WHERE id = ?', result.renderId);
      assert.ok(render, 'render row must exist after EXDEV fallback');
      assert.equal(render.status, 'succeeded');
      assert.ok(fs.existsSync(render.video_path), 'video file must exist at its stored path');

      const item = db.get('SELECT state FROM content_items WHERE id = ?', result.contentId);
      assert.equal(item.state, 'rendered', 'item must reach rendered state');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('reelsRenderJob: filing a new version of an existing content item transitions state back through scripted to rendered',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const { createContentItem } = await import('../src/content/store.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-ver-'));
    try {
      // Pre-create a content item in scripted state
      const existing = createContentItem(db, { title: 'Pre-existing', series: 'Test', pillar: 'tutorial' });
      db.run("UPDATE content_items SET state = 'scripted' WHERE id = ?", existing.id);

      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      // M1 security fix: contentId comes from the job payload (opts), NOT from spec.contentId.
      // spec.contentId would be ignored; pass it as a job option.
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile, renderer: fakeRenderer, log: () => {}, contentId: existing.id,
          _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
          _snapshotProject: (src) => src,
        })
      );
      assert.equal(result.contentId, existing.id, 'must file on the existing item');
      const item = db.get('SELECT state FROM content_items WHERE id = ?', existing.id);
      assert.equal(item.state, 'rendered');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ---------------------------------------------------------------------------
// Item 3: EPERM/EBUSY retry — antivirus/indexer on Windows gives EPERM;
// the job must retry the rename a few times with backoff before falling back
// to copy+verify+delete.
// ---------------------------------------------------------------------------

test('reelsRenderJob: EPERM on renameSync twice → retries then succeeds on 3rd attempt',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-reels-eperm-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      // Inject a renameSync that throws EPERM twice, then succeeds on the 3rd call.
      // RED: current code throws EPERM immediately (only EXDEV is retried).
      // GREEN: retry logic retries EPERM and the 3rd call succeeds.
      let renameAttempts = 0;
      const _renameSync = (src, dst) => {
        renameAttempts += 1;
        if (renameAttempts <= 2) {
          const err = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
          throw err;
        }
        fs.renameSync(src, dst);
      };

      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile: voiceWav, specFile,
          renderer: fakeRenderer,
          log: () => {},
          _renameSync,
          _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
          _snapshotProject: (src) => src,
        })
      );

      assert.ok(renameAttempts >= 3, `_renameSync must be called at least 3 times; called ${renameAttempts}`);
      const render = db.get('SELECT * FROM renders WHERE id = ?', result.renderId);
      assert.ok(render, 'render row must exist after EPERM retry success');
      assert.equal(render.status, 'succeeded', 'render must be succeeded after EPERM retries');
      assert.ok(fs.existsSync(render.video_path), 'video file must exist after retry');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
