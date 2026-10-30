// Tests for src/moves/shared/motion.js — @aipop_up motion language.
// TDD: written BEFORE the implementation file exists.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/moves-motion.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * High-precision bisection reference for cubic-bezier at a given input x.
 * Solves B_x(t) = x then returns B_y(t).
 * Cubic Bezier: P0=(0,0), P1=(x1,y1), P2=(x2,y2), P3=(1,1)
 */
function cubicBezierRef(x1, y1, x2, y2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1;
  const dx = 3 * (x2 - 2 * x1);
  const ex = 1 - 3 * x2 + 3 * x1;
  const cy_ = 3 * y1;
  const dy_ = 3 * (y2 - 2 * y1);
  const ey_ = 1 - 3 * y2 + 3 * y1;
  const sampleX = (t) => cx * t + dx * t * t + ex * t * t * t;
  const sampleY = (t) => cy_ * t + dy_ * t * t + ey_ * t * t * t;

  // High-precision bisection (50 iterations → error < 2^-50 ≈ 1e-15)
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (sampleX(mid) < x) lo = mid;
    else hi = mid;
  }
  return sampleY((lo + hi) / 2);
}

// ── import motion.js ─────────────────────────────────────────────────────────

const {
  cubicBezier,
  pop,
  settle,
  snap,
  float: floatEase,
  spring,
  DURATIONS,
  STAGGER,
  popIn,
  slideUp,
  typeIn,
  drawIn,
  stamp,
  fadeOut,
  slideDown,
  handOff,
  DEPTH,
  TYPE_SCALE,
  FACE_ZONES,
  SFX,
  styleTokens,
} = await import('../src/moves/shared/motion.js');

// ── cubicBezier factory ───────────────────────────────────────────────────────

test('cubicBezier: factory returns a function', () => {
  const ease = cubicBezier(0.34, 1.56, 0.64, 1);
  assert.strictEqual(typeof ease, 'function');
});

test('cubicBezier: f(0) === 0 for all named eases', () => {
  const cases = [
    ['pop',    cubicBezier(0.34, 1.56, 0.64, 1)],
    ['settle', cubicBezier(0.16, 1.0,  0.3,  1)],
    ['snap',   cubicBezier(0.25, 0.46, 0.45, 0.94)],
    ['float',  cubicBezier(0.37, 0,    0.63, 1)],
  ];
  for (const [name, fn] of cases) {
    assert.strictEqual(fn(0), 0, `${name}(0) must be 0`);
  }
});

test('cubicBezier: f(1) === 1 for all named eases', () => {
  const cases = [
    ['pop',    cubicBezier(0.34, 1.56, 0.64, 1)],
    ['settle', cubicBezier(0.16, 1.0,  0.3,  1)],
    ['snap',   cubicBezier(0.25, 0.46, 0.45, 0.94)],
    ['float',  cubicBezier(0.37, 0,    0.63, 1)],
  ];
  for (const [name, fn] of cases) {
    assert.strictEqual(fn(1), 1, `${name}(1) must be 1`);
  }
});

// Solver accuracy: compare against high-precision bisection reference at 5 points.
const POP_PARAMS     = [0.34, 1.56, 0.64, 1];
const SETTLE_PARAMS  = [0.16, 1.0,  0.3,  1];
const SNAP_PARAMS    = [0.25, 0.46, 0.45, 0.94];
const FLOAT_PARAMS   = [0.37, 0,    0.63, 1];

const SAMPLE_XS = [0.1, 0.3, 0.5, 0.7, 0.9];
const SOLVER_TOL = 1e-3;

for (const [name, params] of [
  ['pop',    POP_PARAMS],
  ['settle', SETTLE_PARAMS],
  ['snap',   SNAP_PARAMS],
  ['float',  FLOAT_PARAMS],
]) {
  const [x1, y1, x2, y2] = params;
  const fn = cubicBezier(x1, y1, x2, y2);
  for (const x of SAMPLE_XS) {
    test(`cubicBezier solver: ${name}(${x}) within ${SOLVER_TOL} of bisection reference`, () => {
      const ref = cubicBezierRef(x1, y1, x2, y2, x);
      const got = fn(x);
      assert.ok(
        Math.abs(got - ref) < SOLVER_TOL,
        `${name}(${x}): got ${got.toFixed(6)}, ref ${ref.toFixed(6)}, diff ${Math.abs(got - ref).toFixed(6)} > ${SOLVER_TOL}`,
      );
    });
  }
}

// ── Named easings ─────────────────────────────────────────────────────────────

test('pop(0) === 0, pop(1) === 1', () => {
  assert.strictEqual(pop(0), 0);
  assert.strictEqual(pop(1), 1);
});

test('settle(0) === 0, settle(1) === 1', () => {
  assert.strictEqual(settle(0), 0);
  assert.strictEqual(settle(1), 1);
});

test('snap(0) === 0, snap(1) === 1', () => {
  assert.strictEqual(snap(0), 0);
  assert.strictEqual(snap(1), 1);
});

test('float(0) === 0, float(1) === 1', () => {
  assert.strictEqual(floatEase(0), 0);
  assert.strictEqual(floatEase(1), 1);
});

// Catalogue validation rule: pop must overshoot above 1.0 at some midpoint
test('pop: overshoots above 1.0 around the middle (catalogue validation)', () => {
  // Sample at 0.3, 0.4, 0.5, 0.6
  const mids = [0.3, 0.4, 0.5, 0.6];
  const maxVal = Math.max(...mids.map(pop));
  assert.ok(maxVal > 1.0, `pop max in [0.3..0.6] = ${maxVal.toFixed(4)}, expected > 1.0`);
});

// Catalogue note says ~0.85 at t=0.5 but that is a documentation error:
// cubic-bezier(0.16, 1.0, 0.3, 1) has both y-control-points at 1.0, making it a
// very fast ease-out — the actual value at x=0.5 is ~0.97.
// We verify the correct mathematical property: settle is > 0.90 at t=0.5
// (it reaches its target quickly, much faster than linear).
test('settle(0.5) > 0.90 (fast ease-out — both y control points at 1.0)', () => {
  const v = settle(0.5);
  assert.ok(v > 0.90, `settle(0.5) = ${v.toFixed(4)}, expected > 0.90 (fast ease-out)`);
});

// Catalogue rule: snap(0.5) ≈ 0.70 (±0.08 tolerance)
test('snap(0.5) ≈ 0.70 per catalogue spec', () => {
  const v = snap(0.5);
  assert.ok(Math.abs(v - 0.70) < 0.08, `snap(0.5) = ${v.toFixed(4)}, expected ~0.70`);
});

// Catalogue rule: float(0.5) ≈ 0.5 (±0.04 tolerance — smooth and cyclical)
test('float(0.5) ≈ 0.5 per catalogue spec', () => {
  const v = floatEase(0.5);
  assert.ok(Math.abs(v - 0.5) < 0.04, `float(0.5) = ${v.toFixed(4)}, expected ~0.5`);
});

// ── Spring helper ─────────────────────────────────────────────────────────────

test('spring: returns a function', () => {
  const s = spring(200, 20);
  assert.strictEqual(typeof s, 'function');
});

test('spring: f(0) === 0', () => {
  const s = spring(200, 20);
  assert.strictEqual(s(0), 0);
});

test('spring: f(1) === 1', () => {
  const s = spring(200, 20);
  assert.strictEqual(s(1), 1);
});

test('spring: default (underdamped) overshoots above 1.0 at some midpoint', () => {
  // Default params should be underdamped → overshoot
  const s = spring(200, 20);
  const mids = [0.2, 0.3, 0.4, 0.5, 0.6];
  const maxVal = Math.max(...mids.map(s));
  assert.ok(maxVal > 1.0, `spring(200,20) max in [0.2..0.6] = ${maxVal.toFixed(4)}, expected > 1.0 (underdamped)`);
});

test('spring: deterministic — same stiffness/damping same output', () => {
  const s1 = spring(300, 25);
  const s2 = spring(300, 25);
  for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    assert.strictEqual(s1(t), s2(t), `spring(300,25)(${t}) must be deterministic`);
  }
});

// ── Duration scale ────────────────────────────────────────────────────────────

test('DURATIONS: has micro / short / medium / long', () => {
  assert.ok(typeof DURATIONS.micro  === 'number', 'micro must be a number');
  assert.ok(typeof DURATIONS.short  === 'number', 'short must be a number');
  assert.ok(typeof DURATIONS.medium === 'number', 'medium must be a number');
  assert.ok(typeof DURATIONS.long   === 'number', 'long must be a number');
});

test('DURATIONS: ordered micro < short < medium < long', () => {
  assert.ok(DURATIONS.micro < DURATIONS.short,  'micro < short');
  assert.ok(DURATIONS.short < DURATIONS.medium, 'short < medium');
  assert.ok(DURATIONS.medium < DURATIONS.long,  'medium < long');
});

test('DURATIONS.micro is in catalogue range 4–6f at 30fps (0.133–0.2s)', () => {
  assert.ok(DURATIONS.micro >= 4/30 - 0.001 && DURATIONS.micro <= 6/30 + 0.001,
    `micro ${DURATIONS.micro.toFixed(3)} out of range [${(4/30).toFixed(3)}, ${(6/30).toFixed(3)}]`);
});

test('DURATIONS.short is in catalogue range 9–12f at 30fps (0.3–0.4s)', () => {
  assert.ok(DURATIONS.short >= 9/30 - 0.001 && DURATIONS.short <= 12/30 + 0.001,
    `short ${DURATIONS.short.toFixed(3)} out of range [${(9/30).toFixed(3)}, ${(12/30).toFixed(3)}]`);
});

test('DURATIONS.medium is in catalogue range 15–21f at 30fps (0.5–0.7s)', () => {
  assert.ok(DURATIONS.medium >= 15/30 - 0.001 && DURATIONS.medium <= 21/30 + 0.001,
    `medium ${DURATIONS.medium.toFixed(3)} out of range [${(15/30).toFixed(3)}, ${(21/30).toFixed(3)}]`);
});

test('DURATIONS.long is in catalogue range 27–45f at 30fps (0.9–1.5s)', () => {
  assert.ok(DURATIONS.long >= 27/30 - 0.001 && DURATIONS.long <= 45/30 + 0.001,
    `long ${DURATIONS.long.toFixed(3)} out of range [${(27/30).toFixed(3)}, ${(45/30).toFixed(3)}]`);
});

// ── Stagger rule ──────────────────────────────────────────────────────────────

test('STAGGER: has item / section / radial / max', () => {
  assert.ok(typeof STAGGER.item    === 'number');
  assert.ok(typeof STAGGER.section === 'number');
  assert.ok(typeof STAGGER.radial  === 'number');
  assert.ok(typeof STAGGER.max     === 'number');
});

test('STAGGER.item is 3 frames at 30fps (0.1s)', () => {
  assert.ok(Math.abs(STAGGER.item - 3/30) < 0.001, `item stagger = ${STAGGER.item.toFixed(4)}, expected ${(3/30).toFixed(4)}`);
});

test('STAGGER.max ≤ 0.3s (catalogue: never stagger > 0.3s)', () => {
  assert.ok(STAGGER.max <= 0.301, `max stagger ${STAGGER.max} must be ≤ 0.3s`);
});

// ── Entrance helpers ──────────────────────────────────────────────────────────

test('popIn: returns object with opacity/translateX/translateY/scale/rotate at t=0.5', () => {
  const r = popIn(0.5);
  assert.ok(typeof r.opacity    === 'number', 'opacity must be number');
  assert.ok(typeof r.translateX === 'number', 'translateX must be number');
  assert.ok(typeof r.translateY === 'number', 'translateY must be number');
  assert.ok(typeof r.scale      === 'number', 'scale must be number');
  assert.ok(typeof r.rotate     === 'number', 'rotate must be number');
});

test('popIn(0): opacity === 0 and scale < 0.5 (before entrance)', () => {
  const r = popIn(0);
  assert.strictEqual(r.opacity, 0, 'popIn(0).opacity must be 0');
  assert.ok(r.scale < 0.5, `popIn(0).scale = ${r.scale}, expected < 0.5`);
});

test('popIn(1): opacity === 1 and scale === 1.0 (fully visible)', () => {
  const r = popIn(1);
  assert.strictEqual(r.opacity, 1, 'popIn(1).opacity must be 1');
  assert.strictEqual(r.scale, 1.0, 'popIn(1).scale must be 1.0');
});

test('popIn: scale overshoots above 1.0 at some midpoint (pop easing)', () => {
  const mids = [0.3, 0.4, 0.5, 0.6];
  const maxScale = Math.max(...mids.map((t) => popIn(t).scale));
  assert.ok(maxScale > 1.0, `popIn max scale in [0.3..0.6] = ${maxScale.toFixed(4)}, expected > 1.0`);
});

test('popIn: deterministic', () => {
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const a = popIn(t);
    const b = popIn(t);
    assert.strictEqual(a.opacity, b.opacity, `popIn(${t}).opacity not deterministic`);
    assert.strictEqual(a.scale,   b.scale,   `popIn(${t}).scale not deterministic`);
  }
});

test('slideUp(0): translateY > 0 and opacity === 0', () => {
  const r = slideUp(0);
  assert.ok(r.translateY > 0, `slideUp(0).translateY = ${r.translateY}, expected > 0 (+40px)`);
  assert.strictEqual(r.opacity, 0);
});

test('slideUp(1): translateY === 0 and opacity === 1', () => {
  const r = slideUp(1);
  assert.strictEqual(r.translateY, 0, 'slideUp(1).translateY must be 0');
  assert.strictEqual(r.opacity, 1, 'slideUp(1).opacity must be 1');
});

test('slideUp: deterministic', () => {
  for (const t of [0, 0.5, 1]) {
    assert.deepStrictEqual(slideUp(t), slideUp(t));
  }
});

test('typeIn: charIndex=0 appears at start, last char appears near end', () => {
  const total = 5;
  // char 0 appears immediately
  const r0 = typeIn(0, total, 0.01);
  assert.strictEqual(r0.opacity, 1, 'first char should appear at t≈0');
  // last char (index 4) should not appear at t=0
  const r4_early = typeIn(4, total, 0.01);
  assert.strictEqual(r4_early.opacity, 0, 'last char should not appear at t≈0');
  // last char should appear at t=1
  const r4_late = typeIn(4, total, 1);
  assert.strictEqual(r4_late.opacity, 1, 'last char should appear at t=1');
});

test('typeIn: deterministic', () => {
  assert.deepStrictEqual(typeIn(2, 5, 0.5), typeIn(2, 5, 0.5));
});

test('drawIn(0).strokeProgress === 0 (no stroke yet)', () => {
  const r = drawIn(0);
  assert.strictEqual(r.strokeProgress, 0);
});

test('drawIn(1).strokeProgress === 1 (fully drawn)', () => {
  const r = drawIn(1);
  assert.strictEqual(r.strokeProgress, 1);
});

test('stamp: scale starts > 1.0 (overshooting from large → target)', () => {
  // stamp goes 1.5 → settle at 1.0; at t=0 scale should be near 1.5
  const r = stamp(0);
  assert.ok(r.scale > 1.0, `stamp(0).scale = ${r.scale}, expected > 1.0`);
});

test('stamp(1): scale is 1.0 and rotate is 0', () => {
  const r = stamp(1);
  assert.strictEqual(r.scale, 1.0);
  assert.strictEqual(r.rotate, 0);
});

test('stamp: deterministic', () => {
  assert.deepStrictEqual(stamp(0.5), stamp(0.5));
});

// ── Exit helpers ──────────────────────────────────────────────────────────────

test('fadeOut(0): opacity === 1', () => {
  assert.strictEqual(fadeOut(0).opacity, 1);
});

test('fadeOut(1): opacity === 0', () => {
  assert.strictEqual(fadeOut(1).opacity, 0);
});

test('slideDown(0): translateY === 0, opacity === 1', () => {
  const r = slideDown(0);
  assert.strictEqual(r.translateY, 0);
  assert.strictEqual(r.opacity, 1);
});

test('slideDown(1): translateY > 0 (moved down), opacity === 0', () => {
  const r = slideDown(1);
  assert.ok(r.translateY > 0, `slideDown(1).translateY = ${r.translateY}, expected > 0`);
  assert.strictEqual(r.opacity, 0);
});

test('handOff: moves in specified direction', () => {
  const left  = handOff('left',  1);
  const right = handOff('right', 1);
  assert.ok(left.translateX  < 0, 'handOff left should move translateX negative');
  assert.ok(right.translateX > 0, 'handOff right should move translateX positive');
});

test('handOff(dir, 0): translateX === 0, translateY === 0, opacity === 1', () => {
  const r = handOff('left', 0);
  assert.strictEqual(r.translateX, 0);
  assert.strictEqual(r.translateY, 0);
  assert.strictEqual(r.opacity, 1);
});

// ── Depth tokens ──────────────────────────────────────────────────────────────

test('DEPTH: has all 6 layers', () => {
  for (const key of ['ground', 'media', 'presenter', 'mainCard', 'accent', 'caption']) {
    assert.ok(Object.hasOwn(DEPTH, key), `DEPTH missing layer: ${key}`);
  }
});

test('DEPTH.mainCard.shadow: has dx/dy/stdDeviation/color/opacity', () => {
  const s = DEPTH.mainCard.shadow;
  assert.ok(s !== null, 'mainCard shadow must not be null');
  assert.ok(typeof s.dx === 'number', 'shadow.dx must be number');
  assert.ok(typeof s.dy === 'number', 'shadow.dy must be number');
  assert.ok(typeof s.stdDeviation === 'number', 'shadow.stdDeviation must be number');
  assert.ok(typeof s.color === 'string', 'shadow.color must be string');
  assert.ok(typeof s.opacity === 'number', 'shadow.opacity must be number');
});

test('DEPTH.ground and media and presenter have no shadow (null)', () => {
  assert.strictEqual(DEPTH.ground.shadow,    null);
  assert.strictEqual(DEPTH.media.shadow,     null);
  assert.strictEqual(DEPTH.presenter.shadow, null);
});

test('DEPTH.mainCard.shadow.dy equals catalogue spec (16px)', () => {
  assert.strictEqual(DEPTH.mainCard.shadow.dy, 16);
});

test('DEPTH.accent.shadow.dy equals catalogue spec (8px)', () => {
  assert.strictEqual(DEPTH.accent.shadow.dy, 8);
});

test('DEPTH: z values are 0..5 in order', () => {
  const layers = [
    ['ground', 0], ['media', 1], ['presenter', 2],
    ['mainCard', 3], ['accent', 4], ['caption', 5],
  ];
  for (const [key, expected] of layers) {
    assert.strictEqual(DEPTH[key].z, expected, `DEPTH.${key}.z must be ${expected}`);
  }
});

// ── Type scale ────────────────────────────────────────────────────────────────

test('TYPE_SCALE: minimum readable is 28px', () => {
  assert.strictEqual(TYPE_SCALE.minimum, 28);
});

test('TYPE_SCALE.heroTitle: min ≥ 144 and max ≤ 180 and weight 800', () => {
  assert.ok(TYPE_SCALE.heroTitle.min >= 144 && TYPE_SCALE.heroTitle.max <= 180);
  assert.strictEqual(TYPE_SCALE.heroTitle.weight, 800);
});

// ── Face zones ────────────────────────────────────────────────────────────────

test('FACE_ZONES: has caption / card / face / lower', () => {
  for (const key of ['caption', 'card', 'face', 'lower']) {
    assert.ok(Object.hasOwn(FACE_ZONES, key), `FACE_ZONES missing: ${key}`);
  }
});

test('FACE_ZONES.caption starts at y=0, FACE_ZONES.card starts at y=160', () => {
  assert.strictEqual(FACE_ZONES.caption.y, 0);
  assert.strictEqual(FACE_ZONES.card.y, 160);
});

test('FACE_ZONES.face starts at y=700 (presenter zone start)', () => {
  assert.strictEqual(FACE_ZONES.face.y, 700);
});

test('FACE_ZONES: zones do not overlap (card ends before face begins)', () => {
  const card = FACE_ZONES.card;
  assert.ok(card.y + card.h <= FACE_ZONES.face.y,
    `card zone y=${card.y} h=${card.h} must end before face y=${FACE_ZONES.face.y}`);
});

// ── SFX table ─────────────────────────────────────────────────────────────────

test('SFX: has popIn / stamp / countUp / tick / hardCut entries', () => {
  for (const key of ['popIn', 'stamp', 'countUp', 'tick', 'hardCut']) {
    assert.ok(Object.hasOwn(SFX, key), `SFX missing: ${key}`);
  }
});

test('SFX: each entry has sound and timing strings', () => {
  for (const [key, val] of Object.entries(SFX)) {
    assert.ok(typeof val.sound === 'string', `SFX.${key}.sound must be string`);
    assert.ok(typeof val.timing === 'string', `SFX.${key}.timing must be string`);
  }
});

// ── styleTokens ───────────────────────────────────────────────────────────────
const { cardStyle } = await import('../src/media/card-style.js');

test('styleTokens: merges accent, ink, panel from cardStyle', () => {
  const cs = cardStyle('blue');
  const tokens = styleTokens(cs);
  assert.strictEqual(tokens.accent, cs.accent, 'accent must come from cardStyle');
  assert.strictEqual(tokens.ink, cs.ink, 'ink must come from cardStyle');
  assert.strictEqual(tokens.panel, cs.panel, 'panel must come from cardStyle');
});

test('styleTokens: does not mutate the input cardStyle', () => {
  const cs = cardStyle('pink');
  const before = cs.accent;
  styleTokens(cs);
  assert.strictEqual(cs.accent, before, 'styleTokens must not mutate cardStyle');
});

test('styleTokens: returns tokens for all three card styles', () => {
  for (const id of ['blue', 'pink', 'neo']) {
    const cs = cardStyle(id);
    const t = styleTokens(cs);
    assert.ok(typeof t.accent === 'string', `${id} tokens.accent must be a string`);
  }
});

// ── Purity + import lint ──────────────────────────────────────────────────────
const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/moves');
const MOTION_FILE = path.join(ROOT, 'shared', 'motion.js');

test('motion.js: file exists', () => {
  assert.ok(fs.existsSync(MOTION_FILE), `${MOTION_FILE} does not exist`);
});

test('motion.js: no forbidden patterns (Date/Math.random/fetch/@keyframes/animation:/foreignObject)', () => {
  const raw = fs.readFileSync(MOTION_FILE, 'utf8');
  // Strip single-line comments before checking
  const src = raw.split('\n').map((line) => line.replace(/\/\/.*$/, '')).join('\n');
  const FORBIDDEN = [
    { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date' },
    { pattern: /Math\.random\b/, label: 'Math.random' },
    { pattern: /\bfetch\(/, label: 'fetch(' },
    { pattern: /@keyframes/, label: '@keyframes' },
    { pattern: /animation\s*:/, label: 'animation:' },
    { pattern: /foreignObject/, label: 'foreignObject' },
  ];
  for (const { pattern, label } of FORBIDDEN) {
    assert.doesNotMatch(src, pattern, `motion.js contains forbidden: ${label}`);
  }
});

test('motion.js: all imports are relative and resolve within src/moves', () => {
  const src = fs.readFileSync(MOTION_FILE, 'utf8');
  const IMPORT_RE = /\bfrom\s+['"]([^'"]+)['"]/g;
  const ALLOWED_ROOTS = [
    path.join(ROOT, 'lib'),
    path.join(ROOT, 'shared'),
  ];
  let match;
  while ((match = IMPORT_RE.exec(src)) !== null) {
    const specifier = match[1];
    assert.ok(
      specifier.startsWith('./') || specifier.startsWith('../'),
      `motion.js import "${specifier}" must be relative`,
    );
    const base = specifier.endsWith('.js') ? specifier : `${specifier}.js`;
    const resolved = path.resolve(path.dirname(MOTION_FILE), base);
    const inside = ALLOWED_ROOTS.some(
      (r) => resolved.startsWith(r + path.sep) || resolved.startsWith(r + '/'),
    );
    assert.ok(
      inside,
      `motion.js import "${specifier}" resolves outside src/moves/lib or shared`,
    );
  }
});
