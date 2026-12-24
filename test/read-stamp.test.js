// A voice he records inside the app is stamped with the script he was reading, by the server only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupScript } from './looks-make-helpers.js';
import { addVersion } from '../src/content/store.js';
import { voiceTextFingerprint } from '../src/content/voice-candidates.js';
import { readStamp, STAMP_SOURCE } from '../src/content/read-stamp.js';

test('the current version of this video gives the fingerprint of its spoken text', () => {
  const f = setupScript();
  const s = readStamp(f.db, f.item.id, f.version.id);
  assert.equal(s.meta.narrationFingerprint, voiceTextFingerprint(f.pkg.scenes));
  assert.equal(s.meta.readFrom, STAMP_SOURCE);
  assert.equal(s.meta.readVersionId, f.version.id);
  assert.equal(s.note, undefined);
});

test('an older version is stored without a fingerprint, and the note says why', () => {
  const f = setupScript();
  addVersion(f.db, f.item.id, { ...f.pkg, scenes: f.pkg.scenes.map((x, i) => (i ? x : { ...x, narration: 'A new first line.' })) }, { createdBy: 'test', note: 'Edited' });
  const s = readStamp(f.db, f.item.id, f.version.id);
  assert.equal(s.meta.narrationFingerprint, undefined);
  assert.equal(s.meta.readFrom, STAMP_SOURCE);
  assert.match(s.note, /script changed/i);
});

test('a version of another video, an unknown id or no id is never trusted', () => {
  const f = setupScript();
  const g = setupScript();
  for (const bad of [g.version.id, 'ver_missing']) {
    const s = readStamp(f.db, f.item.id, bad);
    assert.equal(s.meta.narrationFingerprint, undefined);
    assert.ok(s.note);
  }
  assert.deepEqual(readStamp(f.db, f.item.id, undefined), { meta: {} });
  assert.deepEqual(readStamp(f.db, f.item.id, ''), { meta: {} });
});

test('an upload with no video gets no stamp', () => {
  const f = setupScript();
  assert.deepEqual(readStamp(f.db, null, f.version.id), { meta: {} });
});
