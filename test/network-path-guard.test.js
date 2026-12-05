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

const SHARES = ['\\\\attacker-host\\share\\a.mp4', '//attacker-host/share/a.mp4', '\\\\?\\UNC\\attacker-host\\share\\a.mp4', '\\\\.\\pipe\\x'];

test('isNetworkPath: UNC, device and forward-slash share forms are network paths; local paths are not', () => {
  for (const p of SHARES) assert.equal(isNetworkPath(p), true, p);
  for (const p of ['C:\\data\\media\\a.mp4', 'C:/data/media/a.mp4', '/abs/a.mp4', 'rel\\a.mp4', '', null, undefined, 42]) {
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
    assert.deepEqual(calls.filter((c) => /attacker-host|pipe/.test(c)), []);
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
});
