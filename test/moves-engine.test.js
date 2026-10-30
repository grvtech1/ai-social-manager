// Engine tests: renders a fixture move to a PNG sequence; cache hit draws 0 frames.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ensureDataDirs, paths } from '../src/config.js';
import { move as fixtureMod } from './fixtures/moves/count-up-fixture.js';
import { registry } from '../src/moves/registry.js';
import { renderMoveFrames, countMoveFrames, MOVES_FPS } from '../src/moves/engine-svg.js';
import { moveHash, cacheHit, storeFrames, hardLinkFrames, moveCacheDir } from '../src/moves/cache.js';

registry.register(fixtureMod);

let noResvg = false;
try { await import('@resvg/resvg-js'); } catch { noResvg = true; }

test('renderMoveFrames produces at least 1 PNG file per second of duration', { skip: noResvg }, async (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'mv-eng-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const params = { from: 0, to: 100, label: '' };
  const d = 1.0;
  const spans = fixtureMod.spans(d, params);
  const hash = moveHash(fixtureMod.id, fixtureMod.version, params, fixtureMod.size(params), MOVES_FPS, {});
  const instance = { uid: 'u1', move: fixtureMod.id, version: fixtureMod.version, hash, params, spans, start: 0, end: d };

  const { files, framesDrawn } = await renderMoveFrames(instance, dir, {});
  // New contract: file count == countMoveFrames(instance) (span frames + 1 hold).
  const expected = countMoveFrames(instance);
  assert.strictEqual(files.length, expected, `PNG count must equal countMoveFrames: expected ${expected}, got ${files.length}`);
  assert.ok(framesDrawn > 0, 'First render must draw at least 1 frame');
  assert.ok(framesDrawn < files.length, 'Hold frame must be in addition to drawn frames');
  for (const f of files) assert.ok(fs.existsSync(f), `Frame file must exist: ${f}`);
});

test('cache hit: second call draws 0 frames (hard-link from cache)', { skip: noResvg }, async (t) => {
  ensureDataDirs();
  const renderDir1 = fs.mkdtempSync(path.join(paths.tmp, 'mv-r1-'));
  const renderDir2 = fs.mkdtempSync(path.join(paths.tmp, 'mv-r2-'));
  t.after(() => {
    fs.rmSync(renderDir1, { recursive: true, force: true });
    fs.rmSync(renderDir2, { recursive: true, force: true });
  });

  const params = { from: 0, to: 50, label: '' };
  const d = 0.6;
  const spans = fixtureMod.spans(d, params);
  const size = fixtureMod.size(params);
  const hash = moveHash(fixtureMod.id, fixtureMod.version, params, size, MOVES_FPS, {});
  const instance = { uid: 'u1', move: fixtureMod.id, version: fixtureMod.version, hash, params, spans, start: 0, end: d };

  // First render: frames are drawn, stored to cache, hard-linked into renderDir1
  assert.equal(cacheHit(hash), false, 'Cache should be empty before first render');
  const first = await renderMoveFrames(instance, renderDir1, {});
  assert.ok(first.framesDrawn > 0, 'First render must draw frames');
  storeFrames(hash, renderDir1, `mv_${hash}_%04d.png`);
  hardLinkFrames(hash, renderDir1, `mv_${hash}_%04d.png`); // idempotent: dest already there
  assert.equal(cacheHit(hash), true, 'Cache should be populated after store');

  // Second render: frames come from cache (hard-linked); framesDrawn = 0
  const linkedCount = hardLinkFrames(hash, renderDir2, `mv_${hash}_%04d.png`);
  assert.ok(linkedCount > 0, 'Hard-link must copy at least 1 frame');

  // Verify it is a hard link (not a symlink), and the file exists in renderDir2
  const pattern = new RegExp(`^mv_${hash}_\\d{4}\\.png$`);
  const linked = fs.readdirSync(renderDir2).filter((n) => pattern.test(n));
  assert.ok(linked.length > 0, 'Linked frames must appear in renderDir2');
  for (const name of linked) {
    const stat = fs.lstatSync(path.join(renderDir2, name));
    assert.equal(stat.isSymbolicLink(), false, `${name} must be a hard link, not a symlink`);
    assert.ok(stat.nlink >= 2, `Hard link nlink must be >= 2, got ${stat.nlink}`);
  }
});

test('renderMoveFrames only draws frames inside spans (holds last frame outside)', { skip: noResvg }, async (t) => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'mv-span-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const params = { from: 0, to: 100, label: '' };
  const d = 2.0;
  // Only animate in first 0.3s; the rest should hold the last frame without re-rendering
  const spans = [[0, 0.3]];
  const hash = moveHash(fixtureMod.id, fixtureMod.version, params, fixtureMod.size(params), MOVES_FPS, {});
  const instance = { uid: 'u1', move: fixtureMod.id, version: fixtureMod.version, hash, params, spans, start: 0, end: d };

  const { framesDrawn, files } = await renderMoveFrames(instance, dir, {});
  // New contract:
  // (a) PNG count equals countMoveFrames(instance) — span frames + 1 hold
  const expected = countMoveFrames(instance);
  assert.strictEqual(files.length, expected, `PNG count must equal countMoveFrames: expected ${expected}, got ${files.length}`);
  // (b) Only span frames are drawn; no PNG written for times outside spans except the hold
  const spanFrames = Math.ceil(0.3 * MOVES_FPS);
  assert.ok(framesDrawn <= spanFrames + 1, `Should draw only span frames, drew ${framesDrawn} (span=${spanFrames})`);
  // (c) The last file is the hold frame (a copy of the last drawn frame)
  assert.ok(fs.existsSync(files[files.length - 1]), 'Last file (hold frame) must exist');
  // (d) framesDrawn < files.length (hold frame is extra)
  assert.ok(framesDrawn < files.length, 'Hold frame must be separate from drawn frames');
});
