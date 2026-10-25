// news-radar: script-check.mjs gap — a plain file with no headings/numbered lines must not silently pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scriptCheck = path.resolve(__dirname, '../scripts/creator/script-check.mjs');
const node = process.execPath;

function run(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-test-'));
  const file = path.join(dir, 'script.md');
  fs.writeFileSync(file, content, 'utf8');
  const result = spawnSync(node, ['--disable-warning=ExperimentalWarning', scriptCheck, file], {
    encoding: 'utf8',
    env: { ...process.env, ASM_DATA_DIR: dir },
    timeout: 15000,
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test('script-check: a plain file with no headings and no numbered lines exits 1 with a clear error message', () => {
  // BUG before the fix: this exits 0 ("No findings") even though nothing was checked.
  const result = run('PHP ne server hack kar diya.\nAap kya karenge?\nIs video mein bataunga.');
  assert.equal(result.status, 1, `should exit 1, got ${result.status}. stdout: ${result.stdout}`);
  assert.match(result.stderr || result.stdout, /no checkable|numbered lines|heading/i,
    'error message should explain what is missing');
});

test('script-check: a file with numbered lines is checked and does not silently pass', () => {
  // A file with numbered lines should be checked (exit depends on content quality)
  const result = run('1. PHP ne server hack kar diya.\n2. Aap kya karenge?\n3. Is video mein bataunga.');
  // Must have run (either 0 or 1, never 2 which is usage error)
  assert.notEqual(result.status, 2, 'should not error with usage message');
  assert.notEqual(result.status, null, 'should not time out');
  // Must produce section output (the loop ran)
  assert.match(result.stdout, /sentences/, 'loop output should mention sentences');
});

test('script-check: a file with ## headings and plain lines under them is checked', () => {
  const content = `## Script: PHP Khabar\nPHP ne server hack kar diya.\nAap kya karenge?\n`;
  const result = run(content);
  assert.notEqual(result.status, 2, 'should not be a usage error');
  // Must have run the checks (either 0 or 1)
  assert.match(result.stdout, /PHP Khabar/, 'heading should appear in output');
});

test('script-check: a file with ## headings and numbered lines is checked normally', () => {
  const content = `## Script: PHP Khabar\n1. PHP ne server hack kar diya.\n2. Aap kya karenge?\n`;
  const result = run(content);
  assert.match(result.stdout, /PHP Khabar/, 'heading in output');
  assert.notEqual(result.status, 2, 'not a usage error');
});

test('script-check: an entirely empty file exits 1 (nothing to check)', () => {
  const result = run('   \n\n  ');
  assert.equal(result.status, 1, `empty file must not pass. got ${result.status}`);
});
