// TDD: security fixes for reels-render (H1, M1, M2, M3, L7).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-security.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';

// ── helpers ─────────────────────────────────────────────────────────────────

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
    assets: [
      { kind: 'tts_voice', name: 'AI clone', origin: 'generated', license: 'IndicF5 MIT', usage_rights: 'owned' },
    ],
    coverAt: 0.5,
    note: 'security test',
    how: 'synthetic',
    costUsd: 0,
  };
}

/** Passthrough validator — for tests that only care about non-path behaviour */
const _PASSTHROUGH_VALIDATOR = (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s });

/** Passthrough snapshot — no copy; use projectDir as-is */
const _PASSTHROUGH_SNAP = (src) => src;

async function runHappyPath(extraSpec = {}, jobOpts = {}) {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-sec-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
    const spec = { ...(await minimalSpec(db, settings)), ...extraSpec };
    const specFile = path.join(dir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));
    const result = await runInJob(() =>
      reelsRenderJob({
        db, settings,
        projectDir, voiceFile: voiceWav, specFile,
        renderer: fakeRenderer,
        log: () => {},
        _validatePaths: _PASSTHROUGH_VALIDATOR,
        _snapshotProject: _PASSTHROUGH_SNAP,
        ...jobOpts,
      })
    );
    return { result, db, dir, projectDir, voiceWav, specFile };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// ─── H1: spec.srt path injection ────────────────────────────────────────────

test('H1: spec.srt is ignored — absolute srt path in spec is never accessed or filed',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    // Create a decoy file at an absolute path outside the project
    const decoyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-decoy-'));
    const decoySrt = path.join(decoyDir, 'secrets.srt');
    fs.writeFileSync(decoySrt, 'WEBVTT\n00:00:00.000 --> 00:00:01.000\nstolen!');
    let dir;
    try {
      const { result, db } = await runHappyPath({ srt: decoySrt });
      dir = path.dirname(path.dirname(result.renderId)); // approximate; use db
      const render = db.get('SELECT srt_path FROM renders WHERE id = ?', result.renderId);
      // spec.srt must be completely ignored. Since there is no captions.srt inside
      // projectDir, the filed render's srt_path must be null (not copied from spec.srt).
      assert.equal(render.srt_path, null,
        `spec.srt must be ignored; no captions.srt in projectDir so srt_path must be null; got: ${render.srt_path}`);
    } finally {
      fs.rmSync(decoyDir, { recursive: true, force: true });
      if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
    }
  }
);

test('H1: spec.srt with UNC path is ignored — job succeeds, no UNC path in DB',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    let dir;
    try {
      const { result, db, dir: d } = await runHappyPath({ srt: '\\\\server\\share\\file.srt' });
      dir = d;
      const render = db.get('SELECT srt_path FROM renders WHERE id = ?', result.renderId);
      assert.ok(!render.srt_path?.includes('\\\\'),
        `UNC path must not be stored in srt_path: ${render.srt_path}`);
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('H1: captions.srt placed in projectDir is auto-detected and filed',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-srt-detect-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      // Place captions.srt directly in projectDir (fixed path HF would output)
      const srtFile = path.join(projectDir, 'captions.srt');
      fs.writeFileSync(srtFile, '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile, renderer: fakeRenderer, log: () => {},
          _validatePaths: _PASSTHROUGH_VALIDATOR,
          _snapshotProject: _PASSTHROUGH_SNAP,
        })
      );
      const render = db.get('SELECT srt_path FROM renders WHERE id = ?', result.renderId);
      assert.ok(render.srt_path?.endsWith('captions.srt'),
        `captions.srt must be auto-filed when present in projectDir; got: ${render.srt_path}`);
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ─── M1: contentId from payload only, state guard ───────────────────────────

test('M1: spec.contentId is ignored — contentId comes only from job payload, not spec',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { createContentItem } = await import('../src/content/store.js');
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
      // A decoy item that spec.contentId points at
      const decoy = createContentItem(db, { title: 'Decoy', series: 'Test', pillar: 'tutorial' });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m1-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      // Inject decoy into the spec — must be ignored
      spec.contentId = decoy.id;
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile,
          renderer: fakeRenderer,
          // Do NOT pass contentId in opts — job must create a new item (not use spec.contentId)
          _validatePaths: _PASSTHROUGH_VALIDATOR,
          _snapshotProject: _PASSTHROUGH_SNAP,
        })
      );
      // The result must be on a NEW item, not the decoy
      assert.notEqual(result.contentId, decoy.id,
        'spec.contentId must be ignored; job must not file on the decoy item');
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('M1: approved content item targeted via contentId payload → 409 conflict',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    const { createContentItem } = await import('../src/content/store.js');
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db);
      const item = createContentItem(db, { title: 'Approved', series: 'Test', pillar: 'tutorial' });
      db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", item.id);
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m1-appr-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      await assert.rejects(
        () => runInJob(() =>
          reelsRenderJob({
            db, settings, projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
            renderer: fakeRenderer,
            contentId: item.id,  // passed via payload
            _validatePaths: _PASSTHROUGH_VALIDATOR,
            _snapshotProject: _PASSTHROUGH_SNAP,
          })
        ),
        (err) => {
          assert.ok(err.status === 409 || err.code === 'conflict',
            `expected 409/conflict for approved item, got ${err.code} ${err.status}`);
          return true;
        }
      );
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('M1: scheduled content item targeted via contentId payload → 409 conflict', async () => {
  const { createContentItem } = await import('../src/content/store.js');
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Scheduled', series: 'Test', pillar: 'tutorial' });
  // Force to scheduled state directly (bypass normal state machine for test)
  db.run("INSERT INTO state_transitions (content_id, from_state, to_state, reason, actor, at) VALUES (?, 'idea', 'scripted', '', 'test', datetime('now'))", item.id);
  db.run("UPDATE content_items SET state = 'scheduled' WHERE id = ?", item.id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m1-sched-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
    const spec = await minimalSpec(db, settings);
    const specFile = path.join(dir, 'spec.json');
    fs.writeFileSync(specFile, JSON.stringify(spec));
    await assert.rejects(
      () => runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
          renderer: fakeRenderer,
          contentId: item.id,
          _validatePaths: _PASSTHROUGH_VALIDATOR,
          _snapshotProject: _PASSTHROUGH_SNAP,
        })
      ),
      (err) => {
        assert.ok(err.status === 409 || err.code === 'conflict',
          `expected 409/conflict for scheduled item, got ${err.code} ${err.status}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── M2: forced AI disclosures ───────────────────────────────────────────────

test('M2: syntheticVoice is forced true and isAiGenerated set in stored package — even if spec has false',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      // Explicitly set disclosures to false in spec — the job must override them
      if (spec.package.disclosures) {
        spec.package.disclosures.syntheticVoice = false;
      }
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile, renderer: fakeRenderer, log: () => {},
          _validatePaths: _PASSTHROUGH_VALIDATOR,
          _snapshotProject: _PASSTHROUGH_SNAP,
        })
      );
      // Check the stored package in the content version
      const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', result.versionId);
      const pkg = JSON.parse(version.package_json);
      assert.equal(pkg.disclosures?.syntheticVoice, true,
        `disclosures.syntheticVoice must be true in stored package; got ${pkg.disclosures?.syntheticVoice}`);
      // Instagram isAiGenerated must also be true
      assert.equal(pkg.platforms?.instagram?.isAiGenerated, true,
        `instagram.isAiGenerated must be true; got ${pkg.platforms?.instagram?.isAiGenerated}`);
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ─── M3: TOCTOU — re-validate paths inside the job ──────────────────────────

test('M3: validateReelsPaths is re-called inside reelsRenderJob (injectable _validatePaths called)',
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m3-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      let validateCallCount = 0;
      const _validatePaths = (...args) => {
        validateCallCount++;
        // Immediately throw so we never hit the renderer (we only care about being called)
        throw Object.assign(new Error('test: path re-validation was invoked'), { code: 'test_validate' });
      };

      await assert.rejects(
        () => runInJob(() =>
          reelsRenderJob({
            db, settings,
            projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
            renderer: async () => { throw new Error('should not reach renderer'); },
            _validatePaths,
          })
        ),
        (err) => {
          assert.equal(err.code, 'test_validate',
            `expected test_validate (re-validation inside job), got ${err.code}: ${err.message}`);
          return true;
        }
      );
      assert.ok(validateCallCount >= 1,
        `_validatePaths must be called inside reelsRenderJob; called ${validateCallCount} times`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ─── L7: spec size cap ───────────────────────────────────────────────────────

/** Passthrough validator — for tests that only care about non-path behaviour */
const PASSTHROUGH_VALIDATOR = (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s });

/** Passthrough snapshot — no copy; use projectDir as-is */
const PASSTHROUGH_SNAP = (src) => src;

test('L7: spec file larger than 1 MB → AppError before rendering', async () => {
  const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-l7-'));
  try {
    const projectDir = path.join(dir, 'proj');
    fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
    const specFile = path.join(dir, 'spec.json');
    // Write a spec that is > 1 MB
    fs.writeFileSync(specFile, JSON.stringify({ package: {}, padding: 'x'.repeat(1_100_000) }));
    await assert.rejects(
      () => runInJob(() =>
        reelsRenderJob({
          db, settings,
          projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
          renderer: async () => { throw new Error('should not reach renderer'); },
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject: PASSTHROUGH_SNAP,
        })
      ),
      (err) => {
        assert.ok(/spec|1 MB|too large/i.test(err.message), `expected spec-too-large error, got: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── L7: PHONE_BLOCKED includes /api/reels/render ───────────────────────────

test('L7: PHONE_BLOCKED includes /api/reels/render route', async () => {
  const { phoneBlocked } = await import('../src/web/phone.js');
  assert.ok(phoneBlocked('POST', '/api/reels/render'),
    'POST /api/reels/render must be blocked from the phone');
  // GET (e.g. preflight) should not be blocked by this rule
});

// ─── M2 Round 2: youtube.containsSyntheticMedia must also be forced ──────────

test('M2 R2: youtube.containsSyntheticMedia is forced true in stored package',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2yt-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile,
          renderer: fakeRenderer, log: () => {},
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject: PASSTHROUGH_SNAP,
        })
      );
      const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', result.versionId);
      const pkg = JSON.parse(version.package_json);
      assert.equal(pkg.platforms?.youtube?.containsSyntheticMedia, true,
        `youtube.containsSyntheticMedia must be true; got ${pkg.platforms?.youtube?.containsSyntheticMedia}`);
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ─── M2 Round 3: disclosure text must describe AI animation + cloned voice ───

test('M2 R3: disclosure text says AI animation and cloned voice, NOT "video clips are AI-generated"',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    let dir;
    try {
      const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
      const db = freshDb();
      const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-m2r3-'));
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      const voiceWav = await monoWav(path.join(projectDir, 'assets'), 'vo.wav');
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));
      const result = await runInJob(() =>
        reelsRenderJob({
          db, settings, projectDir, voiceFile: voiceWav, specFile,
          renderer: fakeRenderer, log: () => {},
          _validatePaths: PASSTHROUGH_VALIDATOR,
          _snapshotProject: PASSTHROUGH_SNAP,
        })
      );
      const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', result.versionId);
      const pkg = JSON.parse(version.package_json);

      // Platform flags must still be on
      assert.equal(pkg.platforms?.youtube?.containsSyntheticMedia, true,
        'youtube.containsSyntheticMedia must remain true');
      assert.equal(pkg.platforms?.instagram?.isAiGenerated, true,
        'instagram.isAiGenerated must remain true');

      // Collect all disclosure text
      const ytDesc = pkg.platforms?.youtube?.description ?? '';
      const igCaption = pkg.platforms?.instagram?.caption ?? '';
      const allText = ytDesc + '\n' + igCaption;

      // Must NOT say "video clips are AI-generated" (syntheticVideo text — wrong for HyperFrames)
      assert.ok(!allText.includes('video clips are AI-generated'),
        `disclosure text must not say "video clips are AI-generated" (syntheticVideo text is wrong for HyperFrames); found in: ${allText.slice(0, 300)}`);

      // Must describe AI-animated avatar and synthetic voice (syntheticPresenter + syntheticVoice).
      // aiTwin text ("my real face from an earlier recording") is wrong for Muse/P3 reels — the
      // Muse rig is not the creator's own face, so aiTwin must NOT appear.
      const hasAiAnimation = /AI.{0,30}animated|AI.{0,30}animation/i.test(allText);
      const hasSyntheticVoice = /synthetic.*voice|text-to-speech/i.test(allText);
      assert.ok(!allText.includes('AI twin'),
        `disclosure text must NOT say "AI twin" for Muse reels; got: ${allText.slice(0, 300)}`);
      assert.ok(hasAiAnimation,
        `disclosure text must mention AI-animated avatar (syntheticPresenter text); got: ${allText.slice(0, 300)}`);
      assert.ok(hasSyntheticVoice,
        `disclosure text must mention synthetic/TTS voice (syntheticVoice text); got: ${allText.slice(0, 300)}`);
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ─── F: duplicate job 409 ────────────────────────────────────────────────────

test('F: reelsRenderJob throws 409 conflict when another reels.render job is already running for the same projectDir',
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-f-dup-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      // Insert a fake running job for the same resolved projectDir
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at)
         VALUES ('job_already_running', 'reels.render', ?, 'running', 1, 1, 1, ?, ?, ?)`,
        JSON.stringify({ projectDir }), now, now, now
      );

      await assert.rejects(
        () => runInJob(() =>
          reelsRenderJob({
            db, settings,
            projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
            renderer: async () => { throw new Error('must not reach renderer'); },
            _validatePaths: PASSTHROUGH_VALIDATOR,
            _snapshotProject: PASSTHROUGH_SNAP,
            jobId: 'job_this_one',
          })
        ),
        (err) => {
          assert.ok(err.status === 409 || err.code === 'conflict',
            `expected 409/conflict for duplicate job, got ${err.code} ${err.status}: ${err.message}`);
          return true;
        }
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('F: reelsRenderJob allows a second job when first is already succeeded (not running/queued)',
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const db = freshDb();
    const settings = settingsFor(db);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-f-ok-'));
    try {
      const projectDir = path.join(dir, 'proj');
      fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(projectDir, 'assets', 'vo.wav'), Buffer.alloc(44));
      const spec = await minimalSpec(db, settings);
      const specFile = path.join(dir, 'spec.json');
      fs.writeFileSync(specFile, JSON.stringify(spec));

      // Insert a fake SUCCEEDED job for the same projectDir (not running/queued)
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at)
         VALUES ('job_done', 'reels.render', ?, 'succeeded', 1, 1, 1, ?, ?, ?)`,
        JSON.stringify({ projectDir }), now, now, now
      );

      // Should NOT throw 409 — the job that ran is already finished
      await assert.rejects(
        () => runInJob(() =>
          reelsRenderJob({
            db, settings,
            projectDir, voiceFile: path.join(projectDir, 'assets', 'vo.wav'), specFile,
            renderer: async () => { throw new Error('expected failure after spec validation'); },
            _validatePaths: PASSTHROUGH_VALIDATOR,
            _snapshotProject: PASSTHROUGH_SNAP,
            jobId: 'job_new',
          })
        ),
        (err) => {
          // Should fail for a non-conflict reason (package validation, not duplicate job)
          assert.notEqual(err.code, 'conflict',
            `must NOT reject with conflict for a succeeded job; got ${err.code}: ${err.message}`);
          return true;
        }
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

// ---------------------------------------------------------------------------
// Item 3 (M3 security): disclosureProfile from spec.json is IGNORED — must
// come from the job payload only.  An attacker who writes a tampered spec with
// all-false flags must NOT be able to suppress the AI disclosure.
// ---------------------------------------------------------------------------

test('M3 security: all-false disclosureProfile in spec.json does not suppress disclosure',
  { skip: !ffmpegVersion() && 'FFmpeg not installed' },
  async () => {
    // runHappyPath passes spec.disclosureProfile = all-false but passes no disclosureProfile
    // to the job itself.  After the fix, the job ignores spec.disclosureProfile and uses the
    // hardened default (syntheticPresenter=true).
    const { result, db } = await runHappyPath({
      disclosureProfile: { syntheticPresenter: false, aiTwin: false, syntheticVoice: false, animated: false },
    });
    // The disclosed package is stored in content_versions (the renders table has no package_json column).
    const renderRow = db.get('SELECT version_id FROM renders WHERE id = ?', result.renderId);
    const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', renderRow?.version_id);
    const pkg = JSON.parse(version?.package_json ?? '{}');
    assert.strictEqual(
      pkg.platforms?.youtube?.containsSyntheticMedia,
      true,
      'containsSyntheticMedia must be true regardless of all-false flags in spec.json — disclosureProfile must come from job payload, not spec',
    );
  },
);
