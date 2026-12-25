// "Have I shown this before?" (src/content/seen-videos.js): which older videos are compared and what each print can show.
// Made-up rows; the video files here are stand-ins (the pictures themselves: seen-pictures.test.js).
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { seenBefore } from '../src/content/seen-videos.js';
import { paths } from '../src/config.js';
import { addVideo, packageOf, dayOf } from './seen-seed.mjs';

const SAME = 'ye setting abhi band karo';

function withTwo(name, older = {}) {
  const db = freshDb(name);
  addVideo(db, `${name}-old`, { posted: dayOf(12), pkg: packageOf({ first: SAME }), title: 'Older one', ...older });
  addVideo(db, `${name}-me`, { pkg: packageOf({ first: SAME, line: 'Something else entirely' }) });
  return db;
}

test('a posted video with the same start is one finding, with its title, date and a picture to make on each side', () => {
  const db = withTwo('one');
  const out = seenBefore(db, 'one-me');
  assert.equal(out.compared, 1);
  assert.equal(out.makeFirst, false);
  assert.equal(out.findings.length, 1);
  const [f] = out.findings;
  assert.equal(f.kind, 'start');
  assert.deepEqual([f.there.contentId, f.there.title, f.there.date], ['one-old', 'Older one', dayOf(12)]);
  assert.deepEqual(f.here.picture, { state: 'later', url: null });
  assert.deepEqual(f.there.picture, { state: 'later', url: null });
  assert.equal(out.madeAt, '2026-12-20T10:00:00.000Z');
});

test('only posted videos are compared: the newest 20 different ones, one row per video, never this one', () => {
  const db = freshDb('twenty');
  for (let i = 1; i <= 24; i += 1) addVideo(db, `tw-${i}`, { posted: `2026-11-${String(i).padStart(2, '0')}T10:00:00.000Z`, pkg: packageOf({ first: `alag shuru ${i} wala`, line: `line ${i}` }), platforms: ['instagram', 'youtube'] });
  addVideo(db, 'tw-draft', { pkg: packageOf({ first: SAME }) });
  addVideo(db, 'tw-me', { posted: dayOf(19), pkg: packageOf({ first: SAME }) });
  const out = seenBefore(db, 'tw-me');
  assert.equal(out.compared, 20);
  assert.equal(out.findings.length, 0);
});

test('sample videos are never compared with his own', () => {
  const db = withTwo('smp', { sample: 1 });
  assert.equal(seenBefore(db, 'smp-me').compared, 0);
});

test('no render yet: the words are still compared and it says to make the video first', () => {
  const db = freshDb('nr');
  addVideo(db, 'nr-old', { posted: dayOf(12), pkg: packageOf({ first: SAME }) });
  addVideo(db, 'nr-me', { render: false, pkg: packageOf({ first: SAME, line: 'Something else entirely' }) });
  const out = seenBefore(db, 'nr-me');
  assert.equal(out.makeFirst, true);
  assert.equal(out.findings.length, 1);
  assert.equal(out.findings[0].here.picture.state, 'none');
});

test('an older video whose file is gone stays in the finding and says its picture is gone', () => {
  const db = withTwo('gone', { video: path.join(paths.media, 'gone-old', 'rnd_gone-old', 'final.mp4') });
  const [f] = seenBefore(db, 'gone-me').findings;
  assert.equal(f.there.picture.state, 'gone');
  assert.equal(f.here.picture.state, 'later');
});

test('a pruned render still gives its words; its picture is gone', () => {
  const db = withTwo('prn', { status: 'pruned', video: null });
  const [f] = seenBefore(db, 'prn-me').findings;
  assert.equal(f.there.picture.state, 'gone');
});

test('a video path outside the media folder is never read or linked', (t) => {
  const outside = path.join(os.tmpdir(), `seen-outside-${process.pid}.mp4`);
  fs.writeFileSync(outside, 'x');
  t.after(() => fs.rmSync(outside, { force: true }));
  for (const [name, video] of [['out', outside], ['net', '\\\\host\\share\\final.mp4']]) {
    const db = withTwo(name, { video });
    const [f] = seenBefore(db, `${name}-me`).findings;
    assert.deepEqual(f.there.picture, { state: 'gone', url: null }, name);
  }
});

test('a broken older package is skipped and counted, never an error', () => {
  const db = withTwo('brk');
  addVideo(db, 'brk-bad', { posted: dayOf(14) });
  db.run("UPDATE content_versions SET package_json = 'not json' WHERE content_id = 'brk-bad'");
  const out = seenBefore(db, 'brk-me');
  assert.equal(out.unread, 1);
  assert.equal(out.compared, 1);
  assert.equal(out.findings.length, 1);
});

test('nothing posted yet: nothing to compare with', () => {
  const db = freshDb('none');
  addVideo(db, 'none-me', {});
  const out = seenBefore(db, 'none-me');
  assert.deepEqual([out.compared, out.findings.length], [0, 0]);
});

test('an imported reel, older or this one, means drawings are not compared', () => {
  const imported = { imported: { at: dayOf(1) }, scenes: [] };
  const db = withTwo('imp', { timings: imported });
  const out = seenBefore(db, 'imp-me');
  assert.equal(out.drawings, true);
  assert.equal(seenBefore(withTwo('plain'), 'plain-me').drawings, false);
});

test('an unknown video is a 404', () => {
  assert.throws(() => seenBefore(freshDb('nf'), 'nope'), (err) => err.status === 404);
});
