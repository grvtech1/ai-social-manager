// "Old files and disk room": the films of videos he posted are listed, and deleted only on his press (src/ops/films.js).
// Every rule is checked here, also the race between the list and the press. Throw-away folders only.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { listFilms, deleteFilms } from '../src/ops/films.js';
import { filmDeletedAt, MARKER } from '../src/media/film-gone.js';
import { pruneRenders } from '../src/ops/prune.js';
import { COPY, FILM, addApproval, addJob, addPost, addRender, addVersion, ago, posted, uid } from './free-space-seed.mjs';

const ids = (db) => listFilms(db).rows.map((r) => r.id);
const offered = (db, p) => ids(db).includes(p.id);
const press = (db, list, extra = {}) => deleteFilms(db, { ids: list.map((p) => p.id), ...extra });
const exists = (f) => fs.existsSync(f);

test('a posted video is offered with its film and its Facebook copy, the day it was posted and where to watch it', () => {
  const db = freshDb();
  const p = posted(db, { copy: COPY, title: 'Made up' });
  addPost(db, p, { platform: 'instagram', days: 12, url: 'https://www.instagram.com/reel/abc/' });
  const [row] = listFilms(db, { toUrl: (f) => `/files/${path.basename(f)}` }).rows;
  assert.equal(row.id, p.id);
  assert.equal(row.title, 'Made up');
  assert.deepEqual([row.files, row.bytes], [2, FILM.length + COPY.length]);
  assert.deepEqual([row.copies, row.copyBytes], [1, COPY.length]);
  assert.equal(row.coverUrl, '/files/cover.png');
  assert.equal(row.postedAt.slice(0, 10), ago(12).slice(0, 10), 'the day of the last post');
  assert.deepEqual(row.links.map((l) => l.platform), ['youtube', 'instagram']);
  assert.equal(JSON.stringify(row).includes(paths.media), false, 'no folder of the disk goes to the page');
});

test('a video with a post that is not final is not offered: every waiting state', () => {
  for (const state of ['pending', 'scheduled', 'scheduled_remote', 'uploading', 'processing_remote', 'needs_reconciliation', 'held_for_review', 'uploaded_private', 'uploaded_unlisted']) {
    const db = freshDb();
    const p = posted(db);
    addPost(db, p, { platform: 'instagram', state });
    assert.equal(offered(db, p), false, state);
  }
});

test('a video with no published post is not offered', () => {
  const db = freshDb();
  for (const state of ['cancelled', 'failed', 'missed']) posted(db, { post: { state } });
  assert.deepEqual(ids(db), []);
});

test('a platform he chose for the video that it never reached keeps the film', () => {
  const db = freshDb();
  const p = posted(db, { targets: ['youtube', 'facebook'] });
  assert.equal(offered(db, p), false, 'nothing was ever sent to Facebook');
  assert.deepEqual(listFilms(db).later, { count: 1, bytes: FILM.length }, 'it is counted as not yet');
  assert.equal(press(db, [p]).files, 0);
  assert.equal(exists(p.render.video), true);
  addPost(db, p, { platform: 'facebook', state: 'cancelled' });
  assert.equal(offered(db, p), false, 'a post he took back can be planned again');
  db.run("UPDATE posts SET state = 'published', published_at = ? WHERE content_id = ? AND platform = 'facebook'", ago(9), p.id);
  assert.equal(offered(db, p), true, 'it is everywhere he wanted it');
});

test('a failed or missed post keeps the film until that platform has the video', () => {
  for (const state of ['failed', 'missed']) {
    const db = freshDb();
    const waits = posted(db);
    addPost(db, waits, { platform: 'facebook', state });
    assert.equal(offered(db, waits), false, `${state}: Retry would send it`);

    const replaced = posted(db);
    const old = addApproval(db, replaced.id, replaced.version, replaced.render.id, { revoked: true });
    addPost(db, replaced, { platform: 'facebook', state, approval: old });
    assert.equal(offered(db, replaced), false, `${state}: his OK was taken back; he can approve it again and post it`);

    const out = posted(db);
    addPost(db, out, { platform: 'youtube', state, version: addVersion(db, out.id, 2) });
    assert.equal(offered(db, out), true, `${state}: that platform already has the video`);
  }
  const db = freshDb();
  const p = posted(db);
  addPost(db, p, { platform: 'facebook', state: 'cancelled' });
  assert.equal(offered(db, p), true, 'a cancelled post is final');
});

test('the last post must be 7 days old', () => {
  const db = freshDb();
  const fresh = posted(db, { days: 6.9 });
  const old = posted(db, { days: 7.1 });
  const later = posted(db, { days: 30 });
  addPost(db, later, { platform: 'instagram', days: 2, url: 'https://www.instagram.com/reel/x/' });
  assert.equal(offered(db, fresh), false);
  assert.equal(offered(db, old), true);
  assert.equal(offered(db, later), false, 'a later post on another platform counts');
});

test('at least one platform must have a link or an id', () => {
  const db = freshDb();
  const none = posted(db, { post: { url: null } });
  const byId = posted(db, { post: { url: null, remoteId: 'abc123' } });
  assert.equal(offered(db, none), false);
  assert.deepEqual(listFilms(db).rows.find((r) => r.id === byId.id).links, [{ platform: 'youtube', url: 'https://youtu.be/abc123' }]);
});

test('an approval that still waits for this render keeps the film', () => {
  const db = freshDb();
  const p = posted(db);
  const approval = addApproval(db, p.id, p.version, p.render.id);
  assert.equal(offered(db, p), false);
  addPost(db, p, { platform: 'instagram', state: 'cancelled', approval });
  assert.equal(offered(db, p), false, 'its post was only cancelled: it may be planned again');
  db.run('UPDATE approvals SET revoked_at = ? WHERE id = ?', ago(1), approval);
  assert.equal(offered(db, p), true);
});

test('a newer version that is being made from the render keeps the film', () => {
  const db = freshDb();
  const p = posted(db);
  const next = addVersion(db, p.id, 2);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', next, p.id);
  addJob(db, 'content.render', { contentId: p.id, versionId: next, keepRender: p.render.id }, { status: 'failed', key: `render:${next}` });
  assert.equal(offered(db, p), false, 'the copy did not come yet');
  const made = addRender(db, p.id, next, { days: 1 });
  assert.equal(offered(db, p), true, 'the new version has its own film now');
  press(db, [p]);
  assert.equal(exists(p.render.video), false);
  assert.equal(exists(made.video), true, 'the unposted new film stays');
});

const OTHER_CUT = 'c'.repeat(700); // a film with another picture or sound than the one that was posted

test('only the film that was posted goes: another cut never went out, so it is nowhere else and stays', () => {
  const db = freshDb();
  const p = posted(db);
  const older = addRender(db, p.id, p.version, { days: 60, film: OTHER_CUT });
  const newer = addRender(db, p.id, addVersion(db, p.id, 2), { days: 1 });
  const [row] = listFilms(db).rows;
  assert.deepEqual([row.files, row.bytes], [1, FILM.length], 'the question names the posted film alone');
  press(db, [p]);
  assert.deepEqual([exists(p.render.video), exists(older.video), exists(newer.video)], [false, true, true]);
  assert.equal(filmDeletedAt(older.dir, older.video), null);
});

test('an older file that is the posted film itself, bit for bit, goes with it', () => {
  const db = freshDb();
  const p = posted(db);
  const same = addRender(db, p.id, p.version, { days: 60 });
  assert.equal(listFilms(db).rows[0].files, 2);
  press(db, [p]);
  assert.deepEqual([exists(p.render.video), exists(same.video)], [false, false]);
});

test('"not yet" counts what may go once the hold ends, and never a film that was not posted', () => {
  const db = freshDb();
  const p = posted(db, { days: 2 });
  addRender(db, p.id, p.version, { days: 60 });
  addRender(db, p.id, p.version, { days: 50, film: OTHER_CUT });
  addRender(db, p.id, addVersion(db, p.id, 2), { days: 0 });
  assert.deepEqual(listFilms(db).later, { count: 1, bytes: FILM.length * 2 });
});

test('a folder two videos use: both must qualify, or the film stays and is not offered', () => {
  const db = freshDb();
  const p = posted(db);
  const other = posted(db, { days: 2 });
  addRender(db, other.id, other.version, { dir: p.render.dir, film: null, videoPath: p.render.video, reusedFrom: p.render.id, days: 29 });
  assert.equal(offered(db, p), false, 'the other one was posted 2 days ago');
  db.run('UPDATE posts SET published_at = ? WHERE content_id = ?', ago(9), other.id);
  const listed = listFilms(db).rows;
  assert.equal(listed.reduce((n, r) => n + r.files, 0), 2, 'the shared film is counted once, beside the film of the other');
  press(db, listed);
  assert.equal(exists(p.render.video), false);
});

test('a film another video names from outside its own folder stays while that video needs it', () => {
  const db = freshDb();
  const p = posted(db);
  const other = posted(db, { post: { state: 'scheduled' } });
  addRender(db, other.id, other.version, { film: null, videoPath: p.render.video });
  assert.equal(offered(db, p), false);
});

test('a new version that reuses the folder and is not posted keeps the film', () => {
  const db = freshDb();
  const p = posted(db);
  const next = addVersion(db, p.id, 2);
  db.run('UPDATE content_items SET current_version_id = ?, state = ? WHERE id = ?', next, 'review_required', p.id);
  addRender(db, p.id, next, { dir: p.render.dir, film: null, videoPath: p.render.video, reusedFrom: p.render.id, days: 1 });
  assert.equal(offered(db, p), false);
});

test('a running job of the video keeps its films; a waiting check of numbers does not', () => {
  const cases = [
    ['content.qc', (p) => ({ contentId: p.id }), 'running'], ['content.fb_version', (p) => ({ renderId: p.render.id }), 'queued'],
    ['publish.reconcile', (p) => ({ postId: p.post }), 'paused'], ['takes.join', (p) => ({ contentId: p.id }), 'queued'],
    ['analytics.collect', (p) => ({ postId: p.post }), 'running'],
  ];
  for (const [type, payload, status] of cases) {
    const db = freshDb();
    const p = posted(db);
    addJob(db, type, payload(p), { status });
    assert.equal(offered(db, p), false, `${type} ${status}`);
  }
  const db = freshDb();
  const p = posted(db);
  addJob(db, 'analytics.collect', { postId: p.post }, { status: 'queued' });
  addJob(db, 'content.qc', { contentId: p.id }, { status: 'succeeded' });
  assert.equal(offered(db, p), true);
});

test('only a normal file inside the media folder: nothing outside it, no link, no recording', (t) => {
  const db = freshDb();
  const outside = path.join(paths.data, 'uploads', uid('rec'));
  fs.mkdirSync(outside, { recursive: true });
  const recording = path.join(outside, 'final.mp4');
  fs.writeFileSync(recording, 'his recording');

  const points = posted(db, { film: null });
  db.run('UPDATE renders SET video_path = ? WHERE id = ?', recording, points.render.id);

  const junction = posted(db, { film: null });
  const link = path.join(paths.media, junction.id, 'junction');
  fs.symlinkSync(outside, link, 'junction');
  db.run('UPDATE renders SET dir = ?, video_path = ? WHERE id = ?', link, path.join(link, 'final.mp4'), junction.render.id);

  const folder = posted(db, { film: null });
  fs.mkdirSync(folder.render.video);

  const asset = posted(db);
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, 'presenter_video', ?, 'upload', 'own', ?)", uid('ast'), asset.render.video, ago(1));

  assert.deepEqual(ids(db), []);
  press(db, [points, junction, folder, asset]);
  assert.equal(fs.readFileSync(recording, 'utf8'), 'his recording');
  assert.equal(exists(asset.render.video), true);

  const linked = posted(db, { film: null });
  try {
    fs.symlinkSync(recording, linked.render.video, 'file');
  } catch (err) {
    t.diagnostic(`a link to a file could not be made here (${err.code}): that part was not checked`);
    return;
  }
  assert.equal(offered(db, linked), false);
});

test('a press deletes the two films only: the cover, the captions, every row and the render stay', () => {
  const db = freshDb();
  const p = posted(db, { copy: COPY });
  const before = ['content_items', 'content_versions', 'renders', 'approvals', 'posts'].map((t) => db.all(`SELECT * FROM ${t}`));
  const done = press(db, [p]);
  assert.deepEqual(done, { videos: 1, files: 2, bytes: FILM.length + COPY.length, held: 0, stayed: 0 });
  assert.deepEqual([exists(p.render.video), exists(p.render.copy)], [false, false]);
  assert.deepEqual([exists(p.render.cover), exists(p.render.srt)], [true, true]);
  assert.deepEqual(['content_items', 'content_versions', 'renders', 'approvals', 'posts'].map((t) => db.all(`SELECT * FROM ${t}`)), before);
  assert.equal(filmDeletedAt({ dir: p.render.dir, video_path: p.render.video })?.slice(0, 10), ago(0).slice(0, 10));
  const audit = db.all("SELECT actor, details_json FROM audit_log WHERE action = 'films.delete'");
  assert.equal(audit.length, 1, 'one line per press');
  assert.equal(audit[0].actor, 'owner');
  assert.deepEqual(JSON.parse(audit[0].details_json), { what: 'films', files: 2, bytes: FILM.length + COPY.length, pieces: [p.id], held: 0, stayed: 0 });
  assert.deepEqual(ids(db), []);
  assert.deepEqual(listFilms(db).later, { count: 0, bytes: 0 });
  pruneRenders(db, { olderThanDays: 3 });
  assert.equal(exists(p.render.cover), true, 'the daily clean-up still keeps the folder of a posted video');
});

test('only what was ticked goes', () => {
  const db = freshDb();
  const [a, b] = [posted(db), posted(db)];
  press(db, [a]);
  assert.deepEqual([exists(a.render.video), exists(b.render.video)], [false, true]);
});

test('everything is checked again at the press: a post planned after the list was read keeps the film', () => {
  const db = freshDb();
  const [a, b] = [posted(db), posted(db)];
  const list = listFilms(db).rows.map((r) => r.id);
  assert.equal(list.length, 2);
  addPost(db, a, { platform: 'instagram', state: 'scheduled' });
  const done = deleteFilms(db, { ids: list });
  assert.deepEqual([done.videos, done.stayed], [1, 1]);
  assert.deepEqual([exists(a.render.video), exists(b.render.video)], [true, false]);
  assert.deepEqual(listFilms(db).later, { count: 1, bytes: FILM.length }, 'and it is counted as not yet');
});

test('a press never deletes more files than its question named', () => {
  const db = freshDb();
  const [a, b] = [posted(db), posted(db)];
  assert.equal(listFilms(db).rows.reduce((n, r) => n + r.files, 0), 2);
  fs.writeFileSync(a.render.copy, COPY); // the Facebook copy was made after the list was read
  assert.throws(() => press(db, [a, b], { most: 2 }), (err) => err.code === 'conflict' && /list has changed/.test(err.message));
  assert.deepEqual([a.render.video, a.render.copy, b.render.video].map(exists), [true, true, true], 'nothing was deleted');
  assert.equal(press(db, [a, b], { most: 3 }).files, 3);
});

test('a film whose day cannot be noted stays: no screen could say what happened to it', (t) => {
  const db = freshDb();
  const p = posted(db);
  fs.mkdirSync(path.join(p.render.dir, MARKER)); // nothing can be written there
  const done = press(db, [p]);
  assert.deepEqual([done.files, done.held, exists(p.render.video)], [0, 1, true]);

  // a full disk is the reason he deletes: the film goes first and makes the room for the note
  const full = posted(db);
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (path.basename(String(file)) === MARKER && exists(full.render.video)) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    return write(file, ...rest);
  });
  assert.equal(press(db, [full]).files, 1);
  assert.ok(filmDeletedAt({ dir: full.render.dir, video_path: full.render.video }), 'noted after the film made room');
});

test('a file another program holds stays, is counted, and a second press finishes it', () => {
  const db = freshDb();
  const p = posted(db, { copy: COPY });
  const holds = (f) => { if (f.endsWith('final.mp4')) throw Object.assign(new Error('held'), { code: 'EBUSY' }); fs.unlinkSync(f); };
  const done = press(db, [p], { unlink: holds });
  assert.deepEqual([done.videos, done.files, done.bytes, done.held], [1, 1, COPY.length, 1]);
  assert.equal(filmDeletedAt({ dir: p.render.dir, video_path: p.render.video }), null, 'it is not said to be deleted');
  const again = press(db, [p]);
  assert.deepEqual([again.files, again.bytes, again.held], [1, FILM.length, 0]);
  assert.equal(exists(p.render.video), false);
});

test('a file that is already gone is not an error, and a second press on the same video does nothing', () => {
  const db = freshDb();
  const p = posted(db, { copy: COPY });
  const vanishes = (f) => { fs.unlinkSync(f); fs.unlinkSync(f); };
  assert.equal(press(db, [p], { unlink: vanishes }).held, 0);
  assert.deepEqual(press(db, [p]), { videos: 0, files: 0, bytes: 0, held: 0, stayed: 0 });
});

test('the Facebook copies alone: the film stays, and a copy without its film is not offered as one', () => {
  const db = freshDb();
  const p = posted(db, { copy: COPY });
  const orphan = posted(db, { copy: COPY, film: null });
  const rows = listFilms(db).rows;
  assert.equal(rows.find((r) => r.id === orphan.id).copies, 0, 'the app could not make it again');
  const done = press(db, [p, orphan], { copies: true });
  assert.deepEqual([done.videos, done.files, done.bytes], [1, 1, COPY.length]);
  assert.deepEqual([exists(p.render.video), exists(p.render.copy), exists(orphan.render.copy)], [true, false, true]);
  assert.equal(filmDeletedAt({ dir: p.render.dir, video_path: p.render.video }), null);
  assert.equal(JSON.parse(db.get("SELECT details_json AS d FROM audit_log WHERE action = 'films.delete'").d).what, 'copies');
});
