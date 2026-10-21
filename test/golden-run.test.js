// Item 23: scripts/golden/run.mjs must exit non-zero when all cases are skipped (no media).
// Bug: wrongCases stays 0 when all cases are skipped via continue; exit code 0 = silent pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const worktree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runGolden(casesFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', 'scripts/golden/run.mjs', casesFile],
      { cwd: worktree, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
    child.on('error', reject);
  });
}

test('item 23 RED: all-skipped run exits non-zero (currently exits 0 = silent false pass)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-golden-test-'));
  try {
    const casesFile = path.join(tmp, 'cases.json');
    fs.writeFileSync(casesFile, JSON.stringify({
      cases: [
        { name: 'video-a', video: path.join(tmp, 'does-not-exist-a.mp4'), expect: {} },
        { name: 'video-b', video: path.join(tmp, 'does-not-exist-b.mp4'), expect: {} },
      ],
    }));
    const { code, out } = await runGolden(casesFile);
    // Each case should be reported as SKIP
    assert.match(out, /SKIP.*video-a/s, 'video-a is reported as SKIP');
    assert.match(out, /SKIP.*video-b/s, 'video-b is reported as SKIP');
    // Exit code must be non-zero when nothing ran
    assert.notEqual(code, 0, 'must exit non-zero when no case ran');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('item 23: a skipped case is labeled SKIP not WRONG', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-golden-test-'));
  try {
    const casesFile = path.join(tmp, 'cases.json');
    fs.writeFileSync(casesFile, JSON.stringify({
      cases: [{ name: 'only-skipped', video: path.join(tmp, 'missing.mp4'), expect: {} }],
    }));
    const { code, out } = await runGolden(casesFile);
    assert.match(out, /SKIP/, 'skipped case is reported as SKIP');
    assert.doesNotMatch(out, /WRONG/, 'a skipped case is never WRONG');
    assert.notEqual(code, 0, 'exit non-zero when nothing ran');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
