// Purity lint: move lib modules must not use Date, Math.random, fetch, or CSS animations.
// Uses the fixture move (real lib moves are written in parallel; tests use the fixture).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The purity contract all moves must satisfy
const BANNED = [
  { pattern: /\bDate\b/, label: 'Date' },
  { pattern: /\bMath\.random\b/, label: 'Math.random' },
  { pattern: /\bfetch\b/, label: 'fetch' },
  { pattern: /animation\s*:/i, label: 'CSS animation property' },
  { pattern: /keyframe/i, label: 'CSS @keyframes' },
];

/** Strip // line comments and block comments before scanning, so mentions in doc-comments don't trigger. */
function stripComments(src) {
  // Replace block comments with spaces, then line comments
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    .replace(/\/\/[^\n]*/g, '');
}

function checkPurity(src, filePath) {
  const code = stripComments(src);
  const issues = [];
  for (const { pattern, label } of BANNED) {
    if (pattern.test(code)) issues.push(`${label} found in ${path.basename(filePath)}`);
  }
  return issues;
}

test('fixture move is pure (no Date/Math.random/fetch/CSS)', () => {
  const fixturePath = path.join(import.meta.dirname, 'fixtures', 'moves', 'count-up-fixture.js');
  const src = fs.readFileSync(fixturePath, 'utf8');
  const issues = checkPurity(src, fixturePath);
  assert.deepEqual(issues, [], `Purity violations: ${issues.join('; ')}`);
});

test('fixture move exports valid contract shape', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  assert.ok(typeof move.id === 'string', 'id must be string');
  assert.ok(typeof move.version === 'number', 'version must be number');
  assert.ok(typeof move.defaults === 'object', 'defaults must be object');
  assert.ok(typeof move.validate === 'function', 'validate must be function');
  assert.ok(typeof move.size === 'function', 'size must be function');
  assert.ok(typeof move.frame === 'function', 'frame must be function');
  assert.ok(typeof move.spans === 'function', 'spans must be function');
});

test('validate returns {ok:true} for valid params and {ok:false,reason} for invalid', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  const good = { ...move.defaults };
  assert.deepEqual(move.validate(good), { ok: true });
  const bad = { ...move.defaults, to: 'not-a-number' };
  const result = move.validate(bad);
  assert.equal(result.ok, false);
  assert.ok(typeof result.reason === 'string', 'reason must be a string');
});

test('size returns {w, h} in output pixels', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  const s = move.size(move.defaults);
  assert.ok(typeof s.w === 'number' && s.w > 0, 'w must be positive number');
  assert.ok(typeof s.h === 'number' && s.h > 0, 'h must be positive number');
});

test('frame returns a valid SVG string', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  const svg = move.frame(0, 1, move.defaults, {});
  assert.ok(typeof svg === 'string', 'frame must return a string');
  assert.ok(svg.includes('<svg'), 'frame must return an SVG string');
});

test('frame is deterministic: same inputs produce same output', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  const a = move.frame(0.3, 1, move.defaults, {});
  const b = move.frame(0.3, 1, move.defaults, {});
  assert.equal(a, b, 'frame must be deterministic');
});

test('spans returns array of [t0,t1] pairs', async () => {
  const { move } = await import('./fixtures/moves/count-up-fixture.js');
  const spans = move.spans(1, move.defaults);
  assert.ok(Array.isArray(spans), 'spans must return an array');
  assert.ok(spans.length > 0, 'spans must be non-empty');
  for (const [t0, t1] of spans) {
    assert.ok(typeof t0 === 'number' && typeof t1 === 'number', 'each span must be [number, number]');
    assert.ok(t1 >= t0, 't1 must be >= t0');
  }
});

test('purity lint over lib/ directory if it exists', async () => {
  const libDir = path.join(import.meta.dirname, '..', 'src', 'moves', 'lib');
  if (!fs.existsSync(libDir)) return; // lib not yet populated (parallel agent's work)
  const files = fs.readdirSync(libDir).filter((n) => n.endsWith('.js'));
  const violations = [];
  for (const name of files) {
    const src = fs.readFileSync(path.join(libDir, name), 'utf8');
    violations.push(...checkPurity(src, name));
  }
  assert.deepEqual(violations, [], `Purity violations in lib/: ${violations.join('; ')}`);
});
