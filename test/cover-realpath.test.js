// 5 Dec perf: realFileIn resolves with fs.realpathSync.native (the JS realpath walks every folder with lstat: ~140 ms
// of /api/posts on Windows). The guard must stay the same: a link out of the folder is never followed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realFileIn } from '../src/media/cover-choice.js';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-realpath-'));
const root = path.join(base, 'covers');
const outside = path.join(base, 'outside');
const link = path.join(root, 'linked');
fs.mkdirSync(path.join(root, 'run1'), { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(root, 'run1', 'cover-a-clean.png'), 'png');
fs.writeFileSync(path.join(outside, 'cover-b-clean.png'), 'png');
let linked = true;
try { fs.symlinkSync(outside, link, 'junction'); } catch { linked = false; }

after(() => {
  // Remove the link itself first, so the clean-up can never follow it into the target.
  if (fs.existsSync(link)) fs.unlinkSync(link);
  fs.rmSync(base, { recursive: true, force: true });
});

test('realFileIn returns the real path of a file inside the folder', () => {
  const file = path.join(root, 'run1', 'cover-a-clean.png');
  assert.equal(realFileIn(root, file), fs.realpathSync.native(file));
});

test('realFileIn refuses a file reached through a link out of the folder', { skip: !linked && 'cannot make a junction here' }, () => {
  assert.equal(realFileIn(root, path.join(link, 'cover-b-clean.png')), null);
});

test('realFileIn refuses missing files, folders, relative paths and non-strings', () => {
  assert.equal(realFileIn(root, path.join(root, 'run1', 'nope.png')), null);
  assert.equal(realFileIn(root, path.join(root, 'run1')), null);
  assert.equal(realFileIn(root, 'run1/cover-a-clean.png'), null);
  assert.equal(realFileIn(root, null), null);
});
