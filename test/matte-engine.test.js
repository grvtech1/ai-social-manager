// The full-resolution cut-out of the cloud render (matte-rvm.py): chosen only where the cloud
// sets it up, cached apart from the standard cut-out, composed at the clip's own size, and
// replaced by the standard cut-out when it cannot run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultSettings } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { MATTE_EDGES, MATTE_EDGES_FULL, matteEngine, studioCacheInput, studioCacheKey, studioClip } from '../src/media/matte.js';

const FAKE = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-worker.mjs');

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}

test('the full-resolution cut-out is used only where the cloud render sets it up', async () => {
  assert.equal(matteEngine(), 'modnet', 'this PC');
  await withEnv({ ASM_MATTE_ENGINE: 'rvm' }, () => assert.equal(matteEngine(), 'modnet', 'no Python, no RVM'));
  await withEnv({ ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: '/usr/bin/python3' }, () => assert.equal(matteEngine(), 'rvm'));
});

test('its clips are cached apart from the standard cut-out, whose keys stay as they were', () => {
  const s = defaultSettings();
  const standard = studioCacheInput('abc', s, 'clear');
  assert.deepEqual(studioCacheInput('abc', s, 'clear', 'modnet'), standard);
  assert.ok(!('engine' in standard), 'the standard entry is unchanged, so cached clips keep their keys');
  const full = studioCacheInput('abc', s, 'clear', 'rvm');
  assert.equal(full.engine, 'rvm');
  for (const name of Object.keys(MATTE_EDGES_FULL)) assert.deepEqual(full.edges[name], MATTE_EDGES_FULL[name]);
  assert.notDeepEqual(MATTE_EDGES_FULL.normal, MATTE_EDGES.normal);
  assert.notEqual(studioCacheKey('abc', s, 'clear', 'rvm'), studioCacheKey('abc', s, 'clear'));
});

test('a studio photo of your own is part of the cache key; without one the keys stay as they were', () => {
  const s = defaultSettings();
  assert.deepEqual(studioCacheInput('abc', s, 'neutral', 'rvm', 0, null), studioCacheInput('abc', s, 'neutral', 'rvm'));
  const photo = studioCacheInput('abc', s, 'neutral', 'rvm', 0, 'f00d');
  assert.match(photo.backdrop, /^photo:f00d:/);
  assert.notEqual(studioCacheKey('abc', s, 'neutral', 'rvm', 0, 'f00d'), studioCacheKey('abc', s, 'neutral', 'rvm'));
  assert.notEqual(studioCacheKey('abc', s, 'neutral', 'rvm', 0, 'f00d'), studioCacheKey('abc', s, 'neutral', 'rvm', 0, 'beef'));
});

async function clipIn(dir, colour) {
  const clip = path.join(dir, 'me.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${colour}:s=360x640:r=30:d=1.5`, '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1.5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  return clip;
}

test('the full-resolution matte is composed at the clip\'s own size and cached as such', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'rvm-'));
  const clip = await clipIn(dir, '0x8090A0');
  const settings = defaultSettings();
  const lines = [];
  const out = await withEnv({ ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath, ASM_MATTE_RVM_SCRIPT: FAKE }, () => studioClip({ dir, video: clip, settings, grade: 'crisp', log: (m) => lines.push(m) }));
  assert.equal(out, path.join(paths.data, 'cache', 'studio', `${studioCacheKey(await sha256File(clip), settings, 'crisp', 'rvm')}.mp4`));
  const v = (await probe(out)).streams.find((s) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height], [360, 640]);
  assert.ok(lines.some((l) => /full-resolution cut-out \(rvm-resnet50\)/.test(l)), lines.join('\n'));
  const notes = JSON.parse(fs.readFileSync(`${out}.json`, 'utf8'));
  assert.equal(notes.cutout, 'rvm');
  assert.equal(notes.edge, 'normal', 'the measured light still picks the edge: a room darker than you (60 against 140) keeps the normal edge');
});

test('when the full-resolution cut-out cannot run, the standard one takes over (or the room stays)', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 }, async () => {
  ensureDataDirs();
  const dir = fs.mkdtempSync(path.join(paths.data, 'rvm-fail-'));
  const clip = await clipIn(dir, '0x706050'); // another recording: nothing cached for it
  const settings = defaultSettings();
  const lines = [];
  // Tests have no standard model either (no downloads): the video then keeps its room.
  const out = await withEnv({ ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath, ASM_MATTE_RVM_SCRIPT: FAKE, FAKE_RVM_FAIL: '1' }, () => studioClip({ dir, video: clip, settings, grade: 'crisp', log: (m) => lines.push(m) }));
  assert.equal(out, null);
  assert.ok(lines.some((l) => /full-resolution cut-out failed, using the standard one \(.*no kernel image/.test(l)), lines.join('\n'));
  assert.ok(!fs.existsSync(path.join(paths.data, 'cache', 'studio', `${studioCacheKey(await sha256File(clip), settings, 'crisp', 'rvm')}.mp4`)));
  assert.ok(!fs.existsSync(path.join(dir, 'studio_matte.mkv')), 'the failed matte is not left behind');
});
