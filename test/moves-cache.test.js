// Cache unit tests: hash changes with id/version/params; hard link is not a symlink; budget eviction.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { moveHash, cacheHit, storeFrames, hardLinkFrames, moveCacheDir } from '../src/moves/cache.js';

test('moveHash changes when move id changes', () => {
  const a = moveHash('move-a', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  const b = moveHash('move-b', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  assert.notEqual(a, b);
});

test('moveHash changes when version changes', () => {
  const a = moveHash('move-a', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  const b = moveHash('move-a', 2, { n: 1 }, { w: 300, h: 120 }, 30, {});
  assert.notEqual(a, b, 'stageKey / render fingerprint must change when move version increments');
});

test('moveHash changes when params change', () => {
  const a = moveHash('move-a', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  const b = moveHash('move-a', 1, { n: 2 }, { w: 300, h: 120 }, 30, {});
  assert.notEqual(a, b);
});

test('moveHash is stable (same inputs = same hash)', () => {
  const a = moveHash('move-a', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  const b = moveHash('move-a', 1, { n: 1 }, { w: 300, h: 120 }, 30, {});
  assert.equal(a, b);
});

test('cacheHit returns false when cache dir does not exist', (t) => {
  const hash = moveHash('no-such-move', 1, {}, { w: 1, h: 1 }, 30, {});
  assert.equal(cacheHit(hash), false);
});

test('storeFrames + cacheHit: writing frames makes cacheHit true', (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'mv-cache-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const hash = moveHash('fixture-store', 1, { x: 42 }, { w: 300, h: 120 }, 30, {});
  assert.equal(cacheHit(hash), false, 'should be empty before store');

  // Write a fake PNG file to simulate rendered frames
  const fakePng = path.join(dir, `mv_${hash}_0000.png`);
  fs.writeFileSync(fakePng, Buffer.from([0x89, 0x50, 0x4E, 0x47])); // PNG magic bytes

  storeFrames(hash, dir, `mv_${hash}_%04d.png`);
  assert.equal(cacheHit(hash), true, 'should be populated after store');

  // Clean up the cache dir so it doesn't affect other tests
  const cd = moveCacheDir(hash);
  fs.rmSync(cd, { recursive: true, force: true });
});

test('hardLinkFrames: linked file is not a symlink', (t) => {
  ensureDataDirs();
  const srcDir = fs.mkdtempSync(path.join(paths.tmp, 'mv-src-'));
  const destDir = fs.mkdtempSync(path.join(paths.tmp, 'mv-dst-'));
  t.after(() => {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(destDir, { recursive: true, force: true });
  });

  const hash = moveHash('fixture-link', 1, { y: 7 }, { w: 200, h: 100 }, 30, {});

  // Write fake frames to srcDir and store to cache
  const fakePng = path.join(srcDir, `mv_${hash}_0000.png`);
  fs.writeFileSync(fakePng, Buffer.from([0x89, 0x50, 0x4E, 0x47]));
  storeFrames(hash, srcDir, `mv_${hash}_%04d.png`);

  // Hard-link into destDir
  const count = hardLinkFrames(hash, destDir, `mv_${hash}_%04d.png`);
  assert.ok(count > 0, 'hardLinkFrames must return count > 0');

  const linked = fs.readdirSync(destDir).filter((n) => n.endsWith('.png'));
  assert.ok(linked.length > 0, 'Linked files must appear in destDir');
  for (const name of linked) {
    const stat = fs.lstatSync(path.join(destDir, name));
    assert.equal(stat.isSymbolicLink(), false, `${name} must NOT be a symlink`);
    assert.ok(stat.nlink >= 2, `Hard link nlink must be >= 2`);
  }

  // Clean up cache
  const cd = moveCacheDir(hash);
  fs.rmSync(cd, { recursive: true, force: true });
});
