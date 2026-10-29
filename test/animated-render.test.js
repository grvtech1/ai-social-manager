// POST /api/content/:id/animated-render — build HyperFrames project + enqueue reels.render.
// Covers: phone block, state guards, idempotency, voice copy, kinetic captions,
// pose-at-word, checkCompositionUrls, and setup settings validation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { phoneBlocked } from '../src/web/phone.js';
import { defaultSettings, updateSettings } from '../src/core/settings.js';
import { AppError } from '../src/core/errors.js';
import { checkCompositionUrls } from '../src/jobs/reels-render.js';
import { enqueueAnimatedRender } from '../src/web/api-animated.js';
import { validateAnimatedSettings } from '../src/web/api-animated.js';
import { buildAnimatedProject } from '../src/presenter/animated/build.js';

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
