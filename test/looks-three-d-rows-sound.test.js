// The Make screen's rows (src/looks/three-d-rows.js) carry the sound of a Repair shot on `master.sound`: the job's state while the full-size shot is ready (ready, fallback, silent),
// the saved shot's after the save (saved, none). A title shot has no such key. The engine is not run; the rows are the real ones over a database made by hand.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { promoteShot } from '../src/looks/shot-promote.js';
import { lineHash } from '../src/looks/text-hash.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { finishMaster, finishPreview, queueShotJob, real, setLook, world3d } from './looks-master-helpers.js';

async function world(t, { sound, action = 'repair' }) {
  const w = world3d(t, { promotion: true });
  setLook(w, 's1', '3d');
  finishPreview(w, queueShotJob(w, { mode: 'preview', seconds: 1, action }));
  const entry = queueShotJob(w, { mode: 'master', seconds: 1, action });
  await finishMaster(w, entry, { sound });
  const lines = [{ lineId: 's1', look: '3d', textHash: lineHash(w.narration('s1')), seconds: 1 }];
  const base = [{ lineId: 's1', look: '3d', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null }];
  const rows = () => withThreeDStates(w.db, base, { contentId: w.item.id, versionId: w.version.id, lines, minutesFor: () => null, scratchDir: w.scratch, settings: w.settings, root: w.root })[0];
  const save = () => promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: entry.job.id });
  return { rows, save };
}

test('a ready Repair master says what its sound is: ready, a generated replacement, or none made', real, async (t) => {
  for (const sound of ['ready', 'fallback', 'silent']) {
    const w = await world(t, { sound });
    const row = w.rows();
    assert.equal(row.master.state, 'ready');
    assert.equal(row.master.sound, sound);
    assert.equal(row.action, 'repair');
  }
});

test('after the save the row says whether the sound is saved', real, async (t) => {
  const withSound = await world(t, { sound: 'ready' });
  await withSound.save();
  assert.deepEqual([withSound.rows().master.state, withSound.rows().master.sound], ['saved', 'saved']);
  const silent = await world(t, { sound: 'silent' });
  await silent.save();
  assert.deepEqual([silent.rows().master.state, silent.rows().master.sound], ['saved', 'none']);
});

test('a title shot has no sound key before or after the save', real, async (t) => {
  const w = await world(t, { sound: null, action: null });
  assert.equal(Object.hasOwn(w.rows().master, 'sound'), false);
  await w.save();
  assert.equal(Object.hasOwn(w.rows().master, 'sound'), false);
});
