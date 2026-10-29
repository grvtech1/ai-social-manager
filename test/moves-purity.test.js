// Purity lint for all move modules: they must be browser + Node safe.
// No Date, Math.random, fetch, @keyframes, animation: (CSS animation is not SVG animation; resvg drops it).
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
