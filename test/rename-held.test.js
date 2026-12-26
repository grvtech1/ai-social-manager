// src/core/rename-held.js: a folder held for a moment by a virus scan is moved on a later try; anything else fails at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renameHeld } from '../src/core/rename-held.js';

const refusal = (code) => Object.assign(new Error(code), { code });

/** A rename that is refused `times` times with `code`, and what was waited in between. */
function held(times, code) {
  const seen = { tries: 0, waits: [] };
  return {
    seen,
    rename: () => { seen.tries += 1; if (seen.tries <= times) throw refusal(code); },
    wait: (ms) => seen.waits.push(ms),
  };
}

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`a folder held twice (${code}) is moved on the third try, with longer waits`, () => {
    const h = held(2, code);
    renameHeld('a', 'b', h);
    assert.equal(h.seen.tries, 3);
    assert.equal(h.seen.waits.length, 2);
    assert.ok(h.seen.waits[1] > h.seen.waits[0]);
  });
}

test('a folder that stays held gives the real error after a few tries', () => {
  const h = held(99, 'EPERM');
  assert.throws(() => renameHeld('a', 'b', h), { code: 'EPERM' });
  assert.equal(h.seen.tries, 5);
});

test('another error is not tried again', () => {
  const h = held(99, 'ENOENT');
  assert.throws(() => renameHeld('a', 'b', h), { code: 'ENOENT' });
  assert.deepEqual([h.seen.tries, h.seen.waits.length], [1, 0]);
});

test('a real folder is moved', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'held-'));
  fs.mkdirSync(path.join(root, 'draft'));
  fs.writeFileSync(path.join(root, 'draft', 'one.txt'), 'x');
  renameHeld(path.join(root, 'draft'), path.join(root, 'reel'));
  assert.deepEqual([fs.existsSync(path.join(root, 'draft')), fs.readFileSync(path.join(root, 'reel', 'one.txt'), 'utf8')], [false, 'x']);
});
