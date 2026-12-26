// Which commit the running app was started from (src/ops/running-commit.js), read from made-up git folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runningCommit } from '../src/ops/running-commit.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

/** A folder with the given files; the names are paths inside it. */
function folder(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'running-commit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

test('a branch with its own file, and a commit checked out by itself', (t) => {
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': `${A}\n` })), A);
  assert.equal(runningCommit(folder(t, { '.git/HEAD': `${B}\n` })), B);
});

test('a branch that git has packed: the line of that branch, not of one with a longer name', (t) => {
  const packed = `# pack-refs with: peeled fully-peeled sorted\n${B} refs/heads/feat/main\n${B} refs/remotes/origin/main\n${A} refs/heads/main\n^${B}\n`;
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'ref: refs/heads/main\n', '.git/packed-refs': packed })), A);
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': `${B}\n`, '.git/packed-refs': packed })), B, 'the own file is newer than the packed one');
});

test('a worktree: its .git is a file that names the folder, the branches lie in the main one', (t) => {
  const dir = folder(t, {
    'app/.git/refs/heads/feat/x': `${A}\n`,
    'app/.git/worktrees/x/HEAD': 'ref: refs/heads/feat/x\n',
    'app/.git/worktrees/x/commondir': '../..\n',
    'x/readme.txt': '',
  });
  fs.writeFileSync(path.join(dir, 'x', '.git'), `gitdir: ${path.join(dir, 'app', '.git', 'worktrees', 'x')}\n`);
  assert.equal(runningCommit(path.join(dir, 'x')), A);
});

test('no git, an empty branch, a form it does not know: null, never a guess', (t) => {
  assert.equal(runningCommit(folder(t, { 'readme.txt': '' })), null);
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'ref: refs/heads/main\n' })), null);
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'something else\n' })), null);
  assert.equal(runningCommit(folder(t, { '.git/HEAD': 'ref: refs/heads/main\n', '.git/refs/heads/main': 'abc\n' })), null);
});
