// 6 Dec security reviews: a path from the database (a restored backup can bring any value) that names a network share
// is refused BEFORE any disk call. Opening \\host\share makes Windows send his login hash to that host.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { isNetworkPath } from '../src/core/safe-paths.js';
import { realFileIn, realRenderDir } from '../src/media/cover-choice.js';
import { ownedMediaFile } from '../src/content/editor-preview.js';

// .invalid never resolves (RFC 2606), so a broken guard cannot reach a real host from the tests
const SHARES = ['\\\\attacker.invalid\\share\\a.mp4', '//attacker.invalid/share/a.mp4', '\\\\?\\UNC\\attacker.invalid\\share\\a.mp4', '\\\\.\\pipe\\x'];

test('isNetworkPath: UNC, device and forward-slash share forms are network paths; local paths are not', () => {
  for (const p of SHARES) assert.equal(isNetworkPath(p), true, p);
  for (const p of ['C:\\data\\media\\a.mp4', 'C:/data/media/a.mp4', '/abs/a.mp4', 'rel\\a.mp4', '', null, undefined]) {
    assert.equal(isNetworkPath(p), false, String(p));
  }
});

test('realFileIn, ownedMediaFile and realRenderDir refuse a network path without any disk call', () => {
  const spied = ['existsSync', 'statSync', 'lstatSync', 'realpathSync'];
  const saved = Object.fromEntries(spied.map((k) => [k, fs[k]]));
  const savedNative = fs.realpathSync.native;
  const calls = [];
  for (const k of spied) fs[k] = (...a) => { calls.push(`${k} ${a[0]}`); return saved[k](...a); };
  fs.realpathSync.native = (...a) => { calls.push(`realpath.native ${a[0]}`); return savedNative(...a); };
  try {
    for (const p of SHARES) {
      assert.equal(realFileIn(paths.media, p), null, p);
      assert.equal(ownedMediaFile(p), false, p);
      assert.equal(realRenderDir(path.dirname(p)), null, p);
    }
    assert.deepEqual(calls.filter((c) => /attacker\.invalid|pipe/.test(c)), []);
  } finally {
    Object.assign(fs, saved);
    fs.realpathSync.native = savedNative;
  }
});

test('a real file inside the media folder still passes realFileIn and ownedMediaFile', () => {
  const file = path.join(paths.media, `net-guard-${process.pid}.mp4`);
  fs.mkdirSync(paths.media, { recursive: true });
  fs.writeFileSync(file, 'x');
  assert.equal(realFileIn(paths.media, file), fs.realpathSync.native(file));
  assert.equal(ownedMediaFile(file), true);
  fs.rmSync(file, { force: true });
});

// Security review 6 Dec (2nd pass): node:sqlite returns a BLOB as a Uint8Array even in a TEXT column, and fs opens a
// Uint8Array path. A stored path that is not text is refused (fail closed), so a BLOB share path cannot slip past.
const blob = (text) => new TextEncoder().encode(text);

test('isNetworkPath fails closed: a stored path that is not text (BLOB, Buffer, number, object) is refused', () => {
  for (const v of [blob(SHARES[0]), Buffer.from(SHARES[1]), blob('C:/data/media/a.mp4'), 42, {}]) {
    assert.equal(isNetworkPath(v), true, String(v?.constructor?.name ?? v));
  }
});

test('ownedMediaFile refuses a BLOB path without any disk call', () => {
  const saved = fs.existsSync;
  const calls = [];
  fs.existsSync = (...a) => { calls.push(a[0]); return saved(...a); };
  try {
    assert.equal(ownedMediaFile(blob(SHARES[0])), false);
    assert.equal(ownedMediaFile(Buffer.from(SHARES[0])), false);
  } finally {
    fs.existsSync = saved;
  }
  assert.deepEqual(calls, []);
});
