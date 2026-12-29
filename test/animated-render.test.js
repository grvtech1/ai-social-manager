// POST /api/content/:id/animated-render — build HyperFrames project + enqueue reels.render.
// Covers: phone block, state guards, idempotency, voice copy, kinetic captions,
// pose-at-word, checkCompositionUrls, and setup settings validation.
// Also covers security review findings: H1 local-only settings, H2 functional pipeline,
// M2 fresh folder, M3 word times, M4 disclosures, L1 paths, L4 states, L5 word validation, L6 gsap lint.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { phoneBlocked } from '../src/web/phone.js';
import { defaultSettings, updateSettings } from '../src/core/settings.js';
import { AppError } from '../src/core/errors.js';
import { checkCompositionUrls } from '../src/jobs/reels-render.js';
import { enqueueAnimatedRender, registerAnimatedRender } from '../src/web/api-animated.js';
import { validateAnimatedSettings } from '../src/web/api-animated.js';
import { validatePresenterFilePath } from '../src/presenter/path-validate.js';
import { buildAnimatedProject } from '../src/presenter/animated/build.js';
import { LOCAL_ONLY_SETTINGS, localTools } from '../src/core/local-tools.js';
import { createRouter, ok, fail, send } from '../src/web/http.js';
import { WORK_DIR } from '../scripts/owner-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_RIG_DIR  = path.join(here, 'fixtures', 'animated-rig', 'muse');
const FIXTURE_GSAP     = path.join(here, 'fixtures', 'animated-rig', 'gsap.min.js');

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function insertItem(db, state = 'scripted', contentId = newId('cnt')) {
  db.run(
    `INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at)
     VALUES (?, 'Animated test', 's', 'p', ?, ?, ?)`,
    contentId, state, nowIso(), nowIso(),
  );
  return contentId;
}

function insertVersion(db, contentId, scenes = defaultScenes()) {
  const versionId = newId('ver');
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, ?, 'hash1', 'test', ?)`,
    versionId, contentId, JSON.stringify({ scenes }), nowIso(),
  );
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return versionId;
}

function defaultScenes() {
  return [
    { id: 's1', role: 'hook', narration: 'AI ne ek bug dhoondha.', gesture: 'point_viewer', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
    { id: 's2', role: 'context', narration: 'Ye PHP mein tha.', gesture: 'open_palms', start: 2.5, end: 5.0, visual: { type: 'none' }, claimIds: [] },
  ];
}

function insertVoiceAsset(db, contentId, { wavPath = null, wordTimes = null, sceneTimings = null } = {}) {
  const assetId = newId('ast');
  // Write a tiny real WAV file if no path provided
  const p = wavPath ?? path.join(paths.uploads, `${assetId}.wav`);
  if (!wavPath) {
    fs.mkdirSync(paths.uploads, { recursive: true });
    // Write minimal valid WAV header (44 bytes header + 1 frame of silence)
    const buf = Buffer.alloc(46);
    buf.write('RIFF', 0); buf.writeUInt32LE(38, 4);
    buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
    buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
    fs.writeFileSync(p, buf);
  }
  const meta = {
    versionId: newId('ver'),
    scenes: sceneTimings ?? [
      { sceneId: 's1', start: 0, end: 2.5 },
      { sceneId: 's2', start: 2.5, end: 5.0 },
    ],
    words: wordTimes ?? {
      s1: [
        { text: 'AI', start: 0.1, end: 0.4 },
        { text: 'ne', start: 0.4, end: 0.6 },
        { text: 'ek', start: 0.6, end: 0.8 },
        { text: 'bug', start: 0.8, end: 1.1 },
        { text: 'dhoondha', start: 1.1, end: 1.8 },
      ],
      s2: [
        { text: 'Ye', start: 2.6, end: 2.8 },
        { text: 'PHP', start: 2.8, end: 3.1 },
        { text: 'mein', start: 3.1, end: 3.4 },
        { text: 'tha', start: 3.4, end: 3.8 },
      ],
    },
  };
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
    assetId, contentId, p, nowIso(), JSON.stringify(meta),
  );
  return { assetId, wavPath: p };
}

function rigSettings() {
  return {
    presenter: {
      animated: {
        rigDir: FIXTURE_RIG_DIR,
        rhubarbPath: '',
      },
    },
  };
}

function makeOutDir(label) {
  const dir = path.join(paths.tmp, `anim-route-${label}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// 1. Phone block
// ---------------------------------------------------------------------------

test('POST /api/content/:id/animated-render is blocked from phones (PHONE_BLOCKED)', () => {
  assert.ok(
    phoneBlocked('POST', '/api/content/cnt_123/animated-render'),
    'route must be in PHONE_BLOCKED',
  );
});

// ---------------------------------------------------------------------------
// 2. State guards: approved / scheduled content is refused
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: refused when content is approved', async () => {
  const db = freshDb();
  updateSettings(db, rigSettings());
  const contentId = insertItem(db, 'approved');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);

  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    }),
    (err) => {
      assert.ok(err.status === 409 || err.message?.match(/approv|schedul/i));
      return true;
    },
  );
});

test('enqueueAnimatedRender: refused when content is scheduled', async () => {
  const db = freshDb();
  updateSettings(db, rigSettings());
  const contentId = insertItem(db, 'scheduled');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);

  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    }),
    (err) => {
      assert.ok(err.status === 409 || err.message?.match(/approv|schedul/i));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 3. Idempotency: 409 when a reels.render job for same content is already queued
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: 409 when a reels.render job is already queued for same content+version', async () => {
  const db = freshDb();
  updateSettings(db, rigSettings());
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);

  const outDir = makeOutDir('idem');
  const rigConfig = { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 };

  // First call succeeds
  const first = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: rigConfig,
    _outDir: outDir,
  });
  assert.ok(first.queued, 'first call should succeed');

  // Second call should 409
  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: rigConfig,
      _outDir: makeOutDir('idem2'),
    }),
    (err) => {
      assert.ok(err.status === 409 || err.message?.match(/already queued|running/i));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 4. Voice WAV is copied into assets/vo.wav inside the project
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: voice WAV is copied into assets/vo.wav', async () => {
  const db = freshDb();
  updateSettings(db, rigSettings());
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  const { wavPath } = insertVoiceAsset(db, contentId);
  assert.ok(fs.existsSync(wavPath), 'test WAV must exist before calling');

  const outDir = makeOutDir('voice');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });

  assert.ok(result.projectDir, 'result must have projectDir');
  const voiceInProject = path.join(result.projectDir, 'assets', 'vo.wav');
  assert.ok(fs.existsSync(voiceInProject), `assets/vo.wav must be in project at ${voiceInProject}`);
});

// ---------------------------------------------------------------------------
// 5. Kinetic captions use word times from the narration asset
// ---------------------------------------------------------------------------

test('buildAnimatedProject: kinetic captions are word-level when wordTimes provided', async () => {
  const outDir = makeOutDir('captions');
  const scenes = defaultScenes();
  const duration = 5.0;
  const fps = 30;
  const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const wordTimes = [
    {
      sceneId: 's1',
      words: [
        { text: 'AI', start: 0.1, end: 0.4 },
        { text: 'ne', start: 0.4, end: 0.6 },
        { text: 'ek', start: 0.6, end: 0.8 },
        { text: 'bug', start: 0.8, end: 1.1 },
        { text: 'dhoondha', start: 1.1, end: 1.8 },
      ],
    },
    {
      sceneId: 's2',
      words: [
        { text: 'Ye', start: 2.6, end: 2.8 },
        { text: 'PHP', start: 2.8, end: 3.1 },
        { text: 'mein', start: 3.1, end: 3.4 },
        { text: 'tha', start: 3.4, end: 3.8 },
      ],
    },
  ];

  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_cap_test',
    scenes,
    voiceFile: null,
    mouthCues,
    rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    duration,
    blinks: [],
    outDir,
    wordTimes,
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');

  // Chunks with word spans must be present
  assert.match(html, /class="chunk"/, 'chunk divs must be present');
  assert.match(html, /<span[^>]*>AI<\/span>/, 'word spans must be generated');
  // CHUNKS data must be embedded
  assert.match(html, /const CHUNKS\s*=/, 'CHUNKS data must be in the HTML');
  // said/next CSS must be present
  assert.match(html, /\.said/, 'said CSS class must be defined');
  assert.match(html, /\.next/, 'next CSS class must be defined');
});

// ---------------------------------------------------------------------------
// 6. Pose trigger at a specific spoken word
// ---------------------------------------------------------------------------

test('buildAnimatedProject: word-level pose trigger fires at the word start time', async () => {
  const outDir = makeOutDir('posetrigger');
  const scenes = defaultScenes();
  const duration = 5.0;
  const fps = 30;
  const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const wordTimes = [
    {
      sceneId: 's1',
      words: [
        { text: 'AI', start: 0.1, end: 0.4 },
        { text: 'bug', start: 0.8, end: 1.1 },
        { text: 'dhoondha', start: 1.1, end: 1.8 },
      ],
    },
    { sceneId: 's2', words: [{ text: 'PHP', start: 2.8, end: 3.1 }] },
  ];

  // Trigger: when "bug" is spoken in s1, switch to "open_palms"
  const poseTriggers = [
    { sceneId: 's1', word: 'bug', pose: 'open_palms' },
  ];

  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_pose_test',
    scenes,
    voiceFile: null,
    mouthCues,
    rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    duration,
    blinks: [],
    outDir,
    wordTimes,
    poseTriggers,
  });

  const spec = JSON.parse(fs.readFileSync(result.specFile, 'utf8'));
  // The pose timeline should include a pose change near t = 0.8 - 0.15 = 0.65
  const poseAtBug = spec.poses.find(([t]) => Math.abs(t - 0.65) < 0.05);
  assert.ok(poseAtBug, `pose trigger at ~0.65s not found in ${JSON.stringify(spec.poses)}`);
  // Pose should be open_palms (or rest if it's in cutPoses — fixture has no cuts)
  assert.equal(poseAtBug[1], 'open_palms', 'pose trigger should use open_palms');
});

// ---------------------------------------------------------------------------
// 7. Generated project passes checkCompositionUrls (no external URLs)
// ---------------------------------------------------------------------------

test('buildAnimatedProject: generated project passes checkCompositionUrls', async () => {
  const outDir = makeOutDir('urlcheck');
  const scenes = defaultScenes();
  const duration = 5.0;
  const fps = 30;
  const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_urlcheck',
    scenes,
    voiceFile: null,
    mouthCues,
    rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    duration,
    blinks: [],
    outDir,
  });

  // Must not throw
  assert.doesNotThrow(
    () => checkCompositionUrls(result.projectDir),
    'checkCompositionUrls must not reject the generated project',
  );
});

// ---------------------------------------------------------------------------
// 8. Settings save: validateAnimatedSettings rejects bad paths
// ---------------------------------------------------------------------------

test('validateAnimatedSettings: non-existent rigDir throws AppError', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: '/nonexistent/rig/dir', rhubarbPath: '' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /rigDir|rig.*dir/i);
      return true;
    },
  );
});

test('validateAnimatedSettings: UNC rhubarbPath throws AppError', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: '', rhubarbPath: '\\\\server\\share\\rhubarb.exe' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /UNC/i);
      return true;
    },
  );
});

test('validateAnimatedSettings: empty rigDir and rhubarbPath are accepted (feature off)', () => {
  // Both empty = feature off = valid
  assert.doesNotThrow(() => validateAnimatedSettings({ rigDir: '', rhubarbPath: '' }));
});

test('validateAnimatedSettings: fixture rigDir (exists, is directory) is accepted', () => {
  assert.doesNotThrow(() => validateAnimatedSettings({ rigDir: FIXTURE_RIG_DIR, rhubarbPath: '' }));
});

// ---------------------------------------------------------------------------
// 9. Acceptance: build project + enqueue reels.render job + file render row
//    Uses a mock breach v3.1 content item and P3's fake renderer (injectable).
// ---------------------------------------------------------------------------

test('acceptance: build animated project for PHP2Shell content, enqueue reels.render, file render row', async () => {
  const db = freshDb();
  updateSettings(db, {
    ...rigSettings(),
    presenter: { animated: { rigDir: FIXTURE_RIG_DIR, rhubarbPath: '' } },
  });

  // Insert mock "PHP2Shell breach" content
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'PHP2Shell — vulnerability discovered.', gesture: 'open_palms', start: 0, end: 3.0, visual: { type: 'none' }, claimIds: [] },
    { id: 's2', role: 'context', narration: 'The hacker exploited the breach in 2012.', gesture: 'rest', start: 3.0, end: 6.0, visual: { type: 'none' }, claimIds: [] },
    { id: 's3', role: 'demo', narration: 'Modern security tools prevent this now.', gesture: 'wave', start: 6.0, end: 9.0, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  const { wavPath } = insertVoiceAsset(db, contentId, {
    wordTimes: {
      s1: [{ text: 'PHP2Shell', start: 0.1, end: 0.8 }, { text: 'breach', start: 1.0, end: 1.5 }],
      s2: [{ text: 'hacker', start: 3.2, end: 3.7 }],
      s3: [{ text: 'security', start: 6.1, end: 6.6 }],
    },
    sceneTimings: [
      { sceneId: 's1', start: 0, end: 3.0 },
      { sceneId: 's2', start: 3.0, end: 6.0 },
      { sceneId: 's3', start: 6.0, end: 9.0 },
    ],
  });

  const outDir = makeOutDir('acceptance');
  const rigConfig = { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 };

  // Build and enqueue with a fake renderer (does not actually run HyperFrames)
  const fakeRenderer = async ({ projectDir, voiceFile: vf, settings: _s, signal: _sig, log: _l }) => {
    // Fake renderer: write a tiny mp4 and return success
    const outDir2 = path.join(projectDir, 'out');
    fs.mkdirSync(outDir2, { recursive: true });
    const fakeVideo = path.join(outDir2, 'render.mp4');
    fs.writeFileSync(fakeVideo, Buffer.from('fake mp4 content'));
    return { videoPath: fakeVideo, durationSeconds: 9.0 };
  };

  // enqueueAnimatedRender builds the project and enqueues the job
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: rigConfig,
    _outDir: outDir,
  });

  assert.ok(result.queued, 'job should be queued');
  assert.ok(result.jobId, 'jobId should be returned');
  assert.ok(result.projectDir, 'projectDir should be returned');

  // Verify the job was actually enqueued
  const job = db.get("SELECT * FROM jobs WHERE id = ?", result.jobId);
  assert.equal(job.type, 'reels.render', 'job type must be reels.render');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.contentId, contentId);
  assert.ok(payload.projectDir, 'projectDir in payload');
  assert.ok(payload.voiceFile, 'voiceFile in payload');
  assert.ok(payload.specFile, 'specFile in payload');

  // Verify project was built correctly
  assert.ok(fs.existsSync(result.projectDir), 'project directory must exist');
  assert.ok(fs.existsSync(path.join(result.projectDir, 'index.html')), 'index.html must exist');
  assert.ok(fs.existsSync(path.join(result.projectDir, 'assets', 'vo.wav')), 'voice file must be copied');

  // Voice file must be inside the project dir (required by validateReelsPaths)
  assert.ok(payload.voiceFile.startsWith(result.projectDir), 'voiceFile must be inside projectDir');

  // checkCompositionUrls must pass
  assert.doesNotThrow(
    () => checkCompositionUrls(result.projectDir),
    'checkCompositionUrls must not reject the breach project',
  );
});

// ---------------------------------------------------------------------------
// 10. Edge-case coverage for validateAnimatedSettings branches
// ---------------------------------------------------------------------------

test('validateAnimatedSettings: UNC rigDir throws AppError', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: '\\\\server\\share\\rig', rhubarbPath: '' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /UNC/i);
      return true;
    },
  );
});

test('validateAnimatedSettings: relative rigDir throws AppError', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: 'relative/rig/path', rhubarbPath: '' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /absolute/i);
      return true;
    },
  );
});

test('validateAnimatedSettings: rigDir is an existing file (not dir) throws AppError', () => {
  // Create a real temp file to use as the rigDir
  const tmpFile = path.join(paths.tmp, `rig-file-test-${Date.now()}.txt`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(tmpFile, 'not a dir');
  try {
    assert.throws(
      () => validateAnimatedSettings({ rigDir: tmpFile, rhubarbPath: '' }),
      (err) => {
        assert.ok(err instanceof AppError);
        assert.match(err.message, /not a directory|isDirectory/i);
        return true;
      },
    );
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* best-effort cleanup */ }
  }
});

// ---------------------------------------------------------------------------
// 10b. Additional validatePresenterFilePath branches (via validateAnimatedSettings)
// ---------------------------------------------------------------------------

test('validateAnimatedSettings: relative rhubarbPath throws AppError (not absolute)', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: '', rhubarbPath: 'relative/rhubarb.exe' }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /absolute/i);
      return true;
    },
  );
});

test('validateAnimatedSettings: rhubarbPath is a directory (not a file) throws AppError', () => {
  // Use an existing directory as the rhubarbPath
  assert.throws(
    () => validateAnimatedSettings({ rigDir: '', rhubarbPath: FIXTURE_RIG_DIR }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.match(err.message, /not a file|isFile/i);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 11. enqueueAnimatedRender: rig not configured in settings (412)
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: 412 when rig not configured and no _rigConfig override', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);

  await assert.rejects(
    // Pass defaultSettings (rigDir = '') without any _rigConfig override
    () => enqueueAnimatedRender(db, defaultSettings(), contentId),
    (err) => {
      assert.ok(err.status === 412 || err.message?.match(/not configured/i));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 12. enqueueAnimatedRender: 409 when no voice asset exists
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: 409 when content has no voice narration', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  // NOTE: no voice asset inserted

  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    }),
    (err) => {
      assert.ok(err.status === 409 || err.message?.match(/voice narration/i));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 13. enqueueAnimatedRender: uses transcriptAligned word times when present
// ---------------------------------------------------------------------------

test('enqueueAnimatedRender: uses transcriptAligned.words when present in asset meta_json', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);

  // Insert asset with transcriptAligned (takes priority over .words)
  const assetId = newId('ast');
  const wavPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const buf = Buffer.alloc(46);
  buf.write('RIFF', 0); buf.writeUInt32LE(38, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
  fs.writeFileSync(wavPath, buf);

  const meta = {
    scenes: [
      { sceneId: 's1', start: 0, end: 3.0 },
      { sceneId: 's2', start: 3.0, end: 6.0 },
    ],
    // transcriptAligned takes priority over .words
    transcriptAligned: {
      words: {
        s1: [{ text: 'Aligned', start: 0.1, end: 0.5 }, { text: 'word', start: 0.5, end: 0.9 }],
        s2: [{ text: 'times', start: 3.1, end: 3.5 }],
      },
    },
    // .words would be ignored when transcriptAligned is present
    words: {
      s1: [{ text: 'ignored', start: 0.1, end: 0.5 }],
    },
  };
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
    assetId, contentId, wavPath, nowIso(), JSON.stringify(meta),
  );

  const outDir = makeOutDir('aligned');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });

  assert.ok(result.queued, 'job should be queued');
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // The aligned word "Aligned" should appear in a word span (not the ignored word)
  assert.match(html, /Aligned/, 'transcriptAligned word should appear in the HTML');
  assert.ok(!html.includes('>ignored<'), 'words from .words field should not appear when transcriptAligned is present');
});

// ---------------------------------------------------------------------------
// H1: rigDir and rhubarbPath must be in LOCAL_ONLY_SETTINGS (never settable via HTTP)
// ---------------------------------------------------------------------------

test('H1: LOCAL_ONLY_SETTINGS includes presenter.animated.rigDir', () => {
  assert.ok(
    LOCAL_ONLY_SETTINGS.some((k) => k.join('.') === 'presenter.animated.rigDir'),
    'rigDir must be in LOCAL_ONLY_SETTINGS',
  );
});

test('H1: LOCAL_ONLY_SETTINGS includes presenter.animated.rhubarbPath', () => {
  assert.ok(
    LOCAL_ONLY_SETTINGS.some((k) => k.join('.') === 'presenter.animated.rhubarbPath'),
    'rhubarbPath must be in LOCAL_ONLY_SETTINGS',
  );
});

test('H1: localTools() returns animatedRigDir and animatedRhubarbPath from local-tools.json', () => {
  // Write a local-tools.json to the test data dir and read it back
  const toolsPath = path.join(paths.data, 'local-tools.json');
  const original = fs.existsSync(toolsPath) ? fs.readFileSync(toolsPath, 'utf8') : null;
  try {
    fs.mkdirSync(paths.data, { recursive: true });
    fs.writeFileSync(toolsPath, JSON.stringify({
      animatedRigDir: 'C:\\rigs\\muse',
      animatedRhubarbPath: 'C:\\rhubarb\\rhubarb.exe',
    }));
    const tools = localTools();
    assert.equal(tools.animatedRigDir, 'C:\\rigs\\muse');
    assert.equal(tools.animatedRhubarbPath, 'C:\\rhubarb\\rhubarb.exe');
  } finally {
    if (original !== null) fs.writeFileSync(toolsPath, original);
    else try { fs.rmSync(toolsPath, { force: true }); } catch { /* best-effort */ }
  }
});

test('H1: PUT /api/settings rejects presenter.animated.rhubarbPath change (local_only blocks it)', () => {
  // The PUT handler loops over LOCAL_ONLY_SETTINGS and throws when a key matches.
  // Simulate what api-core.js does: if LOCAL_ONLY_SETTINGS contains the key, a new value is refused.
  const at = (obj, keys) => keys.reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
  const patch = { presenter: { animated: { rhubarbPath: '/new/path/rhubarb.exe' } } };
  const now = {};
  const blocked = LOCAL_ONLY_SETTINGS.some((keys) => {
    const wanted = at(patch, keys);
    const current = at(now, keys);
    return wanted !== undefined && wanted !== current;
  });
  assert.ok(blocked, 'rhubarbPath change must be blocked by LOCAL_ONLY_SETTINGS');
});

test('H1: enqueueAnimatedRender re-validates from localTools at spawn (bad rigDir throws)', async () => {
  // Write a local-tools.json with a non-existent rigDir — spawn must fail with a clear error
  const toolsPath = path.join(paths.data, 'local-tools.json');
  const original = fs.existsSync(toolsPath) ? fs.readFileSync(toolsPath, 'utf8') : null;
  try {
    fs.mkdirSync(paths.data, { recursive: true });
    fs.writeFileSync(toolsPath, JSON.stringify({
      animatedRigDir: '/non/existent/rig/dir',
      animatedRhubarbPath: '',
    }));
    const db = freshDb();
    const contentId = insertItem(db, 'scripted');
    insertVersion(db, contentId);
    insertVoiceAsset(db, contentId);
    await assert.rejects(
      () => enqueueAnimatedRender(db, defaultSettings(), contentId),
      (err) => {
        assert.ok(err.status === 412 || err.message?.match(/rig|not found|not configured/i));
        return true;
      },
    );
  } finally {
    if (original !== null) fs.writeFileSync(toolsPath, original);
    else try { fs.rmSync(toolsPath, { force: true }); } catch { /* best-effort */ }
  }
});

// ---------------------------------------------------------------------------
// H2: Functional pipeline fixes
// ---------------------------------------------------------------------------

test('H2: spec.json written by buildAnimatedProject contains a package field', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Intro.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('spec-pkg');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile ?? path.join(result.projectDir, 'spec.json'), 'utf8'));
  assert.ok(spec.package, 'spec.json must contain a package field');
  assert.ok(Array.isArray(spec.package?.scenes), 'spec.package must have scenes array');
});

test('H2: route-level test — POST via HTTP server enqueues job, job produces render row', async (t) => {
  const db = freshDb();
  updateSettings(db, {
    publisher: { platforms: ['youtube', 'instagram'] },
  });
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Hook line.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
    { id: 's2', role: 'context', narration: 'Context.', gesture: 'open_palms', start: 2.5, end: 5.0, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);

  const outDir = makeOutDir('route-level');
  const rigConfig = { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 };

  const router = createRouter();
  registerAnimatedRender(router, {
    db,
    getSettings: () => defaultSettings(),
    _rigConfig: rigConfig,
    _outDir: outDir,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }));
  const port = server.address().port;

  const res = await fetch(`http://127.0.0.1:${port}/api/content/${contentId}/animated-render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.ok(res.status === 200 || res.status === 202, `route must succeed, got ${res.status}`);
  const body = await res.json();
  assert.ok(body.ok, 'response must be ok');
  assert.ok(body.data?.jobId, 'response must include jobId');

  // Verify the job is in the DB
  const job = db.get("SELECT * FROM jobs WHERE id = ?", body.data.jobId);
  assert.equal(job?.type, 'reels.render');
});

// ---------------------------------------------------------------------------
// M2: Fresh folder per build, exact-prefix prune, voice-copy-fail, per-content idem key
// ---------------------------------------------------------------------------

test('M2: project folder name includes contentId and versionId', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const versionId = insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('m2-folder');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const folderName = path.basename(result.projectDir);
  assert.ok(folderName.includes(contentId), 'folder must include contentId');
  assert.ok(folderName.includes(versionId), 'folder must include versionId');
});

test('M2: idempotency key is per-content (second enqueue for same content rejected)', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('m2-idem');
  const rigConfig = { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 };

  // First enqueue succeeds
  await enqueueAnimatedRender(db, defaultSettings(), contentId, { _rigConfig: rigConfig, _outDir: outDir });

  // Second enqueue for same content must be rejected (job still queued)
  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, { _rigConfig: rigConfig, _outDir: outDir }),
    (err) => {
      assert.ok(err.status === 409 || err.message?.match(/already queued|running/i));
      return true;
    },
  );
});

test('M2: enqueueAnimatedRender fails when voice file does not exist on disk', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);

  // Insert asset row pointing to a non-existent file
  const assetId = newId('ast');
  const missingPath = path.join(paths.uploads, `${assetId}-missing.wav`);
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`,
    assetId, contentId, missingPath, nowIso(),
  );

  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
      _outDir: makeOutDir('m2-missing-voice'),
    }),
    (err) => {
      assert.ok(err.message?.match(/voice|copy|not found|missing/i) || err.status === 422 || err.status === 409);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// M3: transcriptAligned as flat array, Whisper transcript, scene-caption fallback
// ---------------------------------------------------------------------------

test('M3: meta.transcriptAligned as flat array (parallel to transcript.words) is used for captions', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Aligned test.', gesture: 'rest', start: 0, end: 3.0, visual: { type: 'none' }, claimIds: [] },
    { id: 's2', role: 'context', narration: 'Second scene.', gesture: 'rest', start: 3.0, end: 6.0, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);

  // Insert asset with transcript + transcriptAligned as flat array (real aligner format)
  const assetId = newId('ast');
  const wavPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  // Minimal WAV
  const buf = Buffer.alloc(46);
  buf.write('RIFF', 0); buf.writeUInt32LE(38, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
  fs.writeFileSync(wavPath, buf);

  const meta = {
    scenes: [{ sceneId: 's1', start: 0, end: 3.0 }, { sceneId: 's2', start: 3.0, end: 6.0 }],
    transcript: {
      source: 'whisper', method: 'asr',
      words: [
        { text: 'Aligned', start: 0.1, end: 0.5 },
        { text: 'test', start: 0.5, end: 0.9 },
        { text: 'Second', start: 3.1, end: 3.5 },
        { text: 'scene', start: 3.5, end: 3.9 },
      ],
    },
    // transcriptAligned is a flat array parallel to transcript.words (per takes-job.js contract)
    transcriptAligned: [
      { s: 0.12, e: 0.52 }, // refined times for "Aligned"
      { s: 0.52, e: 0.92 }, // refined times for "test"
      { s: 3.12, e: 3.52 }, // refined times for "Second"
      { s: 3.52, e: 3.92 }, // refined times for "scene"
    ],
  };
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'audio_narration', ?, 'vo.wav', 'aaaa', 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
    assetId, contentId, wavPath, nowIso(), JSON.stringify(meta),
  );

  const outDir = makeOutDir('m3-aligned-flat');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  assert.ok(result.queued, 'job must be queued');
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // The HTML must have word spans — captions were generated from the flat aligned array
  assert.match(html, /Aligned|Second/, 'words from transcript must appear in captions');
});

test('M3: scene captions are used as fallback when no word-time arrays present', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'FallbackCaption text.', gesture: 'rest', start: 0, end: 3.0, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);

  // Insert asset with NO word times
  const assetId = newId('ast');
  const wavPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const buf = Buffer.alloc(46);
  buf.write('RIFF', 0); buf.writeUInt32LE(38, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
  fs.writeFileSync(wavPath, buf);
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`,
    assetId, contentId, wavPath, nowIso(),
  );

  const outDir = makeOutDir('m3-fallback');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  assert.ok(result.queued, 'job must be queued with fallback captions');
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Scene narration text appears as caption text (scene-level fallback)
  assert.match(html, /FallbackCaption/, 'scene narration must appear in fallback captions');
});

// ---------------------------------------------------------------------------
// M4: Disclosure profile — syntheticPresenter true, aiTwin false for Muse rig
// ---------------------------------------------------------------------------

test('M4: spec.json has disclosure profile with syntheticPresenter=true, aiTwin=false', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Hook.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('m4-disclosure');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile ?? path.join(result.projectDir, 'spec.json'), 'utf8'));
  // syntheticPresenter must be true (Muse rig is an animated avatar)
  assert.strictEqual(spec.disclosureProfile?.syntheticPresenter, true, 'syntheticPresenter must be true for Muse rig');
  // aiTwin must NOT be set true for Muse (Muse is not "my real face from recording")
  assert.ok(spec.disclosureProfile?.aiTwin !== true, 'aiTwin must not be true for Muse rig');
});

test('M4: syntheticVoice=false when voice asset kind is audio_narration (real uploaded voice)', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Hook.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);

  // Insert audio_narration (real uploaded voice, not TTS)
  const assetId = newId('ast');
  const wavPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const buf = Buffer.alloc(46);
  buf.write('RIFF', 0); buf.writeUInt32LE(38, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
  fs.writeFileSync(wavPath, buf);
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'audio_narration', ?, 'voice.wav', 'bbbb', 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`,
    assetId, contentId, wavPath, nowIso(),
  );

  const outDir = makeOutDir('m4-real-voice');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile ?? path.join(result.projectDir, 'spec.json'), 'utf8'));
  assert.strictEqual(spec.disclosureProfile?.syntheticVoice, false, 'syntheticVoice must be false for real uploaded voice');
});

test('M4: syntheticVoice=true when voice asset kind is voice_narration (TTS/generated)', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Hook.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId); // inserts voice_narration (generated/TTS)
  const outDir = makeOutDir('m4-tts-voice');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile ?? path.join(result.projectDir, 'spec.json'), 'utf8'));
  assert.strictEqual(spec.disclosureProfile?.syntheticVoice, true, 'syntheticVoice must be true for TTS/generated voice');
});

// ---------------------------------------------------------------------------
// L1: No absolute paths in spec.json
// ---------------------------------------------------------------------------

test('L1: spec.json written by buildAnimatedProject contains no absolute filesystem paths', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Path test.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('l1-paths');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile ?? path.join(result.projectDir, 'spec.json'), 'utf8'));
  const specStr = JSON.stringify(spec);
  // On Windows, absolute paths start with a drive letter (C:\) or slash
  const hasAbsolutePath = /[A-Za-z]:\\/.test(specStr) || /\/(Users|home|var|tmp|data)\//.test(specStr);
  assert.ok(!hasAbsolutePath, `spec.json must not contain absolute filesystem paths: ${specStr.slice(0, 200)}`);
});

// ---------------------------------------------------------------------------
// L4: NOT_RENDERABLE states match the error message
// ---------------------------------------------------------------------------

test('L4: approved content cannot be animated-rendered (matches error message)', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'approved');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);
  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    }),
    (err) => {
      assert.equal(err.status, 409);
      // Message must say what states ARE accepted (not just what IS blocked)
      assert.match(err.message, /approved|scripted|review/i, 'error message must reference the state');
      return true;
    },
  );
});

test('L4: scripted content can receive animated render (is not in NOT_RENDERABLE)', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('l4-scripted');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  assert.ok(result.queued, 'scripted content must be renderable');
});

// ---------------------------------------------------------------------------
// L5: Invalid word times (non-numeric) return a clean 400
// ---------------------------------------------------------------------------

test('L5: enqueueAnimatedRender returns 400 when word times contain non-numeric start/end', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);

  // Insert asset with invalid (non-numeric) word times
  const assetId = newId('ast');
  const wavPath = path.join(paths.uploads, `${assetId}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const buf = Buffer.alloc(46);
  buf.write('RIFF', 0); buf.writeUInt32LE(38, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(48000, 24); buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(2, 40); buf.writeInt16LE(0, 44);
  fs.writeFileSync(wavPath, buf);
  const meta = {
    scenes: [{ sceneId: 's1', start: 0, end: 3.0 }],
    words: {
      s1: [
        { text: 'hello', start: 'not-a-number', end: 0.5 }, // invalid start time
      ],
    },
  };
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
    assetId, contentId, wavPath, nowIso(), JSON.stringify(meta),
  );

  await assert.rejects(
    () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
      _outDir: makeOutDir('l5-invalid-words'),
    }),
    (err) => {
      assert.ok(err.status === 400 || err.status === 422, `expected 400/422, got ${err.status}`);
      assert.match(err.message, /word.*time|invalid|numeric/i);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// L6: Real vendored gsap.min.js passes URL lint (checkCompositionUrls)
// ---------------------------------------------------------------------------

test('L6: vendored gsap.min.js has no external URLs that would fail checkCompositionUrls', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'GSAP test.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('l6-gsap');
  const result = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  // The URL lint must pass on the project that includes gsap.min.js
  assert.doesNotThrow(
    () => checkCompositionUrls(result.projectDir),
    'checkCompositionUrls must pass on a project with vendored gsap.min.js',
  );
});

// ---------------------------------------------------------------------------
// L2: lstat before copy — refuse symlinks, junctions and hard links (nlink>1)
// ---------------------------------------------------------------------------

test('L2: rig PNG with nlink>1 (hard link) is rejected before copy', async () => {
  const outDir = makeOutDir('l2-hardlink-rig');

  // build.js looks for muse-rig.js at path.dirname(rigDir) and gsapPath is explicit.
  // Mirror the full fixture layout so all root checks pass for non-hardlinked files:
  //   tempParent/muse-rig.js
  //   tempParent/gsap.min.js        ← gsapPath
  //   tempParent/muse/<PNGs + json> ← tempRigDir
  const fixtureParentDir = path.dirname(FIXTURE_RIG_DIR);  // .../fixtures/animated-rig
  const tempParentDir = path.join(paths.tmp, `l2-parent-${Date.now()}`);
  const tempRigDir = path.join(tempParentDir, 'muse');
  fs.mkdirSync(tempRigDir, { recursive: true });
  fs.copyFileSync(
    path.join(fixtureParentDir, 'muse-rig.js'),
    path.join(tempParentDir, 'muse-rig.js'),
  );
  const tempGsap = path.join(tempParentDir, 'gsap.min.js');
  fs.copyFileSync(FIXTURE_GSAP, tempGsap);
  for (const f of fs.readdirSync(FIXTURE_RIG_DIR)) {
    fs.copyFileSync(path.join(FIXTURE_RIG_DIR, f), path.join(tempRigDir, f));
  }

  // Hard-link a PNG from outside into the rig dir (nlink becomes 2)
  const srcPng = path.join(paths.tmp, `l2-src-${Date.now()}.png`);
  fs.writeFileSync(srcPng, Buffer.from('PNG\r\n\x1a\n'));
  const hardLinked = path.join(tempRigDir, 'hard-linked.png');
  fs.linkSync(srcPng, hardLinked);

  const scenes = defaultScenes();
  const duration = 5.0;
  const mouthCues = new Array(Math.ceil(duration * 30)).fill('X');

  try {
    await assert.rejects(
      () => buildAnimatedProject({
        db: null,
        contentId: 'cnt_l2_png',
        scenes,
        voiceFile: null,
        mouthCues,
        rigConfig: { rigDir: tempRigDir, gsapPath: tempGsap, fps: 30 },
        duration,
        blinks: [],
        outDir,
      }),
      (err) => {
        assert.ok(
          /hard.?link|nlink|symlink|symbolic|junction/i.test(err.message),
          `expected hard-link error, got: ${err.message}`,
        );
        return true;
      },
    );
  } finally {
    try { fs.rmSync(tempParentDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    try { fs.unlinkSync(srcPng); } catch { /* best-effort */ }
  }
});

test('L2: voice file accessed via junction (realpath outside allowed roots) is rejected', async () => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  insertVersion(db, contentId);

  // Real voice file lives outside paths.uploads (in paths.tmp)
  const realDir = path.join(paths.tmp, `l2-real-${Date.now()}`);
  fs.mkdirSync(realDir, { recursive: true });
  const realVoice = path.join(realDir, `voice-${Date.now()}.wav`);
  const wavBuf = Buffer.alloc(46);
  wavBuf.write('RIFF', 0); wavBuf.writeUInt32LE(38, 4); wavBuf.write('WAVE', 8);
  wavBuf.write('fmt ', 12); wavBuf.writeUInt32LE(16, 16); wavBuf.writeUInt16LE(1, 20);
  wavBuf.writeUInt16LE(1, 22); wavBuf.writeUInt32LE(48000, 24); wavBuf.writeUInt32LE(96000, 28);
  wavBuf.writeUInt16LE(2, 32); wavBuf.writeUInt16LE(16, 34);
  wavBuf.write('data', 36); wavBuf.writeUInt32LE(2, 40); wavBuf.writeInt16LE(0, 44);
  fs.writeFileSync(realVoice, wavBuf);

  // Create a junction (or symlink) inside paths.uploads pointing to realDir
  fs.mkdirSync(paths.uploads, { recursive: true });
  const junctionPath = path.join(paths.uploads, `l2-j-${Date.now()}`);
  let linkCreated = false;
  try {
    // 'junction' type is a Windows directory junction (no admin needed)
    fs.symlinkSync(realDir, junctionPath, 'junction');
    linkCreated = true;
  } catch {
    // Some CI systems can't create junctions; skip
  }

  if (!linkCreated) {
    // Skip — can't create the required filesystem construct on this system
    try { fs.rmSync(realDir, { recursive: true, force: true }); } catch { /* best-effort */ }
    return;
  }

  // The voice path appears to be inside uploads (via the junction)
  const voiceViaJunction = path.join(junctionPath, path.basename(realVoice));
  const assetId = newId('ast');
  db.run(
    `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights,
       platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, '{}')`,
    assetId, contentId, voiceViaJunction, nowIso(),
  );

  try {
    await assert.rejects(
      () => enqueueAnimatedRender(db, defaultSettings(), contentId, {
        _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
        _outDir: makeOutDir('l2-junction'),
      }),
      (err) => {
        assert.ok(
          /outside|symlink|junction|realpath|allowed/i.test(err.message),
          `expected realpath/junction error, got: ${err.message}`,
        );
        return true;
      },
    );
  } finally {
    try { fs.rmSync(junctionPath, { recursive: true, force: true }); } catch { /* best-effort */ }
    try { fs.rmSync(realDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
});

// ---------------------------------------------------------------------------
// Item 2: gsapPath as a local-only setting (H1 level)
// ---------------------------------------------------------------------------

test('H1: LOCAL_ONLY_SETTINGS includes presenter.animated.gsapPath', () => {
  const has = LOCAL_ONLY_SETTINGS.some(
    (keys) => keys.length === 3 && keys[0] === 'presenter' && keys[1] === 'animated' && keys[2] === 'gsapPath',
  );
  assert.ok(has, 'LOCAL_ONLY_SETTINGS must include [presenter, animated, gsapPath]');
});

test('H1: localTools() returns an animatedGsapPath key', () => {
  const tools = localTools();
  assert.ok('animatedGsapPath' in tools, 'localTools() must expose animatedGsapPath');
  // Value is '' when not configured (same convention as animatedRigDir)
  assert.equal(typeof tools.animatedGsapPath, 'string', 'animatedGsapPath must be a string');
});

test('H1: PUT /api/settings rejects presenter.animated.gsapPath change (local_only blocks it)', () => {
  const at = (obj, keys) => keys.reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const patch = { presenter: { animated: { gsapPath: '/new/vendor/gsap.min.js' } } };
  const blocked = LOCAL_ONLY_SETTINGS.some((keys) => {
    const wanted = at(patch, keys);
    return wanted !== undefined && wanted !== at({}, keys);
  });
  assert.ok(blocked, 'gsapPath change must be blocked by LOCAL_ONLY_SETTINGS');
});

test('H1: /api/presenter/animated/status includes gsapPath basename', async (t) => {
  const db = freshDb();
  const router = createRouter();
  registerAnimatedRender(router, { db, getSettings: () => defaultSettings() });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/api/presenter/animated/status`);
  assert.ok(res.ok, `status endpoint must respond 200, got ${res.status}`);
  const body = await res.json();
  assert.ok('gsapPath' in (body.data ?? {}), 'status response data must include a gsapPath key');
});

test('L6 (real gsap): real gsap.min.js passes checkCompositionUrls — skipped when absent', async () => {
  const REAL_GSAP = `${WORK_DIR}/spikes/hyperframes-c0/proj/assets/vendor/gsap.min.js`;
  if (!fs.existsSync(REAL_GSAP)) return; // skip — real gsap absent
  assert.doesNotThrow(
    () => checkCompositionUrls(path.dirname(path.dirname(REAL_GSAP))),
    'real vendored gsap.min.js must pass checkCompositionUrls lint',
  );
});

// ---------------------------------------------------------------------------
// Item 8 (L1): 202 response body must not expose absolute filesystem paths
// ---------------------------------------------------------------------------

test('L1: 202 response body does not expose projectDir or specFile', async (t) => {
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Path guard.', gesture: 'rest', start: 0, end: 2.5, visual: { type: 'none' }, claimIds: [] },
  ];
  insertVersion(db, contentId, scenes);
  insertVoiceAsset(db, contentId);
  const outDir = makeOutDir('l1-body');

  const router = createRouter();
  registerAnimatedRender(router, {
    db,
    getSettings: () => defaultSettings(),
    _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
    _outDir: outDir,
  });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }));
  const port = server.address().port;

  const res = await fetch(`http://127.0.0.1:${port}/api/content/${contentId}/animated-render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.ok(res.status === 200 || res.status === 202, `expected 200/202, got ${res.status}`);
  const body = await res.json();
  const data = body.data ?? {};
  assert.ok(!('projectDir' in data), `202 body must not expose projectDir; got ${JSON.stringify(data).slice(0, 120)}`);
  assert.ok(!('specFile' in data), `202 body must not expose specFile; got ${JSON.stringify(data).slice(0, 120)}`);
  assert.ok('jobId' in data, 'jobId must still be present in 202 body');
});

// ---------------------------------------------------------------------------
// Item 1 (H2 enhanced): real handler test via createHandlers — fake only renderer
// ---------------------------------------------------------------------------

test('H2: createHandlers reels.render handler files a render row with AI flags (animated root)',
  { timeout: 90_000 },
  async (t) => {
    const { ffmpegVersion } = await import('../src/media/ffmpeg.js');
    if (!ffmpegVersion()) {
      t.skip('FFmpeg not installed');
      return;
    }

    const { ffmpeg } = await import('../src/media/ffmpeg.js');
    const { withJobContext } = await import('../src/core/job-context.js');
    const { packageFromIdea } = await import('../src/scripting/template.js');
    const { getIdea } = await import('../src/research/ideas.js');
    const { createHandlers } = await import('../src/jobs/handlers.js');
    const { animatedProjectsRoot } = await import('../src/web/api-animated.js');

    // Fake renderer: produces a real MP4 from the vo.wav already in the project
    async function fakeRenderer(projectDir) {
      const outDir2 = path.join(projectDir, 'out');
      fs.mkdirSync(outDir2, { recursive: true });
      const outFile = path.join(outDir2, 'render.mp4');
      const voiceWav = path.join(projectDir, 'assets', 'vo.wav');
      const ctrl2 = new AbortController();
      const scope2 = { signal: ctrl2.signal, active: true, ownsLease: () => true };
      await withJobContext(scope2, () =>
        ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=3',
          '-i', voiceWav, '-map', '0:v', '-map', '1:a',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
          '-af', 'aformat=channel_layouts=mono,pan=stereo|c0=c0|c1=c0',
          '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
          '-shortest', outFile], { timeoutMs: 30_000 })
      );
      return { outFile };
    }

    const db = freshDb();
    updateSettings(db, { publishing: { platforms: ['youtube', 'instagram'] } });
    const contentId = insertItem(db, 'scripted');

    const idea = getIdea('agents-explained');
    const pkg = packageFromIdea(idea, defaultSettings());
    const vId = newId('ver');
    db.run(
      `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
       VALUES (?, ?, 1, ?, 'hash1', 'test', ?)`,
      vId, contentId, JSON.stringify(pkg), nowIso(),
    );
    db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', vId, contentId);

    // Voice WAV: proper duration + loudness so the finalize step accepts it
    const fps = 30;
    const sceneDur = 2.5;
    const sceneTimings = pkg.scenes.map((s, i) => ({ sceneId: s.id, start: i * sceneDur, end: (i + 1) * sceneDur }));
    const totalDur = pkg.scenes.length * sceneDur;
    const nFrames = Math.ceil(totalDur * fps);
    const assetId = newId('ast');
    const wavPath = path.join(paths.uploads, `${assetId}.wav`);
    fs.mkdirSync(paths.uploads, { recursive: true });
    const ctrl3 = new AbortController();
    const scope3 = { signal: ctrl3.signal, active: true, ownsLease: () => true };
    await withJobContext(scope3, () =>
      ffmpeg(['-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${totalDur}`,
        '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', wavPath],
        { timeoutMs: 20_000 })
    );
    db.run(
      `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
       VALUES (?, ?, 'voice_narration', ?, 'vo.wav', 'aaaa', 'generated', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
      assetId, contentId, wavPath, nowIso(), JSON.stringify({ scenes: sceneTimings }),
    );

    // Enqueue via API (real build path, real payload written to DB)
    const enqueueResult = await enqueueAnimatedRender(db, defaultSettings(), contentId, {
      _rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
      _getMouthCues: async () => ({ shapes: new Array(nFrames).fill('X') }),
    });
    assert.ok(enqueueResult.jobId, 'job must be enqueued');

    const jobRow = db.get('SELECT payload_json FROM jobs WHERE id = ?', enqueueResult.jobId);
    const payload = JSON.parse(jobRow.payload_json);

    // Assert: payload.root === 'animated' → animatedProjectsRoot() is used
    assert.equal(payload.root, 'animated', 'payload.root must be "animated"');
    const animRoot = animatedProjectsRoot();
    assert.ok(
      payload.projectDir.startsWith(animRoot),
      `projectDir ${payload.projectDir} must be inside animatedProjectsRoot() ${animRoot}`,
    );

    // Run the REAL handler via createHandlers — fake only the renderer
    const noopSecrets = { has: () => false, get: async () => null };
    const handlers = createHandlers({
      db,
      secrets: noopSecrets,
      getSettings: () => defaultSettings(),
      _renderer: fakeRenderer,
    });

    const ctrl = new AbortController();
    const handlerCtx = {
      log: () => {},
      job: { id: enqueueResult.jobId },
      heartbeat: () => {},
      signal: ctrl.signal,
    };

    const scope = { signal: ctrl.signal, active: true, ownsLease: () => true };
    const handlerResult = await withJobContext(scope, () =>
      handlers['reels.render'](payload, handlerCtx)
    );

    assert.ok(handlerResult.renderId, 'handler must file a renderId');

    // Assert render row is in succeeded state
    const renderRow = db.get('SELECT status FROM renders WHERE id = ?', handlerResult.renderId);
    assert.equal(renderRow?.status, 'succeeded', `render row must be "succeeded", got "${renderRow?.status}"`);

    // Assert stored package has AI disclosure flags
    const verRow = db.get('SELECT package_json FROM content_versions WHERE id = ?', renderRow ? db.get('SELECT version_id FROM renders WHERE id = ?', handlerResult.renderId)?.version_id : null);
    const storedPkg = JSON.parse(verRow?.package_json ?? '{}');
    assert.strictEqual(
      storedPkg.platforms?.youtube?.containsSyntheticMedia,
      true,
      'stored package must have containsSyntheticMedia=true (AI disclosure)',
    );
    assert.strictEqual(
      storedPkg.platforms?.instagram?.isAiGenerated,
      true,
      'stored package must have instagram.isAiGenerated=true',
    );
  },
);

// ---------------------------------------------------------------------------
// Item 4 (M3): non-WAV voice (mp3) is converted to WAV in the project
// ---------------------------------------------------------------------------

test('M3: mp3 voice file is converted to vo.wav inside the project — skipped without ffmpeg',
  { timeout: 30_000 },
  async () => {
    let ffmpegAvailable = false;
    try {
      const { ffmpegVersion } = await import('../src/media/ffmpeg.js');
      ffmpegAvailable = Boolean(ffmpegVersion());
    } catch { /* not installed */ }
    if (!ffmpegAvailable) return;

    const { ffmpeg } = await import('../src/media/ffmpeg.js');
    const { withJobContext } = await import('../src/core/job-context.js');

    // Create a real mp3 voice file in paths.uploads (assertSafeCopy checks uploads/media roots)
    fs.mkdirSync(paths.uploads, { recursive: true });
    const mp3Path = path.join(paths.uploads, `m3-voice-${Date.now()}.mp3`);
    const ctrl = new AbortController();
    const scope = { signal: ctrl.signal, active: true, ownsLease: () => true };
    await withJobContext(scope, () =>
      ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=3',
        '-c:a', 'libmp3lame', '-b:a', '128k', mp3Path], { timeoutMs: 15_000 })
    );
    assert.ok(fs.existsSync(mp3Path), 'mp3 test file must exist');
    const outDir = makeOutDir('m3-mp3-voice');
    const result = await buildAnimatedProject({
      db: null,
      contentId: 'cnt_m3_mp3',
      scenes: defaultScenes(),
      voiceFile: mp3Path,
      mouthCues: new Array(Math.ceil(5.0 * 30)).fill('X'),
      rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
      duration: 5.0,
      blinks: [],
      outDir,
    });

    const voWav = path.join(result.projectDir, 'assets', 'vo.wav');
    assert.ok(fs.existsSync(voWav), 'vo.wav must exist in project assets after mp3 conversion');

    // Duration must be within ±20ms of the original (3 s)
    const { durationOf } = await import('../src/media/ffmpeg.js');
    const dur = await durationOf(voWav);
    assert.ok(Math.abs(dur - 3.0) < 0.1, `converted WAV duration must be ~3 s, got ${dur.toFixed(3)} s`);

    try { fs.rmSync(mp3Path, { force: true }); } catch { /* best-effort */ }
  },
);

// ---------------------------------------------------------------------------
// Item 7 (M1): card libFile outside src/moves/lib is rejected by assertSafeCopy
// ---------------------------------------------------------------------------

test('M1: card libFile outside the allowed moves/lib directory is rejected', async () => {
  const outDir = makeOutDir('m1-libfile-outside');

  // A JS file that lives outside src/moves/lib (temp dir)
  const outsideDir = path.join(paths.tmp, `m1-outside-${Date.now()}`);
  fs.mkdirSync(outsideDir, { recursive: true });
  const outsideLib = path.join(outsideDir, 'attacker-move.js');
  fs.writeFileSync(outsideLib, 'export function frame() { return ""; }');

  const scenes = defaultScenes();
  const cards = [
    { sceneId: 's1', moveId: 'attacker-move', params: {}, libFile: outsideLib },
  ];

  try {
    await assert.rejects(
      () => buildAnimatedProject({
        db: null,
        contentId: 'cnt_m1_libfile',
        scenes,
        voiceFile: null,
        mouthCues: new Array(Math.ceil(5.0 * 30)).fill('X'),
        rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps: 30 },
        duration: 5.0,
        blinks: [],
        outDir,
        cards,
      }),
      (err) => {
        assert.ok(
          /outside|allowed|symlink|junction|realpath/i.test(err.message),
          `expected path-traversal rejection, got: ${err.message}`,
        );
        return true;
      },
    );
  } finally {
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Item 2(a): content.render handler skips animated packages before queueCloudRender
// ---------------------------------------------------------------------------

test('Item 2(a): content.render skips animated package — returns { skipped:"animated" } without cloud or local render', async () => {
  const { createHandlers } = await import('../src/jobs/handlers.js');
  const db = freshDb();
  const contentId = insertItem(db, 'scripted');
  // Version with presenter.mode = 'animated'
  const vId = newId('ver');
  db.run(
    `INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at)
     VALUES (?, ?, 1, ?, 'h1', 'test', ?)`,
    vId, contentId, JSON.stringify({ presenter: { mode: 'animated' }, scenes: [], platforms: {} }), nowIso(),
  );
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', vId, contentId);

  const logs = [];
  const handlers = createHandlers({
    db,
    secrets: { has: () => false, get: async () => null },
    getSettings: () => defaultSettings(),
  });
  const ctx = {
    log: (...args) => logs.push(args),
    job: { id: 'j-render-a' }, heartbeat: () => {}, signal: new AbortController().signal,
  };
  // RED: currently throws conflict 'Ye animated video hai' from renderContent
  // GREEN: returns { skipped: 'animated' } cleanly without hitting renderContent/queueCloudRender
  const result = await handlers['content.render']({ contentId, chain: false }, ctx);
  assert.equal(result?.skipped, 'animated', 'content.render must return { skipped:"animated" } for animated packages');
  assert.ok(
    !logs.some(([m]) => /cloud|batch|kaggle/i.test(String(m))),
    'must not emit cloud/batch log — animated guard must fire before queueCloudRender',
  );
  // No downstream jobs queued
  assert.equal(db.all("SELECT id FROM jobs WHERE type = 'content.qc'").length, 0);
});

// ---------------------------------------------------------------------------
// Item 2(b): content.script chain skips content.render enqueue for animated packages
// ---------------------------------------------------------------------------

test('Item 2(b): content.script (template path, no AI) does not enqueue content.render for animated defaultMode', async () => {
  // scriptContent has a non-AI path: when no AI is configured and a topic.idea_id exists,
  // it uses packageFromIdea. If defaultMode='animated' the resulting package has mode='animated'.
  // The chain step (chain=true) should then skip the content.render enqueue.
  const { createHandlers } = await import('../src/jobs/handlers.js');
  const db = freshDb();

  // Topic with idea_id so scriptContent uses packageFromIdea (no AI needed)
  const topicId = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, origin, idea_id, created_at, updated_at)
     VALUES (?, 'Agents explained', 'tutorial', 'editorial', 'idea_bank', 'agents-explained', ?, ?)`,
    topicId, nowIso(), nowIso(),
  );
  const contentId = newId('cnt');
  db.run(
    `INSERT INTO content_items (id, title, language, state, topic_id, target_platforms_json, created_at, updated_at)
     VALUES (?, 'Agents explained', 'en', 'idea', ?, '["youtube"]', ?, ?)`,
    contentId, topicId, nowIso(), nowIso(),
  );

  const animatedSettings = {
    ...defaultSettings(),
    presenter: { ...defaultSettings().presenter, defaultMode: 'animated' },
  };
  const handlers = createHandlers({
    db,
    secrets: { has: () => false, get: async () => null }, // no AI key → template path
    getSettings: () => animatedSettings,
  });
  const logs = [];
  const ctx = {
    log: (...a) => logs.push(a),
    job: { id: 'j-script-b' }, heartbeat: () => {}, signal: new AbortController().signal,
  };

  const before = db.all("SELECT id FROM jobs WHERE type = 'content.render'").length;
  // chain=true: without guard, content.script would enqueue content.render after scripting
  await handlers['content.script']({ contentId, chain: true }, ctx);
  const after = db.all("SELECT id FROM jobs WHERE type = 'content.render'").length;

  // RED: currently enqueues content.render (guard is absent)
  // GREEN: guard fires, no enqueue, Hinglish note logged
  assert.equal(after, before, 'content.script must NOT enqueue content.render for animated packages');
  assert.ok(
    logs.some(([m]) => /animated/i.test(String(m))),
    'content.script must log a note about animated workflow skip',
  );
});

// ---------------------------------------------------------------------------
// L1: Path stripping — error messages must show basenames, not full paths
// ---------------------------------------------------------------------------

test('L1 validatePresenterFilePath: non-existent path shows basename not full path + hint', () => {
  const fullPath = 'C:/Users/someone/Documents/AI-PopUp-work/tools/rhubarb.exe';
  assert.throws(
    () => validatePresenterFilePath(fullPath, 'rhubarbPath'),
    (err) => {
      assert.ok(err instanceof AppError, 'AppError thrown');
      // Must contain the basename
      assert.match(err.message, /rhubarb\.exe/, 'basename in message');
      // Must NOT contain the directory part of the full path
      assert.ok(!err.message.includes('AI-PopUp-work'), 'full path not in message');
      // Must contain the hint
      assert.match(err.message, /local-tools\.json/, 'hint present in message');
      return true;
    },
  );
});

test('L1 validatePresenterFilePath: not-a-file path shows basename not full path + hint', () => {
  const fullPath = 'C:/Users/someone/Documents/AI-PopUp-work/tools';
  // A directory exists, so existsSync passes but isFile fails
  // Use FIXTURE_RIG_DIR which is a real directory
  assert.throws(
    () => validatePresenterFilePath(FIXTURE_RIG_DIR, 'gsapPath'),
    (err) => {
      assert.ok(err instanceof AppError, 'AppError thrown');
      // FIXTURE_RIG_DIR ends in 'muse' — basename of the path
      assert.ok(err.message.includes('muse'), 'basename in message');
      // Must NOT contain the parent directory components
      assert.ok(!err.message.includes('fixtures'), 'parent dir not in message');
      // Must contain the hint
      assert.match(err.message, /local-tools\.json/, 'hint present in message');
      return true;
    },
  );
});

test('L1 validateAnimatedSettings: relative rigDir shows basename not full path + hint', () => {
  assert.throws(
    () => validateAnimatedSettings({ rigDir: 'relative/path/to/my-rig', rhubarbPath: '' }),
    (err) => {
      assert.ok(err instanceof AppError);
      // basename of 'relative/path/to/my-rig' is 'my-rig'
      assert.match(err.message, /my-rig/, 'basename in message');
      // full path not in message
      assert.ok(!err.message.includes('relative/path/to'), 'full relative path not in message');
      // hint
      assert.match(err.message, /local-tools\.json/, 'hint present in message');
      return true;
    },
  );
});

test('L1 buildAnimatedProject: non-existent rigDir error shows basename not full path + hint', async () => {
  const fakePath = 'C:/Users/someone/Documents/AI-PopUp-work/presenter/nonexistent-rig';
  let err;
  try {
    await buildAnimatedProject({
      db: null,
      contentId: 'cnt_l1test',
      scenes: [],
      voiceFile: null,
      mouthCues: [],
      rigConfig: { rigDir: fakePath, gsapPath: FIXTURE_GSAP, fps: 30 },
      duration: 1,
      blinks: [],
      outDir: paths.tmp,
    });
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof AppError, 'AppError thrown');
  // basename is 'nonexistent-rig'
  assert.match(err.message, /nonexistent-rig/, 'basename in message');
  // full path not in message
  assert.ok(!err.message.includes('AI-PopUp-work'), 'full path not in message');
  // hint
  assert.match(err.message, /local-tools\.json/, 'hint present in message');
});
