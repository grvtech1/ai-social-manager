// The studio cache: one cut-out clip per recording and look. A change to anything that shapes
// the clip must give a new key (an old appearance is never reused), a cached clip works without
// the cut-out model, and the folder stays under a size cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { MATTE_EDGES, STUDIO_PIPELINE_VERSION, pruneStudioCache, studioCacheInput, studioCacheKey, studioClip } from '../src/media/matte.js';

test('everything that shapes the cached clip is part of its key', () => {
  const s = defaultSettings();
  const input = studioCacheInput('abc', s, 'neutral');
  assert.deepEqual(Object.keys(input).sort(), ['backdrop', 'edges', 'filter', 'grade', 'matte', 'model', 'pipeline', 'videoHash']);
  // The edge finishes and the rule that picks one: changing either must not reuse an old cut-out.
  for (const name of Object.keys(MATTE_EDGES)) assert.deepEqual(input.edges[name], MATTE_EDGES[name]);
  assert.ok(Number.isFinite(input.edges.brightRoom) && Number.isFinite(input.edges.glaringRoom));
  assert.equal(input.pipeline, STUDIO_PIPELINE_VERSION);
  assert.equal(studioCacheKey('abc', s, 'neutral'), studioCacheKey('abc', s), 'neutral is the default profile');
  assert.notEqual(studioCacheKey('abc', s, 'neutral'), studioCacheKey('abd', s, 'neutral'), 'another recording');
  assert.notEqual(studioCacheKey('abc', s, 'neutral'), studioCacheKey('abc', s, 'warm'), 'another profile');
  assert.throws(() => studioCacheInput('abc', s, 'sepia'), /colour profile/);
});

function seed(dir, name, bytes, daysAgo) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
  const when = new Date(Date.now() - daysAgo * 86_400_000);
  fs.utimesSync(file, when, when);
  return file;
}

test('the cache stays under its cap: least recently used clips go first, with their notes', () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'studio-cache-'));
  seed(dir, 'a.mp4', 400, 9);
  seed(dir, 'a.mp4.json', 20, 9);
  seed(dir, 'b.mp4', 400, 5);
  seed(dir, 'c.mp4', 400, 1);
  seed(dir, 'c.mp4.json', 20, 1);
  seed(dir, 'gone.mp4.json', 20, 3); // its clip no longer exists
  seed(dir, 'd.part.mp4', 300, 0); // a clip still being written is not the cache's to remove
  assert.deepEqual(pruneStudioCache(dir, { maxBytes: 900 }), { removed: 1, freedBytes: 400 });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.mp4', 'c.mp4', 'c.mp4.json', 'd.part.mp4']);
  assert.deepEqual(pruneStudioCache(dir, { maxBytes: 900 }), { removed: 0, freedBytes: 0 }, 'under the cap: nothing to do');
  // The most recent clip is kept even when it alone is over the cap.
  assert.deepEqual(pruneStudioCache(dir, { maxBytes: 100 }), { removed: 1, freedBytes: 400 });
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.mp4') && !n.includes('.part.')), ['c.mp4']);
  assert.deepEqual(pruneStudioCache(path.join(dir, 'missing')), { removed: 0, freedBytes: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a cached clip is reused without the cut-out model and counts as just used', async () => {
  ensureDataDirs();
  const settings = defaultSettings();
  const dir = fs.mkdtempSync(path.join(paths.data, 'studio-hit-'));
  const clip = path.join(dir, 'cam.mp4');
  fs.writeFileSync(clip, 'not a real video: only its hash matters before the cache is looked up');
  const cacheDir = path.join(paths.data, 'cache', 'studio');
  fs.mkdirSync(cacheDir, { recursive: true });
  // The model is not downloaded in tests: an uncached clip gives null…
  assert.equal(await studioClip({ dir, video: clip, settings, grade: 'crisp' }), null);
  // …and a cached one is returned, and marked as used now.
  const cached = seed(cacheDir, `${studioCacheKey(await sha256File(clip), settings, 'crisp')}.mp4`, 64, 10);
  assert.equal(await studioClip({ dir, video: clip, settings, grade: 'crisp' }), cached);
  assert.ok(Date.now() - fs.statSync(cached).mtimeMs < 60_000, 'its "last used" time is refreshed');
  fs.rmSync(cached, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});
