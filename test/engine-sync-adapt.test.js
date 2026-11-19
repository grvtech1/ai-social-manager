// The path rules that test/engine/sync-from-upstream.mjs applies to the copied runner tests (only how a file finds the engine changes).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptTest } from './engine/sync-from-upstream.mjs';

const DIRNAME = 'path.dirname(fileURLToPath(import.meta.url))';

test('R2: a test directly in test/ that goes one folder up reaches the engine folder', () => {
  assert.equal(adaptTest('x.test.mjs', `const RUNNER = path.join(${DIRNAME}, '..');`),
    `const RUNNER = path.join(${DIRNAME}, '..', '..', 'src', 'reels', 'engine');`);
  assert.equal(adaptTest('x.test.mjs', "const R = path.join(HERE, '..');"), "const R = path.join(HERE, '..', '..', 'src', 'reels', 'engine');");
});

test('R1: imports of a runner tool with a digit in its name and of vendor-stage/ reach the engine folder', () => {
  assert.equal(adaptTest('barv2.test.mjs', "import { BAR_V2 } from '../bar-v2.mjs';"), "import { BAR_V2 } from '../../src/reels/engine/bar-v2.mjs';");
  assert.equal(adaptTest('meta.test.mjs', "import { metaFrom } from '../vendor-stage/core/meta.js';"),
    "import { metaFrom } from '../../src/reels/engine/vendor-stage/core/meta.js';");
  assert.equal(adaptTest('x.test.mjs', "import { a } from '../lib/lint.mjs';"), "import { a } from '../../src/reels/engine/lib/lint.mjs';");
});

test('R1: test data that points outside a reel on purpose is left alone', () => {
  for (const line of ["const p = '../reel-evil/secret.txt';", "const s = '../reel.spec.json';", "const x = '../x';", "const m = '../out/mouth.json';"]) {
    assert.equal(adaptTest('x.test.mjs', line), line);
  }
});

test('R2: a helper one folder down (test/helpers) that goes one folder up means the test folder: unchanged', () => {
  // upstream test/helpers/v13.mjs: HERE = the test folder, RUNNER = HERE/.. (the second line is the one that reaches the engine)
  const line1 = `export const HERE = path.join(${DIRNAME}, '..');`;
  assert.equal(adaptTest('helpers/v13.mjs', line1), line1);
  assert.equal(adaptTest('helpers/v13.mjs', "export const RUNNER = path.join(HERE, '..'), FIX = path.join(HERE, 'fixtures');"),
    "export const RUNNER = path.join(HERE, '..', '..', 'src', 'reels', 'engine'), FIX = path.join(HERE, 'fixtures');");
});
