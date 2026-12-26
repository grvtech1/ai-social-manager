// The phone list and the launch key are saved under another name and then renamed. A virus scan can hold the file for a moment:
// pairing a phone and starting the app must not fail because of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPhoneAccess } from '../src/web/phone.js';
import { newSessionKey } from '../src/web/session.js';

/** A folder in which the next rename is refused once, as Windows does while another program reads the file. */
function heldOnce(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-held-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rename = fs.renameSync;
  let refused = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (refused === 0) {
      refused = 1;
      throw Object.assign(new Error('operation not permitted, rename'), { code: 'EPERM' });
    }
    return rename(from, to);
  });
  return { dir, refused: () => refused };
}

test('a phone is paired although its list is held for a moment', (t) => {
  const { dir, refused } = heldOnce(t);
  const phone = createPhoneAccess({ dataDir: dir });
  const { token } = phone.redeem(phone.newPairing().code, {});
  assert.equal(refused(), 1);
  assert.ok(createPhoneAccess({ dataDir: dir }).check(token), 'and it is on the disk');
});

test('the app gets its launch key although the file is held for a moment', (t) => {
  const { dir, refused } = heldOnce(t);
  const key = newSessionKey(dir);
  assert.equal(refused(), 1);
  assert.equal(fs.readFileSync(path.join(dir, 'session.key'), 'utf8'), key);
});
