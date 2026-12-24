// P10 E1 (A3): a 3D line can show a checked gauge or comparison instead of the Word or Repair. The object is proven against this video's own captured page BEFORE any job exists;
// the spec and the crop are named for the object, so a changed value is a new shot; a master takes the spec its preview wrote. No engine runs: the job rows are finished by hand.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishPreview, setLook } from './looks-master-helpers.js';
import { COMPARE, GAUGE, PNG, sha, world } from './looks-3d-object-helpers.js';

const refusedWith = (code) => (e) => e.code === code && e.status === 409;

test('until the engine copy has the kit templates the choice is refused before anything is proven, queued or written', async (t) => {
  const w = world(t, { ready: false });
  const templates = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');
  if (fs.existsSync(path.join(templates, 'gauge3d.js'))) return t.skip('the engine copy already has the kit templates');
  await assert.rejects(w.remake('gauge', GAUGE), refusedWith('object_shots_not_ready'));
  assert.equal(w.jobCount(), 0);
  assert.equal(fs.existsSync(w.shotsFolder()), false);
});

test('a gauge: the spec is named for the object, the job carries it, the row says gauge', async (t) => {
  const w = world(t);
  const e = await w.remake('gauge', GAUGE);
  assert.match(e.name, new RegExp(`^${w.textHash}\\.gauge-[0-9a-f]{8}\\.spec\\.json$`));
  assert.deepEqual(e.payload.object, { type: 'gauge', key: /gauge-([0-9a-f]{8})/.exec(e.name)[1] });
  assert.equal(e.spec.scenes.shot, 'scenes/gauge.js');
  assert.equal(e.spec.beats[0].params.value, -18);
  assert.equal(e.spec.beats[0].params.source, 'Anthropic', 'the package source, not text typed by the browser');
  assert.equal(e.spec.beats[0].params.unit, '°C');
  assert.deepEqual(e.spec.beats[0].events, [e.spec.beats[0].params.stopT]);
  assert.equal(fs.existsSync(path.join(e.payload.projectDir, 'crops')), false);
  assert.deepEqual([w.row().state, w.row().action], ['queued', 'gauge']);
});

test('a comparison: its crop is written under the name of the object, and the spec names it', async (t) => {
  const w = world(t);
  const e = await w.remake('compare', COMPARE);
  const key = e.payload.object.key;
  assert.deepEqual(e.spec.assets, { page: `crops/${key}.png` });
  assert.deepEqual(fs.readFileSync(path.join(e.payload.projectDir, 'crops', `${key}.png`)), PNG);
  assert.deepEqual(e.spec.beats[0].params.a, { label: 'Fridge', value: 4, text: '4 °C' });
  assert.equal(w.row().action, 'compare');
});

test('a value the page does not say, no object, or an object of the other kind: Source needed, no job, no file', async (t) => {
  const w = world(t);
  const bad = [{ ...GAUGE, value: 18 }, { ...GAUGE, text: '18 °C' }, { ...GAUGE, sourceId: 's9' }, { ...GAUGE, assetId: 'ast_other' }, undefined, COMPARE];
  for (const object of bad) {
    await assert.rejects(w.remake('gauge', object), (e) => e.code === 'source_needed' && e.status === 409 && e.message === 'Source needed', JSON.stringify(object)?.slice(0, 60));
  }
  assert.equal(w.jobCount(), 0);
  assert.equal(fs.existsSync(w.shotsFolder()), false);
});

test('an object action on a line that is not 3D is refused', async (t) => {
  const w = world(t);
  setLook(w, 's1', 'screen');
  await assert.rejects(w.remake('gauge', GAUGE), (e) => e.status === 409);
  assert.equal(w.jobCount(), 0);
});

test('another value for the same words is another shot: the old preview is not shown as ready for it', async (t) => {
  const w = world(t);
  const first = await w.remake('gauge', GAUGE);
  finishPreview(w, first, { seconds: 3 });
  assert.equal(w.row().state === 'ready' || w.row().state === 'gone', true);
  const second = await w.remake('gauge', { ...GAUGE, label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 });
  assert.notEqual(second.name, first.name);
  assert.equal(w.row().state, 'queued');
  assert.equal(w.row().previewUrl ?? null, null);
  assert.ok(fs.existsSync(first.payload.specFile), 'the older spec stays as it was');
});

test('the full-size master takes the spec of its preview, byte for byte, and carries the object', async (t) => {
  const w = world(t);
  const preview = await w.remake('compare', COMPARE);
  finishPreview(w, preview, { seconds: 3 });
  const master = await w.master();
  assert.equal(master.payload.mode, 'master');
  assert.equal(master.payload.specFile, preview.payload.specFile);
  assert.equal(master.payload.specSha256, sha(preview.payload.specFile));
  assert.deepEqual(master.payload.object, preview.payload.object);
});

test('a master whose preview spec is gone is refused, and nothing is queued', async (t) => {
  const w = world(t);
  const preview = await w.remake('gauge', GAUGE);
  finishPreview(w, preview, { seconds: 3 });
  fs.rmSync(preview.payload.specFile);
  const before = w.jobCount();
  await assert.rejects(w.master(), refusedWith('shot_gone'));
  assert.equal(w.jobCount(), before);
});

test('the remake route takes action and object, and a body that is not one is refused as a bad request', async (t) => {
  const { callRoute, routesOf } = await import('./looks-master-helpers.js');
  const w = world(t);
  const router = routesOf(w);
  const post = (body) => callRoute(router, 'POST', `/api/content/${w.item.id}/shots/s1/remake`, { versionId: w.version.id, ...body });
  const templates = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');
  if (!fs.existsSync(path.join(templates, 'gauge3d.js'))) assert.equal((await post({ action: 'gauge', object: GAUGE })).body.error.code, 'object_shots_not_ready', 'accepted as a body, then refused for the engine copy');
  for (const body of [{ action: 'dial' }, { action: 'gauge', object: 'x' }, { action: 'gauge', object: { text: 'x'.repeat(5000) } }, { object: [] }, { action: 'gauge', extra: 1 }]) {
    assert.ok([413, 422].includes((await post(body)).status), JSON.stringify(body).slice(0, 50));
  }
  assert.equal(w.jobCount(), 0);
});

test('the job payload may name its object (kind and key), and nothing else about it', async (t) => {
  const { prepare } = await import('../src/jobs/engine-reels.js');
  const w = world(t);
  const { payload } = await w.remake('gauge', GAUGE);
  const check = (object) => prepare({ payload: { ...payload, object }, settings: { engineReels: { enabled: true } }, reelsRoot: w.root, _tools: { reelEngineScratchDir: w.scratch }, _env: {} });
  const notValid = (err) => err.code === 'validation_failed' && /settings are not valid/.test(err.message);
  for (const bad of [{ type: 'dial', key: payload.object.key }, { type: 'gauge', key: 'XYZ' }, { type: 'gauge', key: payload.object.key, value: -18 }, { type: 'gauge' }, 'gauge']) assert.throws(() => check(bad), notValid, JSON.stringify(bad));
  try { check(payload.object); } catch (err) { assert.equal(notValid(err), false, 'the payload is read; the engine copy may still refuse the scene'); }
});

test('a line that was moved to another look while its page was checked gets no object job', async (t) => {
  const w = world(t);
  w.hooks.crop = () => setLook(w, 's1', 'screen');
  await assert.rejects(w.remake('compare', COMPARE), (e) => e.status === 409);
  assert.equal(w.jobCount(), 0);
  assert.equal(fs.existsSync(w.shotsFolder()), false);
});

test('a master whose preview spec is not readable is refused as gone', async (t) => {
  const w = world(t);
  const preview = await w.remake('gauge', GAUGE);
  finishPreview(w, preview, { seconds: 3 });
  fs.writeFileSync(preview.payload.specFile, '{ not json');
  await assert.rejects(w.master(), refusedWith('shot_gone'));
});

test('a master is refused when the line is more than one frame longer or shorter than the preview it would reuse', async (t) => {
  const { startShot } = await import('../src/looks/shot-render.js');
  const w = world(t);
  const preview = await w.remake('gauge', GAUGE);
  finishPreview(w, preview, { seconds: preview.spec.duration });
  const master = (seconds) => startShot(w.ctx, w.shot('s1'), { seconds, master: true });
  const before = w.jobCount();
  for (const off of [2 / 30, -2 / 30, 1]) assert.throws(() => master(preview.spec.duration + off), (e) => e.code === 'shot_obsolete' && e.status === 409, String(off));
  assert.equal(w.jobCount(), before);
  assert.equal(master(preview.spec.duration + 1 / 30).state, 'queued', 'one frame is rounding');
});
