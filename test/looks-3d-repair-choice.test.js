// P06: on a 3D line he chooses "Word" (the default) or "Repair". The choice is sent with "Make it again" and is read back from the newest preview job
// (its spec name), so it reaches the preview, the full-size master, the saved shot and the video. No engine runs: the job rows are finished by hand.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { masterShot, remakeShot } from '../src/looks/remake-service.js';
import { masterReady, verifiedMasters } from '../src/looks/shot-apply.js';
import { promoteShot } from '../src/looks/shot-promote.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { callRoute, finishMaster, finishPreview, plantSaved, real, routesOf, setLook, setStatus, tinyFile, world3d } from './looks-master-helpers.js';

const shortFirstLine = (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : s)) });
const TOOLS = { checks: OK_CHECKS, deps: SIGNAL_DEPS };

function world(t) {
  const w = world3d(t, { mutate: shortFirstLine });
  setLook(w, 's1', '3d');
  const { textHash } = w.shot('s1');
  const jobOf = (id) => w.db.get('SELECT * FROM jobs WHERE id = ?', id);
  const entry = (id) => {
    const payload = JSON.parse(jobOf(id).payload_json);
    const name = path.basename(payload.specFile);
    return { job: { id }, payload, name, spec: JSON.parse(fs.readFileSync(payload.specFile, 'utf8')), reelId: stableReelId(payload.projectDir, name) };
  };
  const remake = async (action) => entry((await remakeShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, ...(action ? { action } : {}) }, TOOLS)).data.job.id);
  const master = async () => entry((await masterShot(w.ctx, w.item.id, 's1', { versionId: w.version.id }, TOOLS)).data.job.id);
  /** The finished preview, with its file where the engine leaves it (the row is "gone" without it). */
  const finish = async (e) => {
    const result = finishPreview(w, e);
    const file = path.join(w.scratch, e.reelId, ...result.previewFile.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(await tinyFile('proxy'), file);
    w.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ ...result, bytes: fs.statSync(file).size }), e.job.id);
    return e;
  };
  const line = { lineId: 's1', look: '3d', textHash, seconds: 1 };
  const row = () => withThreeDStates(w.db, [{ lineId: 's1', look: '3d', state: 'none' }], { contentId: w.item.id, versionId: w.version.id, lines: [line], minutesFor: () => null, settings: w.settings })[0];
  return { ...w, textHash, jobOf, remake, master, finish, line, row, ready: () => masterReady(w.db, w.item.id, [line], w.settings).s1 };
}

test('Word is the default: no choice and "word" write the same spec, the same name and the same scene, byte for byte; the row says nothing new', real, async (t) => {
  const w = world(t);
  const read = (e) => [e.name, fs.readFileSync(e.payload.specFile, 'utf8'), fs.readFileSync(path.join(e.payload.projectDir, 'scenes', 'shot.js'), 'utf8')];
  const plain = await w.finish(await w.remake());
  const before = read(plain);
  assert.equal(plain.name, `${w.textHash}.spec.json`);
  assert.equal(plain.spec.beats[0].params.hero, 'DEEPSEEK');
  assert.equal('action' in w.row(), false);
  assert.deepEqual(read(await w.remake('word')), before);
});

test('Repair reaches the preview and then the full-size master, and the row says it', real, async (t) => {
  const w = world(t);
  const preview = await w.finish(await w.remake('repair'));
  assert.equal(preview.name, `${w.textHash}.repair.spec.json`);
  assert.equal(typeof preview.spec.beats[0].params.seatT, 'number');
  assert.equal(preview.spec.beats[0].params.hero, undefined, 'the repair scene draws no word');
  assert.deepEqual([w.row().state, w.row().action], ['ready', 'repair']);
  const master = await w.master();
  assert.equal(master.payload.mode, 'master');
  assert.deepEqual([master.name, master.spec], [preview.name, preview.spec]);
  assert.equal(w.row().master.state, 'queued');
});

test('a new choice puts the older preview and the older master out of use; choosing Word again does the same the other way', real, async (t) => {
  const w = world(t);
  await w.finish(await w.remake());
  await finishMaster(w, await w.master());
  assert.deepEqual([w.row().state, w.row().master.state], ['ready', 'ready']);
  const repair = await w.remake('repair');
  assert.deepEqual([w.row().state, w.row().action, w.row().master.state], ['queued', 'repair', 'none'], 'the Word preview and master are not shown for Repair');
  await w.finish(repair);
  const word = await w.remake('word');
  assert.equal(word.name, `${w.textHash}.spec.json`);
  assert.equal(w.row().state, 'queued');
  assert.equal('action' in w.row(), false);
});

test('a make again with no choice said (an older page, "Make the rest") keeps the choice the line has; a cancelled one is not a choice', real, async (t) => {
  const w = world(t);
  await w.finish(await w.remake('repair'));
  const again = await w.remake();
  assert.match(again.name, /\.repair\.spec\.json$/);
  setStatus(w, again.job.id, 'cancelled');
  await w.finish(await w.remake('word'));
  const stopped = await w.remake('repair');
  setStatus(w, stopped.job.id, 'cancelled');
  assert.equal(w.row().state, 'ready');
  assert.equal('action' in w.row(), false);
});

test('a failed job that is retried after the other choice was made still has its own scene', real, async (t) => {
  const w = world(t);
  const scene = (e) => fs.readFileSync(path.join(e.payload.projectDir, e.spec.scenes.shot), 'utf8');
  const word = await w.remake('word');
  const wordScene = scene(word);
  setStatus(w, word.job.id, 'failed');
  const repair = await w.remake('repair');
  const repairScene = scene(repair);
  assert.notEqual(repairScene, wordScene);
  assert.equal(scene(word), wordScene, 'the Repair start leaves the scene of the Word job alone');
  setStatus(w, repair.job.id, 'failed');
  await w.remake('word');
  assert.equal(scene(repair), repairScene, 'and the other way round');
});

test('one line has one active job, whatever the choice', real, async (t) => {
  const w = world(t);
  await w.remake('repair');
  await assert.rejects(w.remake('word'), (err) => err.code === 'shot_job_exists');
});

test('saving: a Repair master is saved as repair3d and goes in; after a new choice it does not, and says why', real, async (t) => {
  const w = world(t);
  await w.finish(await w.remake('repair'));
  const master = await w.master();
  await finishMaster(w, master);
  const saved = await promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: master.job.id });
  assert.equal(JSON.parse(w.db.get('SELECT meta_json FROM assets WHERE id = ?', saved.assetId).meta_json).shot.origin.template, 'repair3d');
  assert.equal(w.row().master.state, 'saved');
  assert.equal(w.ready(), true);
  await w.finish(await w.remake('word'));
  assert.equal(w.ready(), false);
  assert.deepEqual({ ...await verifiedMasters(w.db, w.item.id, [w.line], w.settings) }, {});
  assert.equal(w.row().master.state, 'none');
  assert.deepEqual(w.row().saved, { verdict: 'stale', reason: 'wrong_action' });
  await assert.rejects(promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: master.job.id }), (err) => err.code === 'shot_not_ready', 'the old choice cannot be saved any more');
  await w.finish(await w.remake('repair'));
  assert.equal(w.ready(), true, 'back to Repair: the saved shot is this choice again');
});

test('a saved Word shot does not go in for Repair, and an older clip he chose does not come back in its place', real, async (t) => {
  const w = world(t);
  const clip = await plantSaved(t, w);
  w.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ shot: { ...clip.shot, origin: { ...clip.shot.origin, route: 'stage-range' } } }), clip.id);
  await plantSaved(t, w);
  assert.equal(w.ready(), true, 'no preview job: the newest saved shot counts, as it always did');
  await w.finish(await w.remake('repair'));
  assert.equal(w.ready(), false);
});

test('the route takes word or repair and refuses anything else', async (t) => {
  const w = world(t);
  const post = (action) => callRoute(routesOf(w), 'POST', `/api/content/${w.item.id}/shots/s1/remake`, { versionId: w.version.id, action });
  assert.equal((await post('explode')).status, 422);
  const made = await post('repair');
  assert.equal(made.status, 202);
  assert.match(JSON.parse(w.jobOf(made.body.data.job.id).payload_json).specFile, /\.repair\.spec\.json$/);
});
