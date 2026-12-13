// The acceptance scripts write only into a scratch data folder: this helper refuses a scratch folder that is, holds or
// sits inside the live data folder or the app's own data/ folder, whatever the letter case on Windows and through links.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalPath, isInside, isSameOrInside, mainCheckoutData, safeToRemove, scratchProblem } from '../scripts/acceptance/safe-scratch.mjs';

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

// The controls acceptance script is held to the same guard (it used its own case-sensitive check, with no real paths).
const CONTROLS_SCRIPT = fileURLToPath(new URL('../scripts/acceptance/editor-controls-real.mjs', import.meta.url));

function runControls(scratchOf) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-scratch-run-'));
  try {
    const live = path.join(base, 'live');
    fs.mkdirSync(live);
    const dbCopy = path.join(base, 'copy.db');
    fs.writeFileSync(dbCopy, 'not a database');
    return spawnSync(process.execPath, [CONTROLS_SCRIPT, dbCopy, live], { env: { ...process.env, ASM_DATA_DIR: scratchOf(base, live) }, encoding: 'utf8', timeout: 60_000 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

test('editor-controls-real refuses a scratch folder that holds the live data folder', () => {
  const run = runControls((base) => base);
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /Refused: .*holds the live data folder/);
});

test('editor-controls-real refuses the live data folder in another letter case', { skip: process.platform !== 'win32' }, () => {
  const run = runControls((_base, live) => path.join(path.dirname(live), 'LIVE'));
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /Refused: .*live data folder/);
});

test('editor-controls-real has no guard of its own: it uses the shared helper', () => {
  const source = fs.readFileSync(CONTROLS_SCRIPT, 'utf8');
  assert.match(source, /from '\.\/safe-scratch\.mjs'/);
  assert.doesNotMatch(source, /const under =/);
  assert.match(source, /safeToRemove\(/);
});

// Run from a worktree, the app's own data/ folder is the worktree's, so the MAIN checkout's data/ (the live app's) is guarded too.
function fakeWorktree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-scratch-wt-'));
  const main = path.join(base, 'main');
  const wt = path.join(main, '.worktrees', 'feature');
  fs.mkdirSync(path.join(main, '.git'), { recursive: true });
  fs.mkdirSync(path.join(main, 'data'), { recursive: true });
  fs.mkdirSync(wt, { recursive: true });
  const run = (cmd, args, opts) => {
    assert.equal(cmd, 'git');
    assert.deepEqual(args, ['rev-parse', '--git-common-dir']);
    assert.equal(opts.cwd, wt);
    return `${path.join(main, '.git')}\n`;
  };
  return { base, main, wt, run };
}

test('mainCheckoutData: the data folder next to the common .git, found through git (an args array, no shell)', () => {
  const { base, main, wt, run } = fakeWorktree();
  try {
    assert.equal(canonicalPath(mainCheckoutData(wt, run)), canonicalPath(path.join(main, 'data')));
    assert.equal(mainCheckoutData(wt, () => '.git\n'), path.join(wt, 'data'), 'in a main checkout git prints a relative .git');
    assert.equal(mainCheckoutData(wt, () => { throw new Error('no git'); }), null, 'no git means no main checkout to guard');
    assert.equal(mainCheckoutData(wt, () => path.join(base, 'bare.git')), null, 'a common dir that is not named .git is not a checkout');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('mainCheckoutData: in this repo it is a data folder beside a .git', () => {
  const found = mainCheckoutData();
  assert.equal(path.basename(found), 'data');
  assert.equal(fs.existsSync(path.join(path.dirname(found), '.git')), true);
});

test('scratchProblem from a worktree: the main checkout data folder (and what holds or sits in it) is refused', () => {
  const { base, main, wt, run } = fakeWorktree();
  try {
    const mainData = mainCheckoutData(wt, run);
    const opts = { live: path.join(base, 'live'), appData: path.join(wt, 'data'), mainData };
    const problem = (scratch) => scratchProblem({ scratch, ...opts });
    assert.match(problem(path.join(main, 'data')), /main checkout's data folder/);
    assert.match(problem(main), /holds the .* data folder/, 'the main checkout holds the worktree and its data');
    assert.match(scratchProblem({ scratch: main, live: opts.live, appData: path.join(base, 'elsewhere', 'data'), mainData }), /holds the main checkout's data folder/);
    assert.equal(problem(path.join(base, 'scratch')), null);
    assert.equal(safeToRemove({ scratch: path.join(main, 'data'), live: opts.live, appData: opts.appData, mainData }, path.join(main, 'data', 'media')), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('scratchProblem: a drive root or a path with fewer than 2 segments is refused', () => {
  const opts = { live: dir('live'), appData: dir('app', 'data'), mainData: null, ...WIN };
  const root = path.parse(path.resolve(path.sep)).root;
  assert.match(scratchProblem({ scratch: root, ...opts }), /./);
  assert.match(scratchProblem({ scratch: path.resolve(path.sep, 'solo'), ...opts }), /fewer than 2 folders/);
  assert.equal(scratchProblem({ scratch: path.resolve(path.sep, 'solo', 'two'), ...opts }), null);
});
