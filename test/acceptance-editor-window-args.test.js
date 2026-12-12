// Editor 2c: the real-data acceptance script (scripts/acceptance/editor-window-real.mjs) refuses to start (exit 2, the
// usage line) unless the db copy is an existing FILE and the live data folder is named explicitly. Only refusals are
// run here: nothing is rendered and no data folder of the app is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(root, 'scripts', 'acceptance', 'editor-window-real.mjs');

function runScript(args, scratch) {
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, ...args], {
    cwd: root, encoding: 'utf8', timeout: 30_000,
    env: { ...process.env, ASM_DATA_DIR: scratch, ASM_NO_WORKER: '1', ASM_OFFLINE: '1' },
  });
}

test('acceptance script: a folder as the db copy, or no live data folder given, is refused before anything runs', (t) => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-args-'));
  t.after(() => fs.rmSync(box, { recursive: true, force: true }));
  const live = path.join(box, 'live');
  const scratch = path.join(box, 'scratch');
  const dbDir = path.join(box, 'copy.db');
  fs.mkdirSync(live);
  fs.mkdirSync(dbDir);
  const dbFile = path.join(box, 'copy-file.db');
  fs.writeFileSync(dbFile, '');

  for (const [why, args] of [['the db copy is a folder', [dbDir, live]], ['no live data folder given', [dbFile]]]) {
    const r = runScript(args, scratch);
    assert.equal(r.status, 2, `${why}: exit ${r.status} ${r.stderr.slice(0, 300)}`);
    assert.match(r.stderr, /^Usage: ASM_DATA_DIR=/m, why);
    assert.equal(fs.existsSync(scratch), false, `${why}: nothing was written`);
  }
});
