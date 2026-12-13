// The acceptance scripts write only into a scratch data folder: this helper refuses a scratch folder that is, holds or
// sits inside the live data folder or the app's own data/ folder, whatever the letter case on Windows and through links.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalPath, isInside, isSameOrInside, safeToRemove, scratchProblem } from '../scripts/acceptance/safe-scratch.mjs';

const WIN = { platform: 'win32', realpath: (p) => p };
const LINUX = { platform: 'linux', realpath: (p) => p };
const dir = (...parts) => path.resolve(path.sep, 'asm-test', ...parts);

test('paths compare case-insensitively on win32 and case-sensitively elsewhere', () => {
  assert.equal(canonicalPath(dir('Live', 'Data'), WIN), canonicalPath(dir('live', 'DATA'), WIN));
  assert.notEqual(canonicalPath(dir('Live'), LINUX), canonicalPath(dir('live'), LINUX));
  assert.equal(canonicalPath(`${dir('live')}${path.sep}`, LINUX), canonicalPath(dir('live'), LINUX), 'a trailing separator makes no difference');
});

test('isInside is strictly inside; isSameOrInside includes the folder itself; a sibling with the same prefix is outside', () => {
  assert.equal(isInside(dir('live'), dir('live', 'media'), WIN), true);
  assert.equal(isInside(dir('live'), dir('LIVE'), WIN), false, 'the same folder is not inside itself');
  assert.equal(isSameOrInside(dir('live'), dir('LIVE'), WIN), true);
  assert.equal(isSameOrInside(dir('live'), dir('live-copy', 'x'), WIN), false, 'live-copy is not inside live');
  assert.equal(isInside(dir('live'), dir('Live', 'Media'), LINUX), false, 'case matters on linux');
});

test('a link to the live folder is the live folder (the real path is compared)', () => {
  const realpath = (p) => (p.toLowerCase().startsWith(dir('link').toLowerCase()) ? p.replace(new RegExp(`^${dir('link').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}`, 'i'), dir('live')) : p);
  const opts = { platform: 'win32', realpath };
  assert.equal(isSameOrInside(dir('live'), dir('link', 'media'), opts), true);
  assert.match(scratchProblem({ scratch: dir('link'), live: dir('live'), appData: dir('app', 'data'), ...opts }), /live data folder/);
});

const SAFE = { scratch: dir('scratch'), live: dir('live'), appData: dir('app', 'data') };

test('scratchProblem: a separate scratch folder is fine', () => {
  assert.equal(scratchProblem({ ...SAFE, ...WIN }), null);
});

test('scratchProblem: refuses none, the live folder (any letter case), inside it, a parent of it, and the app data folder', () => {
  const problem = (scratch) => scratchProblem({ ...SAFE, scratch, ...WIN });
  assert.match(problem(''), /not set/);
  assert.match(problem(undefined), /not set/);
  assert.match(problem(dir('live')), /live data folder/);
  assert.match(problem(dir('LIVE')), /live data folder/, 'letter case does not get round it');
  assert.match(problem(dir('live', 'tmp')), /live data folder/);
  assert.match(problem(dir()), /holds the live data folder/);
  assert.match(problem(dir('app', 'data')), /app's own data folder/);
  assert.match(problem(dir('APP', 'Data', 'scratch')), /app's own data folder/);
  assert.match(problem(dir('app')), /holds the app's own data folder/);
});

test('safeToRemove: only a folder strictly inside the scratch folder, never the live or app data folder or a folder holding them', () => {
  const ok = (target) => safeToRemove(SAFE, target, WIN);
  assert.equal(ok(dir('scratch', 'media')), true);
  assert.equal(ok(dir('SCRATCH', 'Media')), true);
  assert.equal(ok(dir('scratch')), false, 'the scratch folder itself is kept');
  assert.equal(ok(dir('live', 'media')), false);
  assert.equal(ok(dir('elsewhere', 'media')), false);
  assert.equal(ok(dir('app', 'data', 'media')), false);
  assert.equal(safeToRemove({ scratch: dir('x'), live: dir('x', 'live'), appData: dir('app', 'data') }, dir('x', 'live'), WIN), false, 'a scratch that holds the live folder cannot remove it');
});

test('with the real file system: a folder made in the temp folder is fine, and the real path of a missing child is resolved through its parent', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-scratch-'));
  try {
    const live = path.join(base, 'live');
    fs.mkdirSync(live);
    assert.equal(scratchProblem({ scratch: path.join(base, 'scratch'), live, appData: path.join(base, 'app', 'data') }), null);
    assert.match(scratchProblem({ scratch: path.join(live, 'not-made-yet'), live, appData: path.join(base, 'app', 'data') }), /live data folder/);
    assert.match(scratchProblem({ scratch: live.toUpperCase().replace(base.toUpperCase(), base), live, appData: path.join(base, 'app', 'data') }) ?? 'none', process.platform === 'win32' ? /live data folder/ : /none/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
