// Tests for the three screen-tutorial changes in src/cloud/bundle.js:
//   (a) cloudSettings empties alwaysBlur
//   (b) buildCloudBundle packs clean file for screen recordings (or original + warn on failure)
//   (c) metaForCloud strips labels/paths/keep and sets shipped:true for clean
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { cloudSettings, metaForCloud } from '../src/cloud/bundle.js';

// ---- (a) cloudSettings empties alwaysBlur ----------------------------------

test('cloudSettings empties production.screenTutorial.alwaysBlur', () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { screenTutorial: { privacyBlur: true, alwaysBlur: ['mysecret', 'word2'] } } });
  const clouded = cloudSettings(settings);
  assert.deepEqual(clouded.production.screenTutorial.alwaysBlur, [], 'alwaysBlur must be empty in cloudSettings');
  // Other screenTutorial fields must stay
  assert.equal(clouded.production.screenTutorial.privacyBlur, true);
  // Original settings not mutated
  assert.deepEqual(settings.production.screenTutorial.alwaysBlur, ['mysecret', 'word2']);
});

// ---- (c) metaForCloud: screen shape ----------------------------------------

test('metaForCloud keeps screen.{v, sha, video, activity, camera, cursor}, drops opts, sets packed and shipped', () => {
  const cleanFile = path.join(paths.uploads, 'ast_x.clean-aabb1122.mp4');
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(cleanFile, 'clean');
  const metaJson = JSON.stringify({
    screen: {
      v: 1,
      sha: 'sha1',
      opts: 'opthash',
      at: '2026-10-23T10:00:00.000Z',
      video: { w: 1920, h: 1080, duration: 5, fps: 30 },
      activity: [[0, 5, 'active']],
      camera: { score: 0.01, stabilized: false },
      cursor: { clicks: [[1.0, 0.5, 0.5]] },
      privacy: {
        status: 'ok', frames: 2,
        items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', t0: 0.5, t1: 2.0, keep: false, keys: [{ t: 1.0, box: { x: 10, y: 10, w: 100, h: 20 } }] }],
        blurs: [{ x: 10, y: 10, w: 100, h: 20, t0: 0.5, t1: 2.0, item: 'p1' }],
      },
      keep: [{ kind: 'phone', label: '+91 9•••••••10' }],
      clean: { file: cleanFile, sha: 'cleansha', blurred: 1, stabilized: false },
    },
    markers: [{ t: 1.0, label: 'step1' }],
    cursor: { path: [], clicks: [] },
  });

  const result = metaForCloud(metaJson);
  const meta = JSON.parse(result);

  // Must keep
  assert.ok(meta.screen.v, 'v kept');
  assert.ok(meta.screen.sha, 'sha kept');
  assert.equal(meta.screen.opts, undefined, 'opts never shipped: it hashes his always-blur words');
  assert.equal(meta.screen.packed, true, 'scanned on the laptop just before packing');
  assert.ok(meta.screen.video, 'video kept');
  assert.ok(meta.screen.activity, 'activity kept');
  assert.ok(meta.screen.camera, 'camera kept');
  assert.ok(meta.screen.cursor, 'cursor kept');

  // clean.shipped must be set to true, clean.file removed
  assert.equal(meta.screen.clean.shipped, true, 'clean.shipped must be true');
  assert.ok(!meta.screen.clean.file, 'absolute file path must be removed');
  assert.equal(meta.screen.clean.sha, 'cleansha', 'clean.sha kept');
  assert.equal(meta.screen.clean.blurred, 1, 'clean.blurred kept');

  // Must strip labels from items
  const items = meta.screen.privacy?.items ?? [];
  assert.ok(items.length > 0, 'items present');
  assert.ok(!('label' in items[0]), 'label stripped from items');
  // Must strip blurs
  assert.ok(!meta.screen.privacy?.blurs, 'blurs stripped');
  // Must strip keep
  assert.ok(!meta.screen.keep, 'keep stripped at top level');
  // Must strip keys from items
  assert.ok(!('keys' in items[0]), 'keys stripped from items');

  // Other meta keys must survive (markers, cursor at top level)
  assert.ok(meta.markers, 'markers survive');
});

test('metaForCloud: clean null stays null (no shipped flag)', () => {
  const metaJson = JSON.stringify({
    screen: {
      v: 1, sha: 'sha1', opts: 'x', at: nowIso(),
      video: { w: 1920, h: 1080, duration: 5, fps: 30 },
      activity: [[0, 5, 'active']], camera: { score: 0.01, stabilized: false }, cursor: null,
      privacy: { status: 'ok', frames: 0, items: [], blurs: [] },
      keep: [], clean: null,
    },
  });
  const meta = JSON.parse(metaForCloud(metaJson));
  assert.equal(meta.screen.clean, null, 'clean stays null');
  assert.ok(!meta.screen.keep, 'keep stripped');
});

test('metaForCloud: no screen key → other meta untouched', () => {
  const metaJson = JSON.stringify({ markers: [{ t: 1, label: 'x' }] });
  const meta = JSON.parse(metaForCloud(metaJson));
  assert.deepEqual(meta.markers, [{ t: 1, label: 'x' }]);
  assert.ok(!meta.screen, 'no screen added');
});

test('metaForCloud: null metaJson → null', () => {
  assert.equal(metaForCloud(null), null);
});
