// Purity lint for all move modules: they must be browser + Node safe.
// No Date, Math.random, fetch, @keyframes, animation: (CSS animation is not SVG animation; resvg drops it).
// All imports must be relative and resolve inside src/moves/lib or src/moves/shared.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/moves');
const LIBS = [
  path.join(ROOT, 'shared', 'ease.js'),
  path.join(ROOT, 'lib', 'progress-chip.js'),
  path.join(ROOT, 'lib', 'checklist.js'),
  path.join(ROOT, 'lib', 'step-card.js'),
  path.join(ROOT, 'lib', 'count-up.js'),
  path.join(ROOT, 'lib', 'workflow-card.js'),
  path.join(ROOT, 'director', 'rules.js'),
];

const FORBIDDEN = [
  { pattern: /\bnew Date\b|\bDate\.now\b|\bDate\.parse\b/, label: 'Date' },
  { pattern: /Math\.random\b/, label: 'Math.random' },
  { pattern: /\bfetch\(/, label: 'fetch(' },
  { pattern: /@keyframes/, label: '@keyframes' },
  { pattern: /animation\s*:/, label: 'animation:' },
  { pattern: /foreignObject/, label: 'foreignObject' },
];

for (const file of LIBS) {
  const name = path.relative(ROOT, file);
  test(`purity: ${name} has no forbidden patterns`, () => {
    assert.ok(fs.existsSync(file), `${file} does not exist yet`);
    const raw = fs.readFileSync(file, 'utf8');
    // Strip single-line comments (// …) so comment docs don't trip the lint.
    const src = raw.split('\n').map((line) => line.replace(/\/\/.*$/, '')).join('\n');
    for (const { pattern, label } of FORBIDDEN) {
      assert.doesNotMatch(src, pattern, `${name} contains forbidden ${label}`);
    }
  });
}

// ── Import-purity lint ────────────────────────────────────────────────────────
// Every import in src/moves/lib/*.js and src/moves/shared/*.js must:
//   1. Be a relative specifier (starts with ./ or ../)
//   2. Resolve inside src/moves/lib or src/moves/shared
// This prevents moves from pulling in node:fs, opentype.js, config.js etc.,
// which 404 in the browser when the editor loads /moves/lib/*.js directly.

const ALLOWED_ROOTS = [
  path.join(ROOT, 'lib'),
  path.join(ROOT, 'shared'),
];

// Collect all .js files in lib/ and shared/ (not director/ which is server-only).
const SCAN_FILES = [
  ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, 'lib', f)),
  ...fs.readdirSync(path.join(ROOT, 'shared')).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, 'shared', f)),
];

// Match static import specifiers: import ... from 'specifier'
const IMPORT_RE = /\bfrom\s+['"]([^'"]+)['"]/g;

for (const file of SCAN_FILES) {
  const name = path.relative(ROOT, file);
  test(`import-purity: ${name} only imports from within src/moves`, () => {
    const src = fs.readFileSync(file, 'utf8');
    // Reset lastIndex before each use
    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(src)) !== null) {
      const specifier = match[1];

      // Must be relative
      assert.ok(
        specifier.startsWith('./') || specifier.startsWith('../'),
        `${name}: import "${specifier}" must be relative (no node: or bare package imports)`,
      );

      // Must resolve inside src/moves/lib or src/moves/shared
      // Normalise: add .js if no extension to match the filesystem check
      const base = specifier.endsWith('.js') ? specifier : `${specifier}.js`;
      const resolved = path.resolve(path.dirname(file), base);
      const inside = ALLOWED_ROOTS.some(
        (r) => resolved.startsWith(r + path.sep) || resolved.startsWith(r + '/'),
      );
      assert.ok(
        inside,
        `${name}: import "${specifier}" resolves to ${path.relative(ROOT, resolved)} — outside src/moves/lib or src/moves/shared`,
      );
    }
  });
}

// ── Metrics agreement ─────────────────────────────────────────────────────────
// The browser-safe measure() in src/moves/shared/metrics.js must agree with
// the Node-only fonts.js measure() to within 2% for all test strings.
// This prevents the metrics table from silently drifting from the real advances.

const AGREE_STRINGS = [
  'Hello World', '₹40,000', 'Kaam karo aur result dekho', 'CHECKLIST',
  'Step 2/5', '40 hazaar', '1.2 lakh', '2 crore',
  'Pehla item: Apna Google account open karo', 'A',
];
const AGREE_SIZES = [30, 32, 48, 96];
const AGREE_WEIGHTS = [400, 700, 800];
const MAX_DRIFT = 0.02; // 2 %

const { measure: safeMeasure } = await import('../src/moves/shared/metrics.js');
const { measure: nodeMeasure } = await import('../src/media/fonts.js');

for (const text of AGREE_STRINGS) {
  for (const weight of AGREE_WEIGHTS) {
    test(`metrics-agree: measure("${text.slice(0, 20)}", w=${weight})`, () => {
      for (const size of AGREE_SIZES) {
        const safe = safeMeasure(text, size, weight);
        const node = nodeMeasure(text, size, weight);
        if (node === 0) continue; // empty or zero-width — skip
        const drift = Math.abs(safe - node) / node;
        assert.ok(
          drift <= MAX_DRIFT,
          `measure("${text.slice(0, 20)}", ${size}, ${weight}): `
          + `safe=${safe.toFixed(2)} node=${node.toFixed(2)} drift=${(drift * 100).toFixed(2)}% > 2%`,
        );
      }
    });
  }
}
