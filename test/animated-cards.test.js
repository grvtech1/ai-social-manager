// Scene cards in the animated presenter HyperFrames project (P4 scene cards).
// A move module's frame(t, d, params, style) → SVG is driven by the GSAP timeline.
// Covers: card host elements appear at correct times, determinism, URL lint, backward compat.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { paths } from '../src/config.js';
import { checkCompositionUrls } from '../src/jobs/reels-render.js';
import { buildAnimatedProject } from '../src/presenter/animated/build.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_RIG_DIR   = path.join(here, 'fixtures', 'animated-rig', 'muse');
const FIXTURE_GSAP      = path.join(here, 'fixtures', 'animated-rig', 'gsap.min.js');
const FIXTURE_MOVE      = path.join(here, 'fixtures', 'moves', 'lib', 'test-move.js');
// M1: tests use a fixture moves/lib directory — inject it so assertSafeCopy allows it.
const FIXTURE_MOVES_LIB = path.join(here, 'fixtures', 'moves', 'lib');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeOutDir(label) {
  const dir = path.join(paths.tmp, `cards-test-${label}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function defaultScenes() {
  return [
    {
      id: 's1', role: 'hook', narration: 'AI ne ek bug dhoondha.', gesture: 'open_palms',
      start: 0, end: 3.0,
      visual: { type: 'bullets', heading: 'Key points', items: ['Point A', 'Point B', 'Point C'] },
      claimIds: [],
    },
    {
      id: 's2', role: 'context', narration: 'PHP mein vulnerability.', gesture: 'rest',
      start: 3.0, end: 6.0,
      visual: { type: 'stat', value: '42%', label: 'of sites affected' },
      claimIds: [],
    },
    {
      id: 's3', role: 'demo', narration: 'Modern tools block it.', gesture: 'wave',
      start: 6.0, end: 9.0,
      visual: { type: 'none' },  // no card for this scene
      claimIds: [],
    },
  ];
}

function defaultCards() {
  return [
    {
      sceneId: 's1',
      moveId: 'test-move',
      params: { heading: 'Key points', items: ['Point A', 'Point B', 'Point C'] },
      libFile: FIXTURE_MOVE,
    },
    {
      sceneId: 's2',
      moveId: 'test-move',
      params: { heading: '42%', items: ['of sites affected'] },
      libFile: FIXTURE_MOVE,
    },
  ];
}

// ---------------------------------------------------------------------------
// 1. Fixture move contract — before anything else
// ---------------------------------------------------------------------------

test('fixture move: has required contract fields (id, version, defaults, validate, size, frame, spans)', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  assert.ok(typeof move.id === 'string' && move.id.length > 0, 'id must be a non-empty string');
  assert.ok(typeof move.version === 'string', 'version must be a string');
  assert.ok(move.defaults && typeof move.defaults === 'object', 'defaults must be an object');
  assert.ok(typeof move.validate === 'function', 'validate must be a function');
  assert.ok(typeof move.size === 'function', 'size must be a function');
  assert.ok(typeof move.frame === 'function', 'frame must be a function');
  assert.ok(typeof move.spans === 'function', 'spans must be a function');
});

test('fixture move: frame(t, d, params, style) returns a non-empty SVG string', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const params = { heading: 'Hello', items: ['one', 'two'] };
  const style = { primary: '#1C36D6', ink: '#161616', paper: '#F2EFE8' };
  const svg = move.frame(0.5, 3.0, params, style);
  assert.ok(typeof svg === 'string' && svg.length > 0, 'frame must return a non-empty string');
  assert.match(svg, /<svg/, 'frame must return an SVG element');
  assert.ok(!/<script/i.test(svg), 'SVG must not contain <script> tags');
});

test('fixture move: frame() is deterministic — two calls with same args return identical SVG', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const params = { heading: 'Deterministic', items: ['a', 'b', 'c'] };
  const style = { primary: '#E63946', ink: '#161616', paper: '#F2EFE8' };
  const svg1 = move.frame(1.2, 3.0, params, style);
  const svg2 = move.frame(1.2, 3.0, params, style);
  assert.equal(svg1, svg2, 'frame must be deterministic');
});

test('fixture move: frame() SVG contains params content (heading appears in output)', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const params = { heading: 'PHP2Shell', items: ['breach', 'exploit'] };
  const style = { primary: '#1C36D6', ink: '#161616', paper: '#F2EFE8' };
  const svg = move.frame(0.1, 3.0, params, style);
  assert.ok(svg.includes('PHP2Shell') || svg.includes('breach'), 'SVG should contain params content');
});

test('fixture move: validate() returns { ok: true } for valid params', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const result = move.validate({ heading: 'Test', items: ['a'] });
  assert.ok(result.ok === true, 'validate must return { ok: true } for valid params');
  assert.ok(result.value && typeof result.value === 'object', 'validate must return value');
});

test('fixture move: size() returns { w, h } with positive integers', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const s = move.size({ heading: 'X', items: [] });
  assert.ok(Number.isInteger(s.w) && s.w > 0, 'size.w must be a positive integer');
  assert.ok(Number.isInteger(s.h) && s.h > 0, 'size.h must be a positive integer');
});

test('fixture move: spans() returns array with at least one entry covering [0, d]', async () => {
  const { move } = await import(pathToFileURL(FIXTURE_MOVE).href);
  const spans = move.spans(3.0, { heading: 'X', items: ['a'] });
  assert.ok(Array.isArray(spans) && spans.length > 0, 'spans must be a non-empty array');
  assert.ok(spans[0].start >= 0, 'first span must start at >= 0');
  assert.ok(spans[spans.length - 1].end <= 3.0, 'last span must end within duration');
});

// ---------------------------------------------------------------------------
// 2. buildAnimatedProject: cards integration
// ---------------------------------------------------------------------------

test('buildAnimatedProject: card host elements are created for scenes with cards', async () => {
  const outDir = makeOutDir('hosts');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_test', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Host element for s1 and s2 (scenes with cards)
  assert.match(html, /id="card_s1"/, 'card host for s1 must be in HTML');
  assert.match(html, /id="card_s2"/, 'card host for s2 must be in HTML');
  // s3 has type:none — no card
  assert.ok(!html.includes('id="card_s3"'), 'card host for s3 must NOT be in HTML (type:none)');
});

test('buildAnimatedProject: CARDS_DATA embedded in HTML has correct start/end per scene', async () => {
  const outDir = makeOutDir('timing');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_timing', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');

  // Extract CARDS_DATA from the HTML
  const match = html.match(/var CARDS_DATA\s*=\s*(\[[\s\S]*?\]);/);
  assert.ok(match, 'CARDS_DATA must be embedded in the HTML as a JS variable');
  const cardsData = JSON.parse(match[1]);

  const s1Card = cardsData.find((c) => c.sceneId === 's1');
  assert.ok(s1Card, 's1 card must be in CARDS_DATA');
  assert.equal(s1Card.start, 0, 's1 card start must be 0');
  assert.equal(s1Card.end, 3.0, 's1 card end must be 3.0');
  assert.equal(s1Card.moveId, 'test-move', 's1 card moveId must match');

  const s2Card = cardsData.find((c) => c.sceneId === 's2');
  assert.ok(s2Card, 's2 card must be in CARDS_DATA');
  assert.equal(s2Card.start, 3.0, 's2 card start must be 3.0');
  assert.equal(s2Card.end, 6.0, 's2 card end must be 6.0');
});

test('buildAnimatedProject: move lib file is copied into assets/moves/', async () => {
  const outDir = makeOutDir('libcopy');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_libcopy', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  const movedFile = path.join(result.projectDir, 'assets', 'moves', 'test-move.js');
  assert.ok(fs.existsSync(movedFile), `move lib file must be copied to assets/moves/test-move.js`);
  // Verify it contains the move contract
  const content = fs.readFileSync(movedFile, 'utf8');
  assert.match(content, /export const move/, 'copied move file must retain ES module export');
});

test('buildAnimatedProject: HTML contains module driver script importing the move', async () => {
  const outDir = makeOutDir('driver');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_driver', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Module driver must be present
  assert.match(html, /<script type="module">/, 'module driver script must be present');
  // Must import from relative local path (not external URL)
  assert.match(html, /from ['"]\.\/assets\/moves\/test-move\.js['"]/, 'move import must use relative local path');
  // Must set _updateCards
  assert.match(html, /_updateCards\s*=\s*function/, '_updateCards function must be assigned');
});

test('buildAnimatedProject: main script calls _updateCards in onUpdate when cards present', async () => {
  const outDir = makeOutDir('hook');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_hook', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Main GSAP onUpdate must call _updateCards
  assert.match(html, /_updateCards\(t\)/, 'onUpdate must call _updateCards(t)');
  // _updateCards must be declared (var or let)
  assert.match(html, /var _updateCards\s*=\s*null/, '_updateCards var must be declared null before timeline setup');
});

test('buildAnimatedProject: project with cards passes checkCompositionUrls (no external URLs)', async () => {
  const outDir = makeOutDir('urlcheck');
  const scenes = defaultScenes();
  const cards  = defaultCards();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_urlcheck', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir, cards, _movesLibDir: FIXTURE_MOVES_LIB,
  });

  // Must not throw — no external URLs in any composition file
  assert.doesNotThrow(
    () => checkCompositionUrls(result.projectDir),
    'project with cards must pass checkCompositionUrls',
  );
});

// ---------------------------------------------------------------------------
// 3. Backward compatibility: no cards when cards param is null
// ---------------------------------------------------------------------------

test('buildAnimatedProject: no card hosts or driver when cards is null (backward compat)', async () => {
  const outDir = makeOutDir('nocard');
  const scenes = defaultScenes();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_cards_none', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir,
    // cards param omitted (defaults to null)
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  assert.ok(!html.includes('id="card_'), 'no card hosts when cards is null');
  assert.ok(!html.includes('<script type="module">'), 'no module driver when cards is null');
  assert.ok(!fs.existsSync(path.join(result.projectDir, 'assets', 'moves')), 'no moves dir when cards is null');
});

// ---------------------------------------------------------------------------
// 4. SVG content is deterministic across two builds
// ---------------------------------------------------------------------------

test('buildAnimatedProject: two builds with same inputs produce bit-identical index.html', async () => {
  const cards  = defaultCards();
  const scenes = defaultScenes();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');
  const baseOpts = {
    db: null, contentId: 'cnt_det', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], cards, _movesLibDir: FIXTURE_MOVES_LIB,
  };

  const r1 = await buildAnimatedProject({ ...baseOpts, outDir: makeOutDir('det1') });
  const r2 = await buildAnimatedProject({ ...baseOpts, outDir: makeOutDir('det2') });

  const html1 = fs.readFileSync(path.join(r1.projectDir, 'index.html'), 'utf8');
  const html2 = fs.readFileSync(path.join(r2.projectDir, 'index.html'), 'utf8');

  // Strip any directory-specific absolute paths before comparing (project dir names differ)
  const norm = (s) => s.replace(/cnt_det-[^"'\s]*/g, 'cnt_det');
  assert.equal(norm(html1), norm(html2), 'two builds with same inputs must produce identical HTML (modulo dir name)');
});

// ---------------------------------------------------------------------------
// M1: Injection guards — moveId allowlist, sceneId validation, safeJson
// ---------------------------------------------------------------------------

test('M1: buildAnimatedProject rejects a card with a moveId that fails the allowlist regex', async () => {
  const scenes = defaultScenes();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  await assert.rejects(
    () => buildAnimatedProject({
      db: null, contentId: 'cnt_m1_move', scenes, voiceFile: null,
      mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
      duration, blinks: [], outDir: makeOutDir('m1-bad-moveId'),
      cards: [
        {
          sceneId: 's1',
          moveId: '../../../evil-script',  // path traversal
          params: { heading: 'Test', items: [] },
          libFile: FIXTURE_MOVE,
        },
      ],
    }),
    (err) => {
      assert.ok(err.status === 422 || err.message?.match(/moveId|invalid|allowlist|illegal/i));
      return true;
    },
  );
});

test('M1: buildAnimatedProject rejects a card with a sceneId that fails validation', async () => {
  const scenes = defaultScenes();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');

  await assert.rejects(
    () => buildAnimatedProject({
      db: null, contentId: 'cnt_m1_scene', scenes, voiceFile: null,
      mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
      duration, blinks: [], outDir: makeOutDir('m1-bad-sceneId'),
      cards: [
        {
          sceneId: '<script>alert(1)</script>',  // XSS attempt
          moveId: 'test-move',
          params: { heading: 'Test', items: [] },
          libFile: FIXTURE_MOVE,
        },
      ],
    }),
    (err) => {
      assert.ok(err.status === 422 || err.message?.match(/sceneId|invalid/i));
      return true;
    },
  );
});

test('M1: JSON-in-script in HTML has U+2028 and < escaped via safeJson', async () => {
  const scenes = defaultScenes();
  const fps = 30; const duration = 9.0; const nFrames = Math.ceil(duration * fps);
  const mouthCues = new Array(nFrames).fill('X');
  // Use a param value containing U+2028 (line separator) and < (script injection)
  const dangerousHeading = 'Hello World</script><script>alert(1)';
  const outDir = makeOutDir('m1-safejson');

  const result = await buildAnimatedProject({
    db: null, contentId: 'cnt_m1_json', scenes, voiceFile: null,
    mouthCues, rigConfig: { rigDir: FIXTURE_RIG_DIR, gsapPath: FIXTURE_GSAP, fps },
    duration, blinks: [], outDir,
    _movesLibDir: FIXTURE_MOVES_LIB,
    cards: [
      {
        sceneId: 's1',
        moveId: 'test-move',
        params: { heading: dangerousHeading, items: [] },
        libFile: FIXTURE_MOVE,
      },
    ],
  });

  const html = fs.readFileSync(path.join(result.projectDir, 'index.html'), 'utf8');
  // Raw </script> must not appear in a script block (would break parsing)
  assert.ok(!html.includes('</script><script>'), 'raw </script> must not appear in script context');
  // Raw U+2028 must not appear in JSON-in-script (line separator breaks JS string literals)
  assert.ok(!html.includes(' '), 'raw U+2028 must be escaped in script context');
});
