// Animated presenter generator: HyperFrames project builder from content package + voice + mouth cues.
// src/presenter/animated/build.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { defaultSettings } from '../src/core/settings.js';
import { buildAnimatedProject, selectPose } from '../src/presenter/animated/build.js';
import { AppError } from '../src/core/errors.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Synthetic fixture rig — minimal 1×1 PNG assets, no external deps
const FIXTURE_RIG_DIR = path.join(here, 'fixtures', 'animated-rig', 'muse');
const FIXTURE_GSAP = path.join(here, 'fixtures', 'animated-rig', 'gsap.min.js');

// Real rig (optional) — present only on the creator's machine
const REAL_RIG_DIR = 'C:/Users/Gaurav/Documents/AI-PopUp-work/presenter/rig/muse';
const REAL_GSAP = 'C:/Users/Gaurav/Documents/AI-PopUp-work/spikes/hyperframes-c0/proj/assets/vendor/gsap.min.js';
const hasRealRig = fs.existsSync(REAL_RIG_DIR) && fs.existsSync(REAL_GSAP);

// Default config uses the synthetic fixture so tests are self-contained
const fakeRigConfig = (rigDir = FIXTURE_RIG_DIR) => ({
  rigDir,
  gsapPath: FIXTURE_GSAP,
  fps: 30,
});

// ---------------------------------------------------------------------------
// selectPose — unit-level, no I/O
// ---------------------------------------------------------------------------

test('selectPose: scene gesture tag maps to the correct rig pose name', () => {
  assert.equal(selectPose('open_palms', ['open_palms', 'rest', 'wave']), 'open_palms');
  assert.equal(selectPose('arms_wide', ['open_palms', 'rest', 'arms_wide']), 'arms_wide');
  assert.equal(selectPose('wave', ['open_palms', 'rest', 'wave']), 'wave');
});

test('selectPose: unknown gesture falls back to rest', () => {
  assert.equal(selectPose('unknown_gesture', ['open_palms', 'rest']), 'rest');
  assert.equal(selectPose(null, ['rest', 'wave']), 'rest');
  assert.equal(selectPose('', ['rest']), 'rest');
});

test('selectPose: pose not in rig falls back to rest regardless of other poses', () => {
  assert.equal(selectPose('arms_cut', ['rest', 'open_palms']), 'rest');
  assert.equal(selectPose('arms_cut', ['open_palms', 'wave']), 'open_palms', 'no rest available → first pose');
});

// ---------------------------------------------------------------------------
// buildAnimatedProject — integration tests using the real rig dir
// ---------------------------------------------------------------------------

const SAMPLE_SCENES = [
  { id: 's1', narration: 'AI ne ek bug dhoondha.', gesture: 'point_viewer', start: 0, end: 2.5 },
  { id: 's2', narration: 'Ye PHP mein tha.', gesture: 'open_palms', start: 2.5, end: 5.0 },
];
const DURATION = 5.5;
const FPS = 30;
const nFrames = Math.ceil(DURATION * FPS);
const MOUTH_CUES = new Array(nFrames).fill('X');  // neutral mouth for all frames
const BLINKS = [1.3, 3.8];

// Each test gets its own output dir under data/tmp
function makeOutDir(label) {
  const dir = path.join(paths.tmp, `animated-test-${label}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('buildAnimatedProject: composition timing equals voice duration', async () => {
  const outDir = makeOutDir('timing');
  const rigConfig = fakeRigConfig();
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_test_timing',
    scenes: SAMPLE_SCENES,
    voiceFile: null,  // no real WAV needed for HTML generation test
    mouthCues: MOUTH_CUES,
    rigConfig,
    duration: DURATION,
    blinks: BLINKS,
    outDir,
  });
  assert.ok(fs.existsSync(result.projectDir), 'project directory created');
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // duration is stored as Number(x.toFixed(2)), so trailing zeros are dropped (5.5 not 5.50)
  assert.match(html, new RegExp(`data-duration="${DURATION}"`), 'root element duration matches voice');
});

test('buildAnimatedProject: pose timeline includes scene gesture tags', async () => {
  const outDir = makeOutDir('poses');
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_test_poses',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
  });
  const spec = JSON.parse(fs.readFileSync(result.specFile, 'utf8'));
  const poseNames = spec.poses.map(([, name]) => name);
  assert.ok(poseNames.includes('open_palms'), 'open_palms scene gesture appears in pose timeline');
  assert.ok(poseNames.includes('point_viewer') || poseNames.includes('rest'), 'point_viewer or rest appears');
  assert.equal(spec.poses[0][0], 0, 'first pose starts at 0');
  assert.equal(typeof spec.poses[0][1], 'string', 'pose name is a string');
});

test('buildAnimatedProject: mouth cue data is embedded in the generated HTML', async () => {
  const outDir = makeOutDir('mouth');
  const mouthCues = new Array(nFrames).fill('X');
  mouthCues[10] = 'A';
  mouthCues[11] = 'A';
  mouthCues[20] = 'D';
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_test_mouth',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
  });
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // The DATA object must embed mouth as shape indices
  assert.match(html, /"mouth":\[/, 'mouth array is embedded in DATA');
});

test('buildAnimatedProject: missing rig dir throws a clear AppError', async () => {
  const outDir = makeOutDir('missingrig');
  await assert.rejects(
    () => buildAnimatedProject({
      db: null,
      contentId: 'cnt_test_err',
      scenes: SAMPLE_SCENES,
      voiceFile: null,
      mouthCues: MOUTH_CUES,
      rigConfig: fakeRigConfig('/nonexistent/rig/dir'),
      duration: DURATION,
      blinks: [],
      outDir,
    }),
    (err) => {
      assert.ok(err instanceof AppError, 'throws AppError');
      assert.match(err.message, /rig/i, 'error message mentions rig');
      return true;
    },
  );
});

test('buildAnimatedProject: no http(s) URLs in generated project files', async () => {
  const outDir = makeOutDir('nohttp');
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_test_nohttp',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
  });
  const htmlPath = path.join(result.projectDir, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  // Strip schema URLs from the hyperframes.json check - focus on src/href attributes
  const srcMatches = html.match(/(?:src|href)=["'][^"']*https?:\/\//g);
  assert.equal(srcMatches, null, `No http(s) URLs in src/href attributes: found ${JSON.stringify(srcMatches)}`);
  // Also check hyperframes.json
  const hfJson = fs.readFileSync(path.join(result.projectDir, 'hyperframes.json'), 'utf8');
  // The $schema and registry fields in hyperframes.json are reference URLs (not loaded at render time).
  // The paths.assets, blocks, components must all be relative.
  const hf = JSON.parse(hfJson);
  assert.ok(!hf.paths?.assets?.startsWith('http'), 'assets path is not an http URL');
});

test('buildAnimatedProject: deterministic — two calls produce byte-identical files', async () => {
  const outDir1 = makeOutDir('det1');
  const outDir2 = makeOutDir('det2');
  const opts = {
    db: null,
    contentId: 'cnt_test_det',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
  };
  const r1 = await buildAnimatedProject({ ...opts, outDir: outDir1 });
  const r2 = await buildAnimatedProject({ ...opts, outDir: outDir2 });
  // The generated index.html and spec.json must be byte-identical
  const html1 = fs.readFileSync(path.join(r1.projectDir, 'index.html'), 'utf8');
  const html2 = fs.readFileSync(path.join(r2.projectDir, 'index.html'), 'utf8');
  assert.equal(html1, html2, 'index.html is byte-identical across two runs');
  const spec1 = fs.readFileSync(r1.specFile, 'utf8');
  const spec2 = fs.readFileSync(r2.specFile, 'utf8');
  assert.equal(spec1, spec2, 'spec.json is byte-identical across two runs');
});

test('buildAnimatedProject: AI VOICE · AI ANIMATION label chip is present', async () => {
  const outDir = makeOutDir('ailabel');
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_test_label',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
  });
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  assert.match(html, /AI VOICE.*AI ANIMATION|AI ANIMATION.*AI VOICE/, 'AI label chip is present in the HTML');
});

// ---------------------------------------------------------------------------
// Optional real-rig smoke test — skipped when the creator's machine is absent
// ---------------------------------------------------------------------------

test(
  'buildAnimatedProject (real rig): project index.html is generated with full Muse assets',
  { skip: hasRealRig ? false : 'real rig not present on this machine' },
  async () => {
    const outDir = makeOutDir('realrig');
    const result = await buildAnimatedProject({
      db: null,
      contentId: 'cnt_real_rig',
      scenes: SAMPLE_SCENES,
      voiceFile: null,
      mouthCues: MOUTH_CUES,
      rigConfig: { rigDir: REAL_RIG_DIR, gsapPath: REAL_GSAP, fps: 30 },
      duration: DURATION,
      blinks: BLINKS,
      outDir,
    });
    assert.ok(fs.existsSync(result.projectDir), 'project directory created');
    const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
    assert.match(html, /AI VOICE.*AI ANIMATION|AI ANIMATION.*AI VOICE/, 'AI label present');
  },
);

// ---------------------------------------------------------------------------
// contentId validation
// ---------------------------------------------------------------------------

test('buildAnimatedProject: invalid contentId (spaces/special chars) throws AppError 422', async () => {
  const outDir = makeOutDir('invalidid');
  await assert.rejects(
    () => buildAnimatedProject({
      db: null,
      contentId: 'has spaces!!',
      scenes: SAMPLE_SCENES,
      voiceFile: null,
      mouthCues: MOUTH_CUES,
      rigConfig: fakeRigConfig(),
      duration: DURATION,
      blinks: BLINKS,
      outDir,
    }),
    (err) => {
      assert.ok(err instanceof AppError, 'throws AppError');
      assert.equal(err.status, 422, 'status is 422');
      assert.match(err.message, /contentId/i, 'message mentions contentId');
      return true;
    },
  );
});

test('buildAnimatedProject: contentId too long throws AppError 422', async () => {
  const outDir = makeOutDir('longid');
  await assert.rejects(
    () => buildAnimatedProject({
      db: null,
      contentId: 'a'.repeat(81),
      scenes: SAMPLE_SCENES,
      voiceFile: null,
      mouthCues: MOUTH_CUES,
      rigConfig: fakeRigConfig(),
      duration: DURATION,
      blinks: BLINKS,
      outDir,
    }),
    (err) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.status, 422);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// M4: AI label text follows the disclosure profile (Item 5)
// ---------------------------------------------------------------------------

test('M4: label is "AI ANIMATION" only (no AI VOICE) when syntheticVoice=false', async () => {
  const outDir = makeOutDir('m4-label-real-voice');
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_m4_realvoice',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
    disclosureProfile: { syntheticPresenter: true, aiTwin: false, syntheticVoice: false },
  });
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Must NOT contain "AI VOICE" when syntheticVoice is false
  assert.ok(!html.includes('AI VOICE'), 'label must not say "AI VOICE" when syntheticVoice=false');
  // Must still contain "AI ANIMATION"
  assert.match(html, /AI ANIMATION/, 'label must still say "AI ANIMATION"');
});

test('M4: label is "AI VOICE · AI ANIMATION" when syntheticVoice=true', async () => {
  const outDir = makeOutDir('m4-label-tts');
  const result = await buildAnimatedProject({
    db: null,
    contentId: 'cnt_m4_tts',
    scenes: SAMPLE_SCENES,
    voiceFile: null,
    mouthCues: MOUTH_CUES,
    rigConfig: fakeRigConfig(),
    duration: DURATION,
    blinks: BLINKS,
    outDir,
    disclosureProfile: { syntheticPresenter: true, aiTwin: false, syntheticVoice: true },
  });
  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  assert.match(html, /AI VOICE.*AI ANIMATION|AI ANIMATION.*AI VOICE/, 'label must say "AI VOICE · AI ANIMATION" when syntheticVoice=true');
});

// ---------------------------------------------------------------------------
// Settings: presenter.animated defaults keep everything off
// ---------------------------------------------------------------------------

test('settings: presenter.animated defaults keep the feature off (rigDir and rhubarbPath are empty)', () => {
  const s = defaultSettings();
  assert.ok('animated' in s.presenter, 'presenter.animated key exists in defaults');
  assert.equal(s.presenter.animated.rigDir, '', 'rigDir defaults to empty string (feature off)');
  assert.equal(s.presenter.animated.rhubarbPath, '', 'rhubarbPath defaults to empty string (feature off)');
});
