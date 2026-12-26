// "Have I shown this before?" (src/content/seen-videos.js): which older videos are compared and what each print can show.
// Made-up rows; the video files here are stand-ins (the pictures themselves: seen-pictures.test.js).
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { seenBefore, comparedVideos } from '../src/content/seen-videos.js';
import { paths } from '../src/config.js';
import { addVideo, addPost, addNewerVersion, packageOf, dayOf } from './seen-seed.mjs';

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

test('which 20 are read: those waiting to be posted, then the newest posted, each video once, never this one', () => {
  const db = freshDb('which');
  const day = (i) => `2026-11-${String(i).padStart(2, '0')}T10:00:00.000Z`;
  for (let i = 1; i <= 22; i += 1) addVideo(db, `p${i}`, { posted: day(i), platforms: ['instagram', 'youtube'] });
  // none of these went out and none is queued: newer than every posted one, and not to be read
  for (const [n, state] of ['cancelled', 'failed', 'uploaded_private', 'uploaded_unlisted', 'missed', 'held_for_review', 'needs_reconciliation'].entries()) {
    addVideo(db, `no-${state}`);
    addPost(db, `no-${state}`, { state, at: day(23 + n) });
  }
  for (const [i, state] of ['scheduled', 'scheduled_remote'].entries()) {
    addVideo(db, `w-${state}`);
    addPost(db, `w-${state}`, { state, at: `2026-12-3${i}T10:00:00.000Z` });
  }
  addVideo(db, 'me', { posted: day(30) });
  const rows = comparedVideos(db, 'me');
  assert.deepEqual(rows.map((r) => r.id), ['w-scheduled_remote', 'w-scheduled', ...Array.from({ length: 18 }, (_, i) => `p${22 - i}`)]);
  assert.deepEqual([rows[0].waiting, rows[0].date, rows[2].waiting, rows[2].date], [true, null, false, day(22)]);
});

test('a video waiting to be posted is compared and named as waiting', () => {
  const db = freshDb('wait');
  addVideo(db, 'wait-next', { pkg: packageOf({ first: SAME }) });
  addPost(db, 'wait-next', { state: 'scheduled', at: dayOf(28) });
  addVideo(db, 'wait-me', { pkg: packageOf({ first: SAME, line: 'Something else entirely' }) });
  const out = seenBefore(db, 'wait-me');
  assert.deepEqual([out.compared, out.waiting], [1, 1]);
  assert.deepEqual([out.findings[0].there.waiting, out.findings[0].there.date], [true, null]);
});

test('a link he typed by hand: the day is when it was added', () => {
  const db = withTwo('typed', { typed: true });
  assert.equal(seenBefore(db, 'typed-me').findings[0].there.added, true);
  assert.equal(seenBefore(withTwo('auto'), 'auto-me').findings[0].there.added, false);
});

test('the version that was posted is compared, not the one he changed it to since', () => {
  const db = withTwo('v2');
  addNewerVersion(db, 'v2-old', packageOf({ first: 'ek dum alag shuruaat hai ab', line: 'alag' }));
  const [f] = seenBefore(db, 'v2-me').findings;
  assert.equal(f.there.words, SAME);
  assert.equal(f.there.changed, true, 'Post would now play another video');
  assert.equal(seenBefore(withTwo('same'), 'same-me').findings[0].there.changed, false);
  // a new version that kept the same video file is not another video
  const kept = withTwo('kept');
  addNewerVersion(kept, 'kept-old', packageOf({ first: SAME }), { video: path.join(paths.media, 'kept-old', 'rnd_kept-old', 'final.mp4') });
  assert.equal(seenBefore(kept, 'kept-me').findings[0].there.changed, false);
});

test('what is found in 5 or more older videos comes back as usual, never as nothing', () => {
  const db = freshDb('usual');
  for (let i = 1; i <= 5; i += 1) addVideo(db, `u${i}`, { posted: dayOf(i), pkg: packageOf({ first: SAME, line: `alag line number ${i}` }) });
  addVideo(db, 'u-me', { pkg: packageOf({ first: SAME, line: 'Something else entirely' }) });
  const out = seenBefore(db, 'u-me');
  assert.deepEqual([out.findings, out.usual], [[], [{ kind: 'start', count: 5, words: SAME }]]);
});

test('a video with no version to read is said as not compared', () => {
  const db = withTwo('nov');
  db.run("UPDATE content_items SET current_version_id = NULL WHERE id = 'nov-me'");
  const out = seenBefore(db, 'nov-me');
  assert.deepEqual([out.comparable, out.compared, out.findings.length], [false, 1, 0]);
  const silent = withTwo('mute');
  silent.run("UPDATE content_versions SET package_json = ? WHERE content_id = 'mute-me'", JSON.stringify({ cover: { text: 'Only a line' }, scenes: [{ id: 's1', visual: { type: 'list' } }] }));
  assert.deepEqual([seenBefore(silent, 'mute-me').comparable, seenBefore(silent, 'mute-me').noWords], [true, true]);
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
