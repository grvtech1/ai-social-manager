// P1D D2: the Make screen's read model (src/looks/make-state.js, make-signals.js, make-voice.js, shot-rows.js).
// Reads only: nothing here writes a row, adds a version or touches an approval.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshDb } from './helpers.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { speechText } from '../src/media/tts.js';
import { TAKE_KIND } from '../src/content/takes-job.js';
import { lineHash } from '../src/looks/text-hash.js';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { planScriptLooks, setOwnerLook, looksView } from '../src/looks/service.js';
import { makeState } from '../src/looks/make-state.js';
import { secondsOf, tooLongFor3d } from '../src/looks/line-seconds.js';
import { makeSignals, SHOT_ADAPTERS } from '../src/looks/make-signals.js';
import { voiceOf } from '../src/looks/make-voice.js';
import { SHOT_ADAPTERS as MAKERS } from '../src/looks/availability.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { OK_CHECKS, DISK_BLOCKED, SIGNAL_DEPS, setupScript, shotJob, keepShotPicture, voiceAsset, approveAndSchedule } from './looks-make-helpers.js';

const fingerprint = (pkg) => crypto.createHash('sha256').update(pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');
const state = (f, { checks = OK_CHECKS, canWrite = true, deps = SIGNAL_DEPS } = {}) => makeState(f.ctx, f.item.id, { canWrite, checks, deps });
const textOf = (f, id) => f.pkg.scenes.find((s) => s.id === id).narration;
const pick = (f, id, look) => setOwnerLook(f.ctx, f.item.id, id, { look, rev: 0 });

test('the answer has the keys the Make screen reads, for a scripted video', async () => {
  const f = setupScript();
  const d = await state(f);
  assert.deepEqual(Object.keys(d).sort(), ['availability', 'canWrite', 'capabilities', 'editable', 'estimates', 'item', 'lines', 'looks', 'madeAs', 'pickId', 'presenter', 'queue', 'seconds', 'shotPromotion', 'shots', 'state', 'unplanned', 'versionId', 'voice']);
  assert.equal(d.state, 'ready');
  assert.deepEqual(d.item, { id: f.item.id, title: f.pkg.topic.title, lang: f.pkg.language, state: 'scripted', approved: false, scheduled: false });
  assert.equal(d.madeAs, 'face');
  assert.equal(d.canWrite, true);
  assert.equal(d.unplanned, f.lineIds.length);
  assert.equal(d.pickId, null);
  assert.deepEqual(d.looks.map((l) => l.key), LOOK_KEYS);
  assert.ok(f.lineIds.length >= 3);
  const line = d.lines[0];
  assert.deepEqual(Object.keys(line).sort(), ['end', 'evidence', 'frame', 'inVideo', 'lineId', 'long3d', 'look', 'n', 'noPage', 'nothing3d', 'object3d', 'pickId', 'reason', 'rev', 'role', 'show3d', 'shut', 'source', 'start', 'text', 'timeApprox', 'timing']);
  assert.deepEqual([line.lineId, line.n, line.text, line.look, line.source, line.rev, line.pickId], ['s1', 1, textOf(f, 's1'), null, null, 0, null]);
  assert.deepEqual(Object.keys(line.frame).sort(), ['kind', 'real', 'text', 'url']);
  assert.deepEqual(Object.keys(d.availability).sort(), [...LOOK_KEYS].sort());
  assert.deepEqual(d.queue, { running: 0, waiting: 0 });
});

test('it is deeply frozen and writes nothing', async () => {
  const f = setupScript();
  await planScriptLooks(f.ctx, f.item.id);
  const rows = () => JSON.stringify(['line_looks', 'ai_picks', 'jobs', 'content_versions', 'approvals', 'assets'].map((t) => f.db.all(`SELECT * FROM ${t}`)));
  const before = rows();
  const d = await state(f);
  const frozen = (v) => v === null || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(frozen));
  assert.ok(frozen(d), 'every object in the answer is frozen');
  assert.equal(rows(), before);
});

test('with no history, every look that renders says "no history yet" and the instant ones say "ready"', async () => {
  const f = setupScript();
  const d = await state(f);
  for (const row of d.estimates.lines) {
    for (const look of ['screen', '3d', 'clip', 'riso']) assert.deepEqual([row.byLook[look].label, row.byLook[look].basis, row.byLook[look].minutes], ['no history yet', 'none', null], look);
    for (const look of ['face', 'text']) assert.deepEqual([row.byLook[look].label, row.byLook[look].basis], ['ready', 'instant'], look);
  }
  assert.deepEqual(d.estimates.totals, { remainingMinutes: 0, unknownShots: 0 }, 'no line has a look yet: nothing is left to make');
});

test('earlier runs give the median, scaled to the length of the shot, with "from K earlier runs"', async () => {
  const f = setupScript();
  voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), perLine: 6 });
  [1, 2, 3].forEach((minutes, i) => shotJob(f.db, { contentId: f.item.id, lineId: 's9', look: 'screen', textHash: 'x', status: 'succeeded', minutes, seconds: 6, at: Date.UTC(2026, 11, 1) + i * 3_600_000 }));
  const d = await state(f);
  const screen = d.estimates.lines[0].byLook.screen;
  assert.deepEqual([screen.minutes, screen.label, screen.basis, screen.samples], [2, 'about 2 min from 3 earlier runs', 'history', 3]);
  assert.equal(d.estimates.lines[0].byLook['3d'].label, 'no history yet', 'a look with no rows has no number');
});

test('totals: minutes left for shots not made yet, and the count of shots with no history', async () => {
  const f = setupScript();
  voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), perLine: 6 });
  [1, 2, 3].forEach((minutes, i) => shotJob(f.db, { contentId: f.item.id, lineId: 's9', look: 'screen', textHash: 'x', status: 'succeeded', minutes, at: Date.UTC(2026, 11, 1) + i * 3_600_000 }));
  pick(f, 's1', 'screen');
  pick(f, 's2', '3d');
  pick(f, 's3', 'text');
  const d = await state(f);
  assert.deepEqual(d.estimates.totals, { remainingMinutes: 2, unknownShots: 1 });
  assert.ok(d.estimates.lines.length === f.lineIds.length && d.estimates.lines.every((l, i) => l.lineId === f.lineIds[i]));
});

test('totals: only unknown shots left means no minutes at all, never a made-up number', async () => {
  const f = setupScript();
  pick(f, 's2', '3d');
  assert.deepEqual((await state(f)).estimates.totals, { remainingMinutes: null, unknownShots: 1 });
});

test('looks that cannot be made say why and what to do; the ones that can say Ready', async () => {
  const f = setupScript();
  const d = await state(f);
  assert.equal(d.availability.face.available, true);
  assert.equal(d.availability.text.available, true);
  assert.equal(d.availability.screen.available, true);
  for (const look of ['3d', 'riso', 'clip']) {
    const a = d.availability[look];
    assert.equal(a.available, false, look);
    assert.ok(a.reason.length > 10 && a.fix.length > 10, look);
    assert.equal(/[A-Za-z]:\\|\/Users\//.test(`${a.reason}${a.fix}`), false, 'no path');
  }
  assert.equal(d.availability['3d'].reason, '3D reels are switched off.', 'the shot maker of 3D exists (D7): the engine setting is what stops it');
  assert.equal(d.availability.riso.reason, 'Paper drawing is switched off.', 'the shot maker of Paper drawing exists (D6): the setting is what stops it');
});

test('a full disk blocks the looks that render and not Your face or Text card', async () => {
  const f = setupScript();
  const d = await state(f, { checks: DISK_BLOCKED });
  assert.equal(d.availability.screen.available, false);
  assert.match(d.availability.screen.reason, /^The main drive is low \(about 0\.8 GB free, a page capture needs 1\.2 GB\)/);
  assert.equal(d.availability.screen.waits, 'disk');
  assert.equal(d.availability.face.available, true);
  assert.equal(d.availability.text.available, true);
});

test('a preflight that failed to load is "not checked" (null), never ready', async () => {
  const f = setupScript();
  const d = await state(f, { checks: null });
  assert.equal(d.availability.screen.available, null);
  assert.match(d.availability.screen.reason, /not checked/i);
  assert.equal(d.availability.text.available, true);
});

test('a full AI video has no face video: Your face is not available and the video is madeAs ai', async () => {
  const f = setupScript({ presenter: null });
  const d = await state(f);
  assert.equal(d.madeAs, 'ai');
  assert.equal(d.availability.face.available, false);
  assert.match(d.availability.face.reason, /no face video/i);
});

test('timing: without a measured voice the times are "about" and run from the script pace', async () => {
  const f = setupScript();
  const d = await state(f);
  assert.ok(d.lines.every((l) => l.timeApprox === true));
  assert.equal(d.lines[0].start, 0);
  assert.ok(d.lines.every((l, i) => l.end >= l.start && (i === 0 || l.start >= d.lines[i - 1].start)));
  assert.ok(d.lines.slice(0, -1).every((l, i) => l.end === d.lines[i + 1].start), 'a line ends where the next begins');
  assert.equal(d.lines.at(-1).end, d.seconds);
  assert.deepEqual(d.voice, { assetId: null, matches: null, measured: false, audioUrl: null, clip: 'camera' }); // the helper's presenter is a camera clip
});

test('timing: with a voice that matches the script the times are the measured ones', async () => {
  const f = setupScript();
  const assetId = voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), perLine: 5 });
  const d = await state(f);
  assert.ok(d.lines.every((l, i) => l.timeApprox === false && l.start === i * 5 && l.end === (i + 1) * 5));
  assert.equal(d.seconds, f.lineIds.length * 5);
  assert.deepEqual(d.voice, { assetId, matches: true, measured: true, audioUrl: '/files/voices/voice.wav', clip: 'camera' }); // the helper's presenter is a camera clip
});

test('a voice made for another script does not match: times stay "about", the voice is named, no audio link', async () => {
  const f = setupScript();
  const assetId = voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: 'not-this-script' });
  const d = await state(f);
  assert.deepEqual(d.voice, { assetId, matches: false, measured: false, audioUrl: null, clip: 'camera' }); // the helper's presenter is a camera clip
  assert.ok(d.lines.every((l) => l.timeApprox === true));
});

test('a voice of another video is not this video\'s voice', async () => {
  const f = setupScript();
  const other = createContentItem(f.db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
  voiceAsset(f.db, { contentId: other.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg) });
  assert.equal((await state(f)).voice.assetId, null);
});

test('a recorded narration (audio_narration) counts like a made voice', async () => {
  const f = setupScript();
  const assetId = voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), kind: 'audio_narration' });
  assert.deepEqual([(await state(f)).voice.assetId, (await state(f)).voice.matches], [assetId, true]);
});

test('a voice whose scene list is not this script\'s lines is not measured', async () => {
  const f = setupScript();
  voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds.slice(1), fingerprint: fingerprint(f.pkg) });
  const d = await state(f);
  assert.deepEqual([d.voice.matches, d.voice.measured], [false, false]);
  assert.ok(d.lines.every((l) => l.timeApprox));
});

test('shots: an instant look is ready, a look that needs a render is "none" until its job has finished', async () => {
  const f = setupScript();
  pick(f, 's1', 'text');
  pick(f, 's2', 'screen');
  pick(f, 's3', 'face');
  const byLine = Object.fromEntries((await state(f)).shots.map((s) => [s.lineId, s]));
  assert.deepEqual([byLine.s1.state, byLine.s1.look], ['ready', 'text']);
  assert.equal(byLine.s2.state, 'none');
  assert.equal(byLine.s3.state, 'none', 'Your face with no take of his is a sample picture, never shown as ready');
  assert.equal(Object.keys(byLine).length, 3, 'a line with no look has no shot');
});

test('shots: Your face with a real take of his is ready and shows a frame of it', async () => {
  const f = setupScript();
  const takeId = newId('ast');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, created_at, meta_json) VALUES (?, ?, 'x', 'take.webm', 'x', 'user_upload', 'owned', 1, '[]', ?, ?)", takeId, TAKE_KIND, nowIso(), JSON.stringify({ takeLook: { seconds: 5 } }));
  pick(f, 's3', 'face');
  const s3 = (await state(f)).shots.find((s) => s.lineId === 's3');
  assert.deepEqual([s3.state, s3.previewUrl], ['ready', `/api/takes/${takeId}/frame?t=1`]);
});

test('shots: queued, making, ready and failed come from the job rows; the queue shows what is ahead', async () => {
  const f = setupScript();
  for (const [id, look] of [['s1', 'screen'], ['s2', 'screen'], ['s3', 'screen'], ['s4', 'screen']]) pick(f, id, look);
  const hash = (id) => lineHash(textOf(f, id));
  const base = Date.now();
  shotJob(f.db, { contentId: f.item.id, lineId: 's1', look: 'screen', textHash: hash('s1'), status: 'succeeded', seconds: 4, at: base - 5000 });
  keepShotPicture({ contentId: f.item.id, versionId: f.version.id, lineId: 's1' });
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: hash('s2'), status: 'running', at: base - 4000 });
  shotJob(f.db, { contentId: f.item.id, lineId: 's3', look: 'screen', textHash: hash('s3'), status: 'queued', at: base - 3000 });
  shotJob(f.db, { contentId: f.item.id, lineId: 's4', look: 'screen', textHash: hash('s4'), status: 'failed', error: 'Chrome stopped at C:\\Users\\someone\\work\\page.log: Error: Protocol error', at: base - 2000 });
  const d = await state(f);
  const by = Object.fromEntries(d.shots.map((s) => [s.lineId, s]));
  assert.deepEqual([by.s1.state, by.s1.seconds, by.s1.previewUrl], ['ready', 4, `/api/content/${f.item.id}/shots/s1/preview?look=screen`]);
  assert.deepEqual([by.s2.state, by.s2.position, by.s2.ahead], ['making', 1, []]);
  assert.deepEqual([by.s3.state, by.s3.position], ['queued', 2]);
  assert.deepEqual(by.s3.ahead, [{ type: 'shot.render', contentId: f.item.id, lineId: 's2' }]);
  assert.equal(by.s4.state, 'failed');
  assert.ok(by.s4.error.message.length > 5 && by.s4.error.fix.length > 5);
  assert.equal(/[A-Za-z]:\\|Users|\.log/.test(`${by.s4.error.message}${by.s4.error.fix}`), false, 'no path in a failure');
  assert.deepEqual(d.queue, { running: 1, waiting: 1 });
});

test('shots: the jobs ahead of a shot never name another video: only what the screen needs (a count, and this video\'s own line)', async () => {
  const f = setupScript();
  pick(f, 's1', 'screen');
  pick(f, 's2', 'screen');
  const hash = (id) => lineHash(textOf(f, id));
  const base = Date.now();
  shotJob(f.db, { contentId: 'cnt_someone_elses', lineId: 'secret-line', look: 'screen', textHash: 'h', status: 'running', at: base - 4000 });
  shotJob(f.db, { contentId: f.item.id, lineId: 's1', look: 'screen', textHash: hash('s1'), status: 'queued', at: base - 3000 });
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: hash('s2'), status: 'queued', at: base - 2000 });
  const by = Object.fromEntries((await state(f)).shots.map((s) => [s.lineId, s]));
  assert.deepEqual(by.s1.ahead, [{ type: 'shot.render', contentId: '', lineId: null }], 'another video\'s job is a job, nothing more');
  assert.deepEqual(by.s2.ahead, [{ type: 'shot.render', contentId: '', lineId: null }, { type: 'shot.render', contentId: f.item.id, lineId: 's1' }]);
  assert.equal(JSON.stringify(by).includes('cnt_someone_elses') || JSON.stringify(by).includes('secret-line'), false);
});

test('shots: a paused job (it waits for D: or the disk) is shown as paused: no place in the queue, and it is not "ahead" of anyone', async () => {
  const f = setupScript();
  pick(f, 's1', 'screen');
  pick(f, 's2', 'screen');
  const hash = (id) => lineHash(textOf(f, id));
  const base = Date.now();
  shotJob(f.db, { contentId: f.item.id, lineId: 's1', look: 'screen', textHash: hash('s1'), status: 'paused', at: base - 3000 });
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: hash('s2'), status: 'queued', at: base - 2000 });
  const d = await state(f);
  const by = Object.fromEntries(d.shots.map((s) => [s.lineId, s]));
  assert.deepEqual([by.s1.state, by.s1.position, by.s1.ahead], ['paused', null, []]);
  assert.deepEqual([by.s2.state, by.s2.position, by.s2.ahead], ['queued', 1, []], 'the paused job is not in front of it');
  assert.deepEqual(d.queue, { running: 0, waiting: 1 });
});

test('shots: a job made for other words of the line, or for another look, is ignored', async () => {
  const f = setupScript();
  pick(f, 's2', 'screen');
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: lineHash('some older words'), status: 'succeeded' });
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: '3d', textHash: lineHash(textOf(f, 's2')), status: 'succeeded' });
  shotJob(f.db, { contentId: 'cnt_other', lineId: 's2', look: 'screen', textHash: lineHash(textOf(f, 's2')), status: 'succeeded' });
  assert.equal((await state(f)).shots.find((s) => s.lineId === 's2').state, 'none');
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: lineHash(textOf(f, 's2')), status: 'succeeded' });
  keepShotPicture({ contentId: f.item.id, versionId: f.version.id, lineId: 's2' });
  assert.equal((await state(f)).shots.find((s) => s.lineId === 's2').state, 'ready');
});

test('shots: when the look of a line changes, the old look\'s finished job no longer shows', async () => {
  const f = setupScript();
  pick(f, 's2', 'screen');
  shotJob(f.db, { contentId: f.item.id, lineId: 's2', look: 'screen', textHash: lineHash(textOf(f, 's2')), status: 'succeeded' });
  setOwnerLook(f.ctx, f.item.id, 's2', { look: '3d', rev: 1 });
  const s2 = (await state(f)).shots.find((s) => s.lineId === 's2');
  assert.deepEqual([s2.look, s2.state, s2.previewUrl], ['3d', 'none', null]);
});

test('the item block says when the video is approved and when a post is scheduled', async () => {
  const f = setupScript();
  approveAndSchedule(f);
  assert.deepEqual((await state(f)).item, { id: f.item.id, title: f.pkg.topic.title, lang: f.pkg.language, state: (await state(f)).item.state, approved: true, scheduled: true });
});

test('pickId is the newest pick of looks that Undo can still put back', async () => {
  const f = setupScript();
  const { pickId } = planScriptLooks(f.ctx, f.item.id);
  const d = await state(f);
  assert.equal(d.pickId, pickId);
  assert.ok(d.lines.every((l) => l.pickId === pickId && l.source === 'ai' && l.look));
  assert.equal(d.unplanned, 0);
});

test('a video with no script is state no_script and has no lines', async () => {
  const db = freshDb('looks-make');
  const item = createContentItem(db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const ctx = { db, settings: {}, dataDir: '.', secrets: null };
  const d = await makeState(ctx, item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.deepEqual([d.state, d.lines, d.shots, d.seconds, d.unplanned, d.canWrite], ['no_script', [], [], null, 0, true]);
  assert.equal(d.item.title, 'No script');
  assert.equal(d.looks.length, 6);
});

test('a video made from his recording is state recording, with no lines', async () => {
  const f = recordingVideo();
  const ctx = { db: f.db, settings: f.settings, dataDir: '.', secrets: null };
  const d = await makeState(ctx, f.id, { canWrite: false, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.deepEqual([d.state, d.lines, d.canWrite], ['recording', [], false]);
});

test('an unknown video is a 404', async () => {
  const f = setupScript();
  await assert.rejects(() => makeState(f.ctx, 'cnt_nope', { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS }), (e) => e.status === 404);
});

test('a line with no words has no time: a zero-length scene of an empty line is measured, of a spoken line it is not', () => {
  const f = setupScript();
  const spoken = (n) => ({ id: n, narration: `line ${n}` });
  const pkg = { scenes: [spoken('a'), { id: 'b', narration: '' }, spoken('c')] };
  const write = (scenes) => f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'voice_narration', 'x', 'v.wav', 'x', 'generated', 'owned', 1, '[]', ?, ?, ?)", newId('ast'), f.item.id, nowIso(), JSON.stringify({ narrationFingerprint: fingerprint(pkg), scenes }));
  write([{ id: 'a', start: 0, end: 2 }, { id: 'b', start: 2, end: 2 }, { id: 'c', start: 2, end: 5 }]);
  const empty = voiceOf(f.db, '.', f.item.id, pkg);
  assert.deepEqual([empty.matches, empty.measured, empty.scenes.length], [true, true, 3]);
  f.db.run('DELETE FROM assets WHERE content_id = ?', f.item.id);
  write([{ id: 'a', start: 0, end: 2 }, { id: 'b', start: 2, end: 4 }, { id: 'c', start: 4, end: 4 }]);
  const spokenZero = voiceOf(f.db, '.', f.item.id, pkg);
  assert.deepEqual([spokenZero.matches, spokenZero.measured], [false, false], 'a spoken line cannot take no time');
});

test('a voice chosen by hand is found even when more than 20 newer narrations exist', () => {
  const f = setupScript();
  const first = voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg) });
  f.db.run("UPDATE assets SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", first);
  for (let i = 0; i < 25; i += 1) voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: 'another', name: `v${i}.wav` });
  const pinned = { ...f.pkg, voice: { ...(f.pkg.voice ?? {}), narrationAssetId: first } };
  const voice = voiceOf(f.db, '.', f.item.id, pinned);
  assert.deepEqual([voice.assetId, voice.matches, voice.measured], [first, true, true]);
  const changed = { ...pinned, scenes: pinned.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${s.narration} aur ek baat` } : s)) };
  const old = voiceOf(f.db, '.', f.item.id, changed);
  assert.deepEqual([old.assetId, old.matches, old.measured, old.audioUrl, old.scenes.length], [first, false, false, null, 0], 'a line changed: the chosen voice still says the old words');
  const other = voiceOf(f.db, '.', f.item.id, { ...f.pkg, voice: { narrationAssetId: 'ast_not_there' } });
  assert.deepEqual([other.matches, other.measured], [false, false]);
});

test('a voice with an empty scene list is never "measured" (there is nothing to time)', () => {
  const f = setupScript();
  const empty = { scenes: [] };
  voiceAsset(f.db, { contentId: f.item.id, ids: [], fingerprint: fingerprint(empty) });
  const voice = voiceOf(f.db, '.', f.item.id, empty);
  assert.deepEqual([voice.measured, voice.scenes.length], [false, 0]);
});

// ---- signals ----

const cx = (extra = {}) => ({ db: freshDb('looks-make'), settings: { engineReels: { enabled: true }, risoReels: { enabled: true } }, secrets: { has: () => true }, ...extra });
const PKG = Object.freeze({ presenter: { mode: 'camera', assetId: 'ast_1' }, sources: [{ id: 's1' }], scenes: [{ id: 's1' }] });

test('signals: what the screen reads from the video and this PC', async () => {
  const signals = await makeSignals(cx(), PKG, { engineMissing: async () => ['rhubarb'], hasBrowser: () => true, risoPack: () => ({ sha12: 'abcdef123456' }), kaggleOver: () => true });
  assert.deepEqual({ ...signals, risoPack: Boolean(signals.risoPack) }, {
    madeAs: 'face', hasFace: true, engineMissing: ['rhubarb'], risoPack: true, clipsToken: true, kaggleOver: true, hasSource: true, hasBrowser: true, shotAdapters: ['face', 'text', 'screen', 'clip', 'riso', '3d'],
  });
  assert.deepEqual(SHOT_ADAPTERS, ['face', 'text', 'screen', 'clip', 'riso', '3d']);
  assert.equal(SHOT_ADAPTERS, MAKERS, 'one list of the looks that have a shot maker, not two');
});

test('signals: no presenter = a full AI video; a page scene counts as a source; no sources = no page to show', async () => {
  const none = { engineMissing: async () => [], risoPack: () => null, kaggleOver: () => false };
  const ai = await makeSignals(cx({ secrets: { has: () => false } }), { scenes: [{ id: 's1' }], sources: [] }, none);
  assert.deepEqual([ai.madeAs, ai.hasFace, ai.hasSource, ai.clipsToken], ['ai', false, false, false]);
  const page = await makeSignals(cx(), { scenes: [{ id: 's1', broll: { kind: 'page', assetId: 'a' } }], sources: [] }, none);
  assert.equal(page.hasSource, true);
  const noClip = await makeSignals(cx(), { presenter: { mode: 'none' }, scenes: [], sources: [] }, none);
  assert.equal(noClip.madeAs, 'ai');
});

test('signals: a presenter with no clip yet and no take of his has no face video; any take of his is a face', async () => {
  const none = { engineMissing: async () => [], risoPack: () => null, kaggleOver: () => false };
  const c = cx();
  const pkg = { presenter: { mode: 'camera', assetId: null }, scenes: [], sources: [] };
  assert.equal((await makeSignals(c, pkg, none)).hasFace, false);
  c.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, created_at) VALUES ('ast_t', ?, 'x', 't.webm', 'x', 'user_upload', 'owned', 1, '[]', ?)", TAKE_KIND, nowIso());
  assert.equal((await makeSignals(c, pkg, none)).hasFace, true);
});

test('signals: a check that cannot run is null (not checked), never a guess', async () => {
  const boom = () => { throw new Error('disk gone'); };
  const signals = await makeSignals(cx(), PKG, { engineMissing: async () => { throw new Error('x'); }, risoPack: boom, kaggleOver: boom });
  assert.deepEqual([signals.engineMissing, signals.risoPack, signals.kaggleOver], [null, null, null]);
});

test('signals: the Kaggle week is read from the usage ledger: no use = not over; the busiest account over its hours = over', async () => {
  const near = { engineMissing: async () => [], risoPack: () => null };
  const small = cx({ settings: { cloud: { weeklyGpuHours: 0.01 } } });
  assert.equal((await makeSignals(small, PKG, near)).kaggleOver, false, 'nobody used any GPU this week');
  const now = Date.now();
  small.db.run("INSERT INTO kaggle_usage (id, owner, kind, ref, started_at, finished_at, created_at) VALUES ('ku_1', 'acct-one', 'clips', NULL, ?, ?, ?)", new Date(now - 11 * 60_000).toISOString(), new Date(now - 60_000).toISOString(), nowIso());
  assert.equal((await makeSignals(small, PKG, near)).kaggleOver, true, 'ten minutes against a budget of under a minute');
  const big = cx({ db: small.db, settings: { cloud: { weeklyGpuHours: 30 } } });
  assert.equal((await makeSignals(big, PKG, near)).kaggleOver, false, 'ten minutes of a 30 hour week');
});

test('signals: no script yet means nothing about the video is known', async () => {
  const signals = await makeSignals(cx(), null, { engineMissing: async () => [], risoPack: () => null, kaggleOver: () => false });
  assert.deepEqual([signals.madeAs, signals.hasFace, signals.hasSource], [undefined, undefined, undefined]);
});

test('shotsOf needs the script version: without it a job of an older script would read as ready (D3 re-review L)', async () => {
  const { shotsOf } = await import('../src/looks/shot-rows.js');
  const db = freshDb('shots-of-version');
  assert.throws(() => shotsOf(db, { contentId: 'cnt_x', lines: [], queue: [], minutesFor: () => null }), /versionId/);
  assert.deepEqual(shotsOf(db, { contentId: 'cnt_x', versionId: 'ver_x', lines: [], queue: [], minutesFor: () => null }), []);
  assert.deepEqual(shotsOf(db, { contentId: 'cnt_x', versionId: null, lines: [{ lineId: 'l1', look: 'screen', frame: null, textHash: 'h' }], queue: [], minutesFor: () => null }), [], 'no script: no shots');
});

// The 3D warning: the SAME script-pace seconds the remake refuses on (not the measured voice), so a line over 15 s is flagged before the press.
const words = (n) => Array.from({ length: n }, () => 'word').join(' ');
const longLast = (p) => ({ ...p, scenes: p.scenes.map((s, i, all) => (i === all.length - 1 ? { ...s, narration: words(75) } : s)) });

test('long3d: a line over 15 s of script pace is flagged, a short one is not, and the last line ends at the video length', async () => {
  const f = setupScript({ mutate: longLast });
  const d = await state(f);
  const last = d.lines.at(-1);
  assert.equal(last.long3d, true);
  assert.equal(tooLongFor3d(secondsOf(looksView(f.ctx, f.item.id, { canWrite: true }), d.lines.length - 1)), true, 'the same seconds the remake uses');
  assert.deepEqual(d.lines.slice(0, -1).map((l) => l.long3d), d.lines.slice(0, -1).map(() => false));
  assert.equal(typeof d.lines[0].long3d, 'boolean');
});

test('long3d: a line of 15 s or less is not flagged', async () => {
  const f = setupScript();
  const view = looksView(f.ctx, f.item.id, { canWrite: true });
  const d = await state(f);
  assert.ok(view.lines.every((_, i) => !(secondsOf(view, i) > 15)), 'the fixture script has short lines');
  assert.ok(d.lines.every((l) => l.long3d === false));
});

test('long3d (P01): with a measured voice the flag follows the measured length, the one the 3D shot is made with, not the script pace', async () => {
  const f = setupScript({ mutate: longLast });
  voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), perLine: 3 });
  const d = await state(f);
  assert.equal(d.lines.at(-1).timeApprox, false, 'the board times are measured');
  assert.ok(d.lines.at(-1).end - d.lines.at(-1).start < 15);
  assert.deepEqual(d.lines.at(-1).timing, { basis: 'measured', seconds: 3 }, 'one length for the board, the 3D check and the job');
  assert.equal(d.lines.at(-1).long3d, false, 'long by the script pace, but the voice says 3 s');
});

// ---- S4a (C1): the switch the Make screen reads, beside canWrite ----

test('shotPromotion is false unless the switch engineReels.shotPromotion is exactly true; the phone reads it too', async () => {
  const f = setupScript();
  const withSwitch = (value) => ({ ...f, ctx: { ...f.ctx, settings: { ...f.ctx.settings, engineReels: { ...f.ctx.settings.engineReels, shotPromotion: value } } } });
  assert.equal((await state(f)).shotPromotion, false, 'not set: off');
  assert.equal((await state(withSwitch(true))).shotPromotion, true);
  for (const value of [false, 'yes', 1, null, undefined]) assert.equal((await state(withSwitch(value))).shotPromotion, false, String(value));
  const noBlock = { ...f, ctx: { ...f.ctx, settings: { ...f.ctx.settings, engineReels: undefined } } };
  assert.equal((await state(noBlock)).shotPromotion, false, 'no engine block at all');
  const phone = await state(withSwitch(true), { canWrite: false });
  assert.deepEqual([phone.canWrite, phone.shotPromotion], [false, true]);
});

test('each line says what a 3D shot of it would show, or that it has nothing to show', async () => {
  const words = { s1: 'apna UPI kholo', s2: 'bas itna hi hai' };
  const f = setupScript({ mutate: (p) => ({ ...p, scenes: p.scenes.map((s) => (words[s.id] ? { ...s, narration: words[s.id] } : s)) }) });
  const d = await state(f);
  assert.deepEqual(d.lines.slice(0, 2).map((l) => l.show3d), ['The word UPI in 3D letters, because you say it.', 'No object or name to show in 3D.']);
  assert.deepEqual(d.lines.slice(0, 2).map((l) => l.object3d), ['', '']);
});
