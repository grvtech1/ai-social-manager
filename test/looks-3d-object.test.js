// P10 E1 (A3): a 3D line can show a checked gauge or comparison instead of the Word or Repair. The object is proven against this video's own captured page BEFORE any job exists;
// the spec and the crop are named for the object, so a changed value is a new shot; a master takes the spec its preview wrote. No engine runs: the job rows are finished by hand.
import './helpers.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { nowIso } from '../src/core/util.js';
import { masterShot, remakeShot } from '../src/looks/remake-service.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { finishPreview, setLook, world3d } from './looks-master-helpers.js';

const TOOLS = { checks: OK_CHECKS, deps: SIGNAL_DEPS };
const SENTENCE = 'The fridge is at 4 °C and the freezer -18 °C today';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const shortFirstLine = (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello there.' } : s)) });
const BASE = { purpose: 'Show how cold it is', unit: '°C', source: 'Anthropic, 2026', sourceId: 's1', assetId: 'ast_page', page: 1, stopT: 2 };
const GAUGE = { ...BASE, type: 'gauge', label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9, range: [-30, 30] };
const COMPARE = { ...BASE, type: 'compare', a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9 } };
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function world(t, { ready = true } = {}) {
  const w = world3d(t, { mutate: shortFirstLine });
  setLook(w, 's1', '3d');
  const { textHash } = w.shot('s1');
  const templates = path.join(w.base, 'templates');
  fs.mkdirSync(templates);
  for (const n of ['gauge3d.js', 'compare3d.js']) fs.writeFileSync(path.join(templates, n), `// ${n}\n`);
  const file = path.join(w.base, 'page.png');
  fs.writeFileSync(file, PNG);
  const words = SENTENCE.split(' ').map((x, i) => [x, i * 60, 100, 50, 20, 0]);
  w.db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES ('ast_page', 'page_still', ?, 'page.png', 'aaaa', 'web_capture', 'quoted', '["youtube"]', 0, 0, 0, ?, ?, ?)`,
    file, w.item.id, nowIso(), JSON.stringify({ url: w.pkg.sources[0].url, finalUrl: w.pkg.sources[0].url, css: { w: 900, h: 1400 }, scale: 2, words, pii: [] }));
  const ctx = { ...w.ctx, ...(ready ? { objectTemplates: templates } : {}), objectCropper: async () => PNG };
  const jobOf = (id) => w.db.get('SELECT * FROM jobs WHERE id = ?', id);
  const jobCount = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels'").n;
  const entry = (id) => {
    const payload = JSON.parse(jobOf(id).payload_json);
    const name = path.basename(payload.specFile);
    return { job: { id }, payload, name, spec: JSON.parse(fs.readFileSync(payload.specFile, 'utf8')), reelId: stableReelId(payload.projectDir, name) };
  };
  const remake = async (action, object) => entry((await remakeShot(ctx, w.item.id, 's1', { versionId: w.version.id, action, ...(object ? { object } : {}) }, TOOLS)).data.job.id);
  const master = async () => entry((await masterShot(ctx, w.item.id, 's1', { versionId: w.version.id }, TOOLS)).data.job.id);
  const line = { lineId: 's1', look: '3d', textHash, seconds: 1 };
  const row = () => withThreeDStates(w.db, [{ lineId: 's1', look: '3d', state: 'none' }], { contentId: w.item.id, versionId: w.version.id, lines: [line], minutesFor: () => null, settings: w.settings })[0];
  return { ...w, ctx, textHash, jobOf, jobCount, remake, master, row, shotsFolder: () => path.join(w.root, '_shots') };
}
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
  const second = await w.remake('gauge', { ...GAUGE, value: 4, text: '4 °C', wordOffset: 4 });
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
