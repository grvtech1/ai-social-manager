// P10 E1 (A3): saving a finished gauge or comparison master to its line. It is saved as its own template with the key of its object; a changed value (or Word, or Repair) makes it stale.
import './helpers.js';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { masterReady, verifiedMasters } from '../src/looks/shot-apply.js';
import { promoteShot } from '../src/looks/shot-promote.js';
import { finishMaster, finishPreview, real } from './looks-master-helpers.js';
import { GAUGE, world } from './looks-3d-object-helpers.js';

const lineOf = (w, seconds) => [{ lineId: 's1', look: '3d', textHash: w.textHash, seconds }];
const frames = (e) => `frames-${Math.round(e.spec.duration * 30)}`;
const ready = (w, seconds) => masterReady(w.db, w.item.id, lineOf(w, seconds), w.settings).s1;

test('a gauge master is saved as gauge3d with its object key; a new value makes it stale and the old job cannot be saved', real, async (t) => {
  const w = world(t);
  const preview = await w.remake('gauge', GAUGE);
  finishPreview(w, preview, { seconds: preview.spec.duration });
  const master = await w.master();
  await finishMaster(w, master, { kind: frames(master) });
  const saved = await promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: master.job.id });
  const origin = JSON.parse(w.db.get('SELECT meta_json FROM assets WHERE id = ?', saved.assetId).meta_json).shot.origin;
  assert.deepEqual([origin.template, origin.objectKey], ['gauge3d', preview.payload.object.key]);
  assert.equal(w.row().master.state, 'saved');
  const seconds = preview.spec.duration;
  assert.equal(ready(w, seconds), true);
  const other = await w.remake('gauge', { ...GAUGE, label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 });
  finishPreview(w, other, { seconds });
  assert.equal(ready(w, seconds), false);
  assert.deepEqual({ ...await verifiedMasters(w.db, w.item.id, lineOf(w, seconds), w.settings) }, {});
  assert.deepEqual(w.row().saved, { verdict: 'stale', reason: 'wrong_action' });
  await assert.rejects(promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: master.job.id }), (err) => err.code === 'shot_not_ready');
  assert.notEqual(path.basename(other.payload.specFile), path.basename(preview.payload.specFile));
});

test('a saved gauge shot does not go in for Word or Repair', real, async (t) => {
  const w = world(t);
  const preview = await w.remake('gauge', GAUGE);
  finishPreview(w, preview, { seconds: preview.spec.duration });
  const master = await w.master();
  await finishMaster(w, master, { kind: frames(master) });
  await promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: master.job.id });
  const seconds = preview.spec.duration;
  for (const action of ['word', 'repair']) {
    finishPreview(w, await w.remake(action), { seconds });
    assert.equal(ready(w, seconds), false, action);
    assert.deepEqual(w.row().saved, { verdict: 'stale', reason: 'wrong_action' }, action);
  }
});
