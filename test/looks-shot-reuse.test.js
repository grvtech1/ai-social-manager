// P08 C5, server side: a clip from one of the creator's own reels (Stage) and a drawing he made himself (Paper) are saved to one line through the same
// contract as a finished 3D shot (aipop.shot/1, routes stage-range, riso-still, riso-segment). The writer is src/looks/shot-reuse.js (pickShot); the route is
// POST /api/content/:id/shots/:lineId/pick (raw body: the timeline bytes when the lane has one, then the file), behind the switch engineReels.shotPromotion.
// Nothing is run: no Stage, no Paper run. The files are tiny synthetic pictures and clips made by ffmpeg; the database and the uploads folder are real.
// Cases: one input each, missing file, wrong project, disclosure kept, cross-project isolation, old reader, versioning, rights and origin, zero Paper runs.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { sha256File } from '../src/core/util.js';
import { probe } from '../src/media/ffmpeg.js';
import { LOOK_ROUTES, probeFacts, readShot } from '../src/looks/shot-manifest.js';
import { makeMaster } from '../src/looks/reuse-media.js';
import { pickShot } from '../src/looks/shot-reuse.js';
import { lineHash } from '../src/looks/text-hash.js';
import { savedShots } from '../src/looks/three-d-rows.js';
import { plainProblems } from './v5-strings-scan.js';
import { quiet, seedItem } from './p1b-fixtures.js';
import { approvalState, approveAndSchedule } from './looks-make-helpers.js';
import { addedUploads, callRoute, real, routesOf, setLook, uploadNames } from './looks-master-helpers.js';
import { callPick, fixtureFile, reuseWorld, stageTimeline, stageTimelineSha } from './looks-reuse-helpers.js';

const STILL_NOTE = 'Finished image. Not editable.';

async function world(t, opts) {
  const w = reuseWorld(t, opts);
  const router = routesOf(w);
  const snap = () => ({ uploads: uploadNames(), state: approvalState(w.db, w.item.id), riso: risoCounts(w.db) });
  const make = async () => (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const pick = (lineId, over) => callPick(router, w, lineId, over);
  return { ...w, router, snap, make, pick };
}
const risoCounts = (db) => ({
  jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
  steps: db.get('SELECT COUNT(*) AS n FROM riso_steps').n,
  episodes: db.get('SELECT COUNT(*) AS n FROM riso_episodes').n,
});
const rowsOf = (db, contentId) => db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'ai_video' AND json_extract(meta_json, '$.shot') IS NOT NULL ORDER BY created_at, rowid", contentId);
const shotOf = (row) => JSON.parse(row.meta_json).shot;
const errorOf = (reply, status = 409) => {
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.body.ok, false);
  return reply.body.error;
};
const filesFacts = async (file) => ({ where: 'ok', bytes: fs.statSync(file).size, sha256: await sha256File(file), ...probeFacts(await probe(file)) });

/** A refusal leaves nothing: no row, no file (no .part, no raw copy) in the uploads folder, no version, the approval, the jobs and the Paper tables as they were. */
function assertNothingVisible(f, before, why) {
  assert.equal(rowsOf(f.db, f.item.id).length, 0, `${why}: no row`);
  assert.deepEqual(addedUploads(before.uploads), [], `${why}: no file in the uploads folder`);
  assert.deepEqual(f.snap().state, before.state, `${why}: no version, approval and jobs as they were`);
  assert.deepEqual(f.snap().riso, before.riso, `${why}: no Paper run`);
}

// ---- Stage: a clip from one of his reels (route stage-range) ----

test('Stage: one clip and its timeline are saved to the 3D line: one ai_video row, a silent 1080x1920 30 fps copy as long as the line, identity = clip hash + timing hash + frames', real, async (t) => {
  const f = await world(t);
  const timeline = stageTimeline();
  const clip = await fixtureFile('clip');
  const before = f.snap();
  const reply = await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 1.5 });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['assetId', 'next', 'state']);
  assert.deepEqual([reply.body.data.state, reply.body.data.next], ['saved', 'Run checks again']);
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(row.id, reply.body.data.assetId);
  assert.deepEqual([row.kind, row.origin, row.content_id], ['ai_video', 'generated', f.item.id]);
  assert.equal(row.path, path.join(paths.uploads, `${row.id}.mp4`));
  assert.deepEqual(addedUploads(before.uploads), [`${row.id}.mp4`], 'exactly one new file: no .part and no raw copy left');
  const shot = shotOf(row);
  assert.equal(shot.schema, 'aipop.shot/1');
  assert.deepEqual({ route: shot.origin.route, mode: shot.origin.mode }, { route: 'stage-range', mode: 'master' });
  assert.deepEqual({ lineId: shot.line.lineId, contentId: shot.line.contentId, textHash: shot.line.textHash }, { lineId: 's1', contentId: f.item.id, textHash: lineHash(f.narration('s1')) });
  assert.equal(shot.origin.source.sha256, await sha256File(clip), 'the identity holds the hash of the file he chose');
  assert.equal(shot.origin.stage.timelineSha256, stageTimelineSha(timeline), 'and the timing hash of his timeline (the Stage engine receipt form)');
  assert.deepEqual(shot.origin.stage.range, { f0: 45, f1: 75 }, 'and the frames [f0, f1) of the clip on the timeline: from 1.5 s, the 30 frames of the saved copy');
  const facts = await filesFacts(row.path);
  assert.deepEqual([facts.width, facts.height, facts.hasAudio], [1080, 1920, false]);
  assert.ok(Math.abs(facts.durationS - 1) <= 1 / 30 + 0.005, `as long as the line (1 s): ${facts.durationS}`);
  assert.equal(shot.master.sha256, await sha256File(row.path), 'the master is the saved copy, byte for byte');
  assert.equal(row.sha256, shot.master.sha256);
  assert.equal(shot.master.fps, 30);
  assert.deepEqual(readShot(shot, { contentId: f.item.id, textHash: shot.line.textHash, secondsWanted: shot.line.secondsWanted, file: facts }), { verdict: 'verified', reason: null });
  assert.deepEqual(f.snap().state, before.state, 'no version, the approval and the jobs as they were');
  assert.deepEqual(f.snap().riso, before.riso);
});

test('Stage: a clip of another size and frame rate, with sound, is made the same silent 1080x1920 30 fps picture', real, async (t) => {
  const f = await world(t);
  const reply = await f.pick('s1', { kind: 'clip', file: await fixtureFile('clipOdd'), timeline: stageTimeline() });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const [row] = rowsOf(f.db, f.item.id);
  const facts = await filesFacts(row.path);
  assert.deepEqual([facts.width, facts.height, facts.hasAudio], [1080, 1920, false]);
  assert.deepEqual(shotOf(row).origin.stage.range, { f0: 0, f1: 30 }, "no start given: it starts at 0; the saved copy is the 30 frames of the line");
});

test('Stage: the timeline must come with the clip (the pick is the clip and its timeline together); nothing is saved without it', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const error = errorOf(await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip') }));
  assert.deepEqual([error.code, error.message, error.hint], ['timeline_missing', 'The timeline file is missing.', 'Choose the clip and its timeline file together.']);
  assertNothingVisible(f, before, 'no timeline');
});

test('Stage: a timeline that does not belong to the clip is refused (not a Stage timeline, not 30 fps, the clip would end after the reel)', real, async (t) => {
  const f = await world(t);
  const clip = await fixtureFile('clip');
  const before = f.snap();
  const cases = [
    ['not JSON', Buffer.from('not a timeline'), 0],
    ['no clips', stageTimeline({ clips: {} }), 0],
    ['60 fps', stageTimeline({ fps: 60 }), 0],
    ['the clip ends after the reel', stageTimeline({ dur: 20 }), 19.5],
    ['a start before 0', stageTimeline(), -1],
  ];
  for (const [why, timeline, fromS] of cases) {
    const error = errorOf(await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS }), why === 'a start before 0' ? 422 : 409);
    if (why !== 'a start before 0') assert.deepEqual([error.code, error.message, error.hint], ['timeline_mismatch', 'This timeline does not fit this clip.', 'Choose the clip and its own timeline file.'], why);
    assertNothingVisible(f, before, why);
  }
});

test('missing file and wrong file: said in plain words with what to do, nothing saved (Stage: "clip", Paper: "drawing")', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const timeline = stageTimeline();
  const cases = [
    ['clip', 's1', { kind: 'clip', file: Buffer.alloc(0), timeline }, 'pick_missing', 'This file is missing.', 'Choose another clip.'],
    ['drawing', 's2', { kind: 'drawing', file: Buffer.alloc(0) }, 'pick_missing', 'This file is missing.', 'Choose another drawing.'],
    ['clip', 's1', { kind: 'clip', file: await fixtureFile('garbage'), timeline }, 'pick_type', 'This is not a picture or a video the app can use.', 'Choose an MP4 file.'],
    ['drawing', 's2', { kind: 'drawing', file: await fixtureFile('garbage') }, 'pick_type', 'This is not a picture or a video the app can use.', 'Choose a PNG, JPEG or MP4 file.'],
    ['clip', 's1', { kind: 'clip', file: await fixtureFile('png'), timeline }, 'pick_type', 'This is not a picture or a video the app can use.', 'Choose an MP4 file.'],
    ['clip', 's1', { kind: 'clip', file: await fixtureFile('clipWide'), timeline }, 'pick_shape', 'This must be tall, like a phone screen (9:16).', 'Choose another clip.'],
    ['drawing', 's2', { kind: 'drawing', file: await fixtureFile('pngWide') }, 'pick_shape', 'This must be tall, like a phone screen (9:16).', 'Choose another drawing.'],
    ['clip', 's1', { kind: 'clip', file: await fixtureFile('clipShort'), timeline }, 'pick_short', 'This clip is shorter than the line.', 'Choose a longer clip.'],
  ];
  for (const [name, lineId, input, code, message, hint] of cases) {
    const error = errorOf(await f.pick(lineId, input));
    assert.deepEqual([error.code, error.message, error.hint], [code, message, hint], `${name} ${code}`);
    assert.deepEqual(plainProblems(`${error.message} ${error.hint}`), [], 'plain English');
    assertNothingVisible(f, before, `${name} ${code}`);
  }
});

test('the pick needs the right line, the version the screen showed and the switch; each refusal saves nothing', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const timeline = stageTimeline();
  const clip = await fixtureFile('clip');
  const wrongLook = errorOf(await f.pick('s3', { kind: 'clip', file: clip, timeline }));
  assert.deepEqual([wrongLook.code, wrongLook.message, wrongLook.hint], ['look_not_pick', 'Only a 3D shot can use a clip from your reels.', 'Pick the 3D look for this shot first.']);
  const paperOnly = errorOf(await f.pick('s1', { kind: 'drawing', file: await fixtureFile('png') }));
  assert.deepEqual([paperOnly.code, paperOnly.message, paperOnly.hint], ['look_not_pick', 'Only a Paper drawing shot can use your own drawing.', 'Pick the Paper drawing look for this shot first.']);
  const obsolete = errorOf(await f.pick('s1', { kind: 'clip', file: clip, timeline, versionId: 'ver_old' }));
  assert.equal(obsolete.code, 'shot_obsolete');
  assertNothingVisible(f, before, 'refused');
  const off = await world(t, { promotion: false });
  const offBefore = off.snap();
  const offError = errorOf(await off.pick('s1', { kind: 'clip', file: clip, timeline }));
  assert.deepEqual([offError.code, offError.message, offError.hint], ['promotion_off', 'Saving 3D shots is switched off.', 'Turn it on in Settings, Reel engine.']);
  assertNothingVisible(off, offBefore, 'switch off');
});

test('the same clip chosen twice is one save: the second answer is the same asset, one row, one file', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const input = { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline(), fromS: 2 };
  const first = await f.pick('s1', input);
  const second = await f.pick('s1', input);
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal(second.body.data.assetId, first.body.data.assetId);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.equal(addedUploads(before.uploads).length, 1, 'one file');
});

test('a laptop-only route: over the phone the pick is refused with the sentence and the hint of the other shot routes', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const error = errorOf(await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline(), phone: true }), 403);
  assert.deepEqual([error.code, error.message, error.hint], ['laptop_only', 'Make and save shots at the laptop.', 'Open the app on the laptop.']);
  assertNothingVisible(f, before, 'phone');
});

// ---- Paper: a finished drawing he made himself (routes riso-still, riso-segment) ----

test('Paper: a picture is stored as a looped ai_video (1080x1920, 30 fps, as long as the line, silent), route riso-still, with the disclosure "Finished image. Not editable."', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const picture = await fixtureFile('png');
  const reply = await f.pick('s2', { kind: 'drawing', file: picture });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const [row] = rowsOf(f.db, f.item.id);
  assert.deepEqual([row.kind, row.origin, row.content_id], ['ai_video', 'generated', f.item.id]);
  assert.equal(row.path, path.join(paths.uploads, `${row.id}.mp4`));
  assert.deepEqual(addedUploads(before.uploads), [`${row.id}.mp4`]);
  const shot = shotOf(row);
  assert.deepEqual({ route: shot.origin.route, mode: shot.origin.mode, kind: shot.origin.source.kind }, { route: 'riso-still', mode: 'master', kind: 'picture' });
  assert.equal(shot.origin.source.sha256, await sha256File(picture));
  const facts = await filesFacts(row.path);
  assert.deepEqual([facts.width, facts.height, facts.hasAudio], [1080, 1920, false]);
  assert.ok(Math.abs(facts.durationS - 1) <= 1 / 30 + 0.005, `the line's length: ${facts.durationS}`);
  assert.equal(shot.master.fps, 30);
  assert.equal(row.rights_note, STILL_NOTE, 'the disclosure is kept on the asset');
  assert.equal(shot.rights.disclosure, STILL_NOTE, 'and in the manifest');
  assert.deepEqual(readShot(shot, { contentId: f.item.id, textHash: shot.line.textHash, secondsWanted: shot.line.secondsWanted, file: facts }), { verdict: 'verified', reason: null });
  assert.deepEqual(f.snap().state, before.state);
});

test('Paper: a JPEG too; and a still stays distinct from editable layers (no picture row, no layer, only the finished clip row)', real, async (t) => {
  const f = await world(t);
  const reply = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('jpeg') });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM assets WHERE content_id = ? AND kind != 'ai_video'", f.item.id).n, 0, 'no image kind, no editable layer');
  assert.equal(shotOf(rowsOf(f.db, f.item.id)[0]).origin.route, 'riso-still');
});

test('Paper: a video segment is stored as an ai_video with route riso-segment; its note is not the still\'s', real, async (t) => {
  const f = await world(t);
  const reply = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('clip') });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const [row] = rowsOf(f.db, f.item.id);
  const shot = shotOf(row);
  assert.deepEqual([shot.origin.route, shot.origin.source.kind], ['riso-segment', 'video']);
  assert.notEqual(row.rights_note, STILL_NOTE);
  assert.equal(shot.rights.disclosure, undefined, 'only a still says "not editable"');
  const facts = await filesFacts(row.path);
  assert.deepEqual([facts.width, facts.height, facts.hasAudio], [1080, 1920, false]);
});

test('Paper: one input only: a timeline sent with a drawing is refused and nothing is saved', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const reply = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png'), timeline: stageTimeline() });
  assert.equal(reply.status, 422, JSON.stringify(reply.body));
  assertNothingVisible(f, before, 'a timeline with a drawing');
});

test('Paper: no Paper run is started: no job, no run row, no episode; the pick path does not load the Paper maker or its start function', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const statements = [];
  const run = f.db.run.bind(f.db);
  f.db.run = (sql, ...args) => { statements.push(String(sql)); return run(sql, ...args); };
  t.after(() => { f.db.run = run; });
  const reply = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual(f.snap().riso, before.riso, 'the jobs, riso run and episode rows are as they were');
  assert.deepEqual(statements.filter((s) => /\b(?:jobs|riso_\w+)\b/i.test(s)), [], 'no statement touched the job queue or a Paper table');
  const source = ['shot-reuse.js', 'reuse-media.js', 'pick-rows.js'].map((n) => fs.readFileSync(new URL(`../src/looks/${n}`, import.meta.url), 'utf8')).join('\n');
  assert.doesNotMatch(source, /startFromContent|adapters\/riso\.js|riso\/from-content\/start/, 'the pick never reaches the Paper start function');
});

// ---- the line states the Make screen reads (rows) ----

test('rows: GET make gives the 3D and Paper lines a pick (route, the clip address) and the reader verdict; before any pick neither has one', real, async (t) => {
  const f = await world(t);
  const none = await f.make();
  for (const lineId of ['s1', 's2']) {
    const row = none.shots.find((s) => s.lineId === lineId);
    assert.ok(!row?.pick, `${lineId}: nothing picked yet`);
  }
  await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  const made = await f.make();
  const [stage, paper] = ['s1', 's2'].map((id) => made.shots.find((s) => s.lineId === id));
  assert.deepEqual([stage.pick.route, paper.pick.route], ['stage-range', 'riso-still']);
  assert.match(stage.pick.url, new RegExp(`^/api/content/${f.item.id}/clips/ast_`));
  assert.deepEqual([stage.saved, paper.saved], [{ verdict: 'verified', reason: null }, { verdict: 'verified', reason: null }]);
  const canApply = Object.fromEntries(made.lines.map((l) => [l.lineId, l.canApply]));
  assert.deepEqual([canApply.s1, canApply.s2, canApply.s3], [true, true, undefined], 'both lines can go into the video; a Text card says nothing');
});

test('rows: with the switch off a pick says nothing (the line looks as it did)', real, async (t) => {
  const f = await world(t);
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  f.settings.engineReels.shotPromotion = false;
  const made = await f.make();
  assert.ok(!made.shots.find((s) => s.lineId === 's2')?.pick);
  assert.equal(made.lines.find((l) => l.lineId === 's2').canApply, undefined);
});

test('look switch: a drawing saved on a line is not read once the line is a 3D line, and a clip saved on a 3D line is not read once it is a Paper line', real, async (t) => {
  const f = await world(t);
  await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  setLook(f, 's2', '3d');
  setLook(f, 's1', 'riso');
  const made = await f.make();
  for (const lineId of ['s1', 's2']) {
    assert.ok(!made.shots.find((s) => s.lineId === lineId)?.pick, `${lineId}: the other look\x27s pick is not shown`);
    assert.notEqual(made.lines.find((l) => l.lineId === lineId).canApply, true, `${lineId}: and cannot go into the video`);
  }
});

test('versioning: a pick adds no version and leaves the approval alone; a new version with new words makes it "stale", and the row and its file are kept', real, async (t) => {
  const f = await world(t);
  approveAndSchedule(f);
  const before = approvalState(f.db, f.item.id);
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  assert.equal(approvalState(f.db, f.item.id), before, 'no version, approval and scheduled post as they were');
  const [row] = rowsOf(f.db, f.item.id);
  const shot = shotOf(row);
  const pkg = currentVersion(f.db, f.item.id).package;
  addVersion(f.db, f.item.id, { ...pkg, scenes: pkg.scenes.map((s) => (s.id === 's2' ? { ...s, narration: 'Quick other note.' } : s)) }, { createdBy: 'test', note: 'new words' });
  const now = lineHash(sceneOf(f, 's2').narration);
  assert.notEqual(now, shot.line.textHash);
  assert.deepEqual(readShot(shot, { contentId: f.item.id, textHash: now, secondsWanted: shot.line.secondsWanted, file: await filesFacts(row.path) }), { verdict: 'stale', reason: 'wrong_text' });
  assert.equal(rowsOf(f.db, f.item.id).length, 1, 'the row and its file are kept');
  assert.ok(fs.existsSync(row.path));
});

// ---- cross-project isolation, the old reader, rights and origin ----

test('cross-project isolation: a pick of video A is never read, applied or served for video B (same line ids), and its manifest names A', real, async (t) => {
  const f = await world(t);
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  const [row] = rowsOf(f.db, f.item.id);
  const other = seedItem(f.db, f.settings).item; // another video of the same database
  assert.deepEqual(savedShots(f.db, other.id), [], 'the other video sees no saved shot');
  assert.equal(savedShots(f.db, f.item.id).length, 1);
  const shot = shotOf(row);
  const facts = await filesFacts(row.path);
  assert.deepEqual(readShot(shot, { contentId: other.id, textHash: shot.line.textHash, secondsWanted: shot.line.secondsWanted, file: facts }), { verdict: 'unverified', reason: 'wrong_project' });
  const served = await callRoute(f.router, 'GET', `/api/content/${other.id}/clips/${row.id}`);
  assert.equal(served.status, 404, 'the clip route serves only the clips of its own video');
});

test('old reader: a manifest with a route this build does not know reads as unverified(unknown_schema) and never throws; without the manifest the file is an ordinary clip', real, async (t) => {
  const f = await world(t);
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  const [row] = rowsOf(f.db, f.item.id);
  const shot = shotOf(row);
  const facts = await filesFacts(row.path);
  const ask = (s) => readShot(s, { contentId: f.item.id, textHash: shot.line.textHash, secondsWanted: shot.line.secondsWanted, file: facts });
  assert.deepEqual(ask({ ...shot, origin: { ...shot.origin, route: 'riso-still-v2' } }), { verdict: 'unverified', reason: 'unknown_schema' });
  assert.deepEqual(ask({ ...shot, schema: 'aipop.shot/9' }), { verdict: 'unverified', reason: 'unknown_schema' });
  assert.deepEqual(ask(shot), { verdict: 'verified', reason: null });
  assert.deepEqual(LOOK_ROUTES, { '3d': ['3d-kit', 'stage-range'], riso: ['riso-still', 'riso-segment'] });
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({}), row.id);
  assert.equal(f.db.get("SELECT kind FROM assets WHERE id = ? AND content_id = ?", row.id, f.item.id).kind, 'ai_video', 'an ordinary ai_video row of the video, as the old build reads it');
  assert.deepEqual(savedShots(f.db, f.item.id), [], 'and no saved shot');
});

test('rights and origin: both lanes save an owned, generated, CC0 row for YouTube and Instagram, with a plain credit; the manifest says generated, illustrative', real, async (t) => {
  const f = await world(t);
  await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  for (const row of rowsOf(f.db, f.item.id)) {
    assert.deepEqual([row.origin, row.license, row.usage_rights, row.illustrative, row.voice_consent], ['generated', 'CC0-1.0', 'owned', 1, 0]);
    assert.deepEqual(JSON.parse(row.platforms_allowed_json), ['youtube', 'instagram']);
    assert.deepEqual(plainProblems(`${row.attribution} ${row.rights_note}`), []);
    assert.deepEqual({ ...shotOf(row).rights, disclosure: undefined }, { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true, disclosure: undefined });
  }
});

// ---- Apply: the picked media goes into the video and is still there after it ----

async function apply(f) {
  const d = await f.make();
  return callRoute(f.router, 'POST', `/api/content/${f.item.id}/looks/apply`, { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId });
}
const sceneOf = (f, id) => currentVersion(f.db, f.item.id).package.scenes.find((s) => s.id === id);

test('Apply: a Paper line with no pick is refused with the old words; with a pick it goes in as an AI clip, no Paper run starts, and the pick is still shown on the new version', real, async (t) => {
  const f = await world(t);
  const refused = errorOf(await apply(f));
  assert.equal(refused.code, 'look_unsupported', 'the 3D and Paper lines have no saved shot yet');
  assert.match(refused.message, /Paper drawing, which cannot go into the video yet/);
  await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  const [stageRow, paperRow] = ['stage-range', 'riso-still'].map((r) => rowsOf(f.db, f.item.id).find((x) => shotOf(x).origin.route === r));
  const counts = risoCounts(f.db);
  const reply = await apply(f);
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual([sceneOf(f, 's1').broll.kind, sceneOf(f, 's1').broll.assetId], ['ai', stageRow.id]);
  assert.deepEqual([sceneOf(f, 's2').broll.kind, sceneOf(f, 's2').broll.assetId], ['ai', paperRow.id]);
  assert.equal(currentVersion(f.db, f.item.id).package.disclosures.syntheticVideo, true, 'the AI clip disclosure follows');
  assert.deepEqual({ ...risoCounts(f.db), jobs: 0 }, { ...counts, jobs: 0 }, 'no Paper run and no episode');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'riso%'").n, 0);
  const after = await f.make();
  assert.deepEqual(after.shots.find((s) => s.lineId === 's2').saved, { verdict: 'verified', reason: null }, 'the picked media is still read after Apply');
  assert.equal(after.shots.find((s) => s.lineId === 's2').pick.route, 'riso-still');
});

test('Apply: a Paper line whose picked file is gone is refused again with the old words (the Stage line is let in); a 3D line is not served a Paper pick', real, async (t) => {
  const f = await world(t);
  await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
  await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  const paper = rowsOf(f.db, f.item.id).find((r) => shotOf(r).origin.route === 'riso-still');
  fs.rmSync(paper.path);
  const error = errorOf(await apply(f));
  assert.equal(error.code, 'look_unsupported');
  assert.match(error.message, /Shot 2 uses Paper drawing/);
  assert.doesNotMatch(error.message, /Shot 1 /, 'the 3D line with its Stage clip is let in');
  // the 3D line reads only shots of its own family: the Paper picture saved for it as a Paper pick is not its shot
  const other = await world(t);
  await other.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  other.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.shot.line.lineId', 's1') WHERE content_id = ?", other.item.id);
  const made = await other.make();
  assert.ok(!made.shots.find((s) => s.lineId === 's1')?.pick, 'a Paper route saved on a 3D line is not a pick of that line');
});

// ---- P08 fix round: re-pick (H1), the frames of the range (M1), limits and clean-up (S-M1, S-L2, S-L3) ----

const pickCtx = (f) => ({ db: f.db, settings: f.settings, dataDir: paths.data, secrets: { has: () => false }, log: quiet });
/** A private copy of a fixture, as the route stages the bytes he sent (the pick renames and removes it). */
async function sandbox(t, kind) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-sandbox-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'in.src');
  fs.copyFileSync(await fixtureFile(kind), file);
  return file;
}
/** Counts the staged master files renamed into place (one per encode): a pick answered from what is saved makes none. */
function countEncodes(t) {
  const real = fs.renameSync;
  let n = 0;
  fs.renameSync = (from, ...rest) => { if (String(from).endsWith('.mp4.part')) n += 1; return real(from, ...rest); };
  t.after(() => { fs.renameSync = real; });
  return () => n;
}

test('H1 re-pick: the same clip with a corrected start replaces the saved shot of the line (same asset, same file, new range); the same input again is answered with no new encode', real, async (t) => {
  const f = await world(t);
  const clip = await fixtureFile('clip');
  const timeline = stageTimeline();
  const start = f.snap();
  const first = await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 0 });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const [one] = rowsOf(f.db, f.item.id);
  const sha = await sha256File(one.path);
  const encodes = countEncodes(t);
  const fixed = await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 1.5 });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(fixed.body.data.assetId, first.body.data.assetId, 'the same asset');
  const rows = rowsOf(f.db, f.item.id);
  assert.equal(rows.length, 1, 'no second row');
  assert.deepEqual(shotOf(rows[0]).origin.stage.range, { f0: 45, f1: 75 }, 'the corrected start: 1.5 s, the 30 frames of the line');
  assert.deepEqual([rows[0].path, await sha256File(rows[0].path)], [one.path, sha], 'the same file, byte for byte');
  assert.equal(addedUploads(start.uploads).length, 1, 'one file in the uploads folder');
  assert.equal(readShot(shotOf(rows[0]), { contentId: f.item.id, textHash: shotOf(rows[0]).line.textHash, secondsWanted: 1, file: await filesFacts(rows[0].path) }).verdict, 'verified');
  const before = encodes();
  const again = await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 1.5 });
  assert.equal(again.body.data.assetId, first.body.data.assetId);
  assert.equal(encodes(), before, 'the same input again makes no new encode');
});

test('H1 re-pick: a clip picked for a 3D line, the line then made a Paper line, the same mp4 picked as a drawing: the saved shot is replaced (route riso-segment), not refused', real, async (t) => {
  const f = await world(t);
  const clip = await fixtureFile('clip');
  const first = await f.pick('s1', { kind: 'clip', file: clip, timeline: stageTimeline() });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  setLook(f, 's1', 'riso');
  const second = await f.pick('s1', { kind: 'drawing', file: clip });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.data.assetId, first.body.data.assetId);
  const rows = rowsOf(f.db, f.item.id);
  assert.equal(rows.length, 1);
  assert.deepEqual([shotOf(rows[0]).origin.route, shotOf(rows[0]).origin.stage], ['riso-segment', undefined]);
  assert.equal(rows[0].rights_note, 'A finished Paper drawing clip you chose', 'the note of the row follows the new route');
});

test('M1 range: the frames recorded are the frames of the saved file ([f0, f0 + master frames)), not the length of the whole file he sent', real, async (t) => {
  const f = await world(t);
  for (const [name, fromS] of [['clip', 2], ['clipOdd', 0], ['clipLongAudio', 0.5]]) {
    const reply = await f.pick('s1', { kind: 'clip', file: await fixtureFile(name), timeline: stageTimeline(), fromS });
    assert.equal(reply.status, 200, `${name}: ${JSON.stringify(reply.body)}`);
    const shot = shotOf(rowsOf(f.db, f.item.id).find((r) => r.id === reply.body.data.assetId)); // (the same picture twice is the same master: one row)
    const { f0, f1 } = shot.origin.stage.range;
    assert.equal(f0, Math.round(fromS * 30), name);
    assert.equal(f1 - f0, shot.master.frames, `${name}: the range is as long as the frames in the saved file`);
    assert.equal(shot.master.frames, 30, `${name}: the line is 1 s`);
  }
});

test('M1 range: a clip whose sound is longer than its picture is measured by its picture; a picture shorter than the line is refused in plain words even when the sound is long enough', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const short = errorOf(await f.pick('s1', { kind: 'clip', file: await fixtureFile('clipShortPicture'), timeline: stageTimeline() }));
  assert.deepEqual([short.code, short.message, short.hint], ['pick_short', 'This clip is shorter than the line.', 'Choose a longer clip.']);
  assert.doesNotMatch(short.message, /silent picture/);
  assertNothingVisible(f, before, 'a picture shorter than the line');
  const ok = await f.pick('s1', { kind: 'clip', file: await fixtureFile('clipLongAudio'), timeline: stageTimeline(), fromS: 2 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(shotOf(rowsOf(f.db, f.item.id)[0]).origin.stage.range, { f0: 60, f1: 90 }, 'the picture is 30 frames: not the 60 of the whole file');
});

test('M1 range: the clip must end inside the reel: the last frame of the range is the last frame of the timeline, not one more', real, async (t) => {
  const f = await world(t);
  const clip = await fixtureFile('clip');
  const timeline = stageTimeline({ dur: 2 }); // 60 frames
  const over = errorOf(await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 31 / 30 }));
  assert.deepEqual([over.code, over.message], ['timeline_mismatch', 'This timeline does not fit this clip.'], 'frames 31 to 61 of a 60 frame reel');
  const edge = await f.pick('s1', { kind: 'clip', file: clip, timeline, fromS: 1 });
  assert.equal(edge.status, 200, JSON.stringify(edge.body));
  assert.deepEqual(shotOf(rowsOf(f.db, f.item.id)[0]).origin.stage.range, { f0: 30, f1: 60 });
});

test('S-M1 size: a picture or a clip over 2160 x 3840 is refused in plain words and nothing is saved', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const picture = errorOf(await f.pick('s2', { kind: 'drawing', file: await fixtureFile('pngHuge') }));
  assert.deepEqual([picture.code, picture.message, picture.hint], ['pick_large', 'This picture is too large.', 'Use one up to 2160 x 3840 pixels.']);
  const clip = errorOf(await f.pick('s1', { kind: 'clip', file: await fixtureFile('clipHuge'), timeline: stageTimeline() }));
  assert.deepEqual([clip.code, clip.message, clip.hint], ['pick_large', 'This clip is too large.', 'Use one up to 2160 x 3840 pixels.']);
  assertNothingVisible(f, before, 'too large');
});

test('S-M1 picture: a picture is decoded once and held (no endless re-reading of the file), has the line\'s frames at 30 fps, and the same input gives the same bytes twice (a clip too)', real, async (t) => {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-master-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = fs.readFileSync(new URL('../src/looks/reuse-media.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /'-loop'/, 'no looping input that re-reads the file for every frame');
  for (const [name, source] of [['png', { picture: true, path: await fixtureFile('png') }], ['clip', { picture: false, path: await fixtureFile('clip') }]]) {
    const out = [path.join(dir, `${name}-1.mp4`), path.join(dir, `${name}-2.mp4`)];
    for (const file of out) await makeMaster(source, file, { seconds: 1 });
    assert.equal(await sha256File(out[0]), await sha256File(out[1]), `${name}: the same bytes twice`);
    const video = (await probe(out[0])).streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([video.nb_frames, video.width, video.height, video.r_frame_rate, video.codec_name, video.pix_fmt], ['30', 1080, 1920, '30/1', 'h264', 'yuv420p'], name);
  }
});

test('S-M1 one at a time: a second pick while one is being saved is refused with 409 "Another clip or drawing is being saved."; the place is free again when it is done, and when it failed', real, async (t) => {
  const f = await world(t);
  let release;
  const gate = new Promise((r) => { release = r; });
  const slow = f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline(), gate });
  const busy = errorOf(await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') }));
  assert.deepEqual([busy.code, busy.message, busy.hint], ['pick_busy', 'Another clip or drawing is being saved.', 'Wait a moment, then try again.']);
  release();
  assert.equal((await slow).status, 200);
  const after = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') });
  assert.equal(after.status, 200, 'free again');
  const failed = errorOf(await f.pick('s2', { kind: 'drawing', file: await fixtureFile('garbage') }));
  assert.equal(failed.code, 'pick_type');
  assert.equal((await f.pick('s1', { kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline(), fromS: 1 })).status, 200, 'free again after a refusal');
});

test('S-M1 cancel: a call dropped before the answer stops the encode and leaves nothing; the place is free again', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const dropped = await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png'), closeEarly: true });
  assert.notEqual(dropped.status, 200);
  assertNothingVisible(f, before, 'a dropped call');
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-abort-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stop = new AbortController();
  const encoding = makeMaster({ picture: false, path: await fixtureFile('clip') }, path.join(dir, 'a.mp4'), { seconds: 1, signal: stop.signal });
  setTimeout(() => stop.abort(new AppError('pick_cancelled', 'The upload was cancelled.', { status: 499 })), 20);
  await assert.rejects(() => encoding, (err) => err.code === 'pick_cancelled', 'the encode ends with the reason it was stopped for, not "not a picture"');
  assert.equal((await f.pick('s2', { kind: 'drawing', file: await fixtureFile('png') })).status, 200);
});

test('S-M1 early checks: a line of another look, and a script version the screen did not show, are refused before one byte of the upload is read', real, async (t) => {
  const f = await world(t);
  const unread = () => { let reads = 0; const body = new Readable({ read() { reads += 1; this.push(Buffer.alloc(65536)); this.push(null); } }); return { body, reads: () => reads }; };
  const wrongLook = unread();
  const a = errorOf(await f.pick('s2', { kind: 'clip', body: wrongLook.body, timeline: Buffer.alloc(2) }));
  assert.equal(a.code, 'look_not_pick');
  const obsolete = unread();
  const b = errorOf(await f.pick('s1', { kind: 'clip', body: obsolete.body, versionId: 'ver_not_this_one' }));
  assert.ok(['shot_obsolete', 'conflict'].includes(b.code) || b.status === 409, JSON.stringify(b));
  assert.deepEqual([wrongLook.reads(), obsolete.reads()], [0, 0], 'the body was never read');
  assert.deepEqual(addedUploads(f.snap().uploads), [], 'and nothing was written to the uploads folder');
});

test('S-L2 picture probe: a picture is probed as a local picture only (image2, local files), as a clip is as a local MP4', () => {
  const ffmpegSource = fs.readFileSync(new URL('../src/media/ffmpeg.js', import.meta.url), 'utf8');
  assert.match(ffmpegSource, /export async function probeImage[\s\S]{0,400}'-protocol_whitelist', 'file', '-f', 'image2'/);
  const media = fs.readFileSync(new URL('../src/looks/reuse-media.js', import.meta.url), 'utf8');
  assert.match(media, /probeImage\(/);
  assert.doesNotMatch(media, /\bprobe\(file\)/, 'the plain probe, which guesses the format and follows addresses, is not used for what he sends');
});

test('S-L3 errors: a probe that fails after the copy is made is a fixed plain sentence, never a path of this PC', real, async (t) => {
  const f = await world(t);
  const before = f.snap();
  const boom = async () => { throw new Error('ffprobe failed on C:\\Users\\someone\\uploads\\ast_x.mp4.part'); };
  const file = await sandbox(t, 'png');
  await assert.rejects(
    () => pickShot(pickCtx(f), f.item.id, 's2', { kind: 'drawing', versionId: f.version.id, file }, { probe: boom }),
    (err) => err.code === 'pick_type' && !/[A-Za-z]:|\\/.test(`${err.message} ${err.hint ?? ''}`) && err.message === 'This is not a picture or a video the app can use.',
  );
  assert.deepEqual(addedUploads(before.uploads), [], 'nothing stays');
});

// ---- L1: the sentence that asks for a new OK says what is going in ----

const clipPick = async () => ({ kind: 'clip', file: await fixtureFile('clip'), timeline: stageTimeline() });
const drawingPick = async () => ({ kind: 'drawing', file: await fixtureFile('png') });
async function approvedWith(t, plan) {
  const f = await world(t);
  for (const [lineId, look, over] of plan) {
    if (look) setLook(f, lineId, look);
    const reply = await f.pick(lineId, await over());
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
  }
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', currentVersion(f.db, f.item.id).id, f.item.id);
  return f;
}

for (const [name, plan, word] of [
  ['clips only', [['s1', null, clipPick], ['s2', '3d', clipPick]], 'clip'],
  ['drawings only', [['s1', 'riso', drawingPick], ['s2', null, drawingPick]], 'drawing'],
  ['a clip and a drawing', [['s1', null, clipPick], ['s2', null, drawingPick]], 'shot'],
]) {
  test(`L1 new OK (${name}): an approved video asked to take a picked file is told "Using this ${word}", not "3D shot"`, real, async (t) => {
    const f = await approvedWith(t, plan);
    const before = f.snap().state;
    const error = errorOf(await apply(f));
    assert.equal(error.code, 'needs_confirm');
    assert.equal(error.message, `Using this ${word} makes a new version. It needs a new OK.`);
    assert.equal(error.details.threeD, true, 'the screen asks the confirm of this sentence (the field keeps its name)');
    assert.equal(f.snap().state, before, 'nothing was written');
  });
}
