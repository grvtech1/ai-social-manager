// What a 3D shot of a line shows when he chose nothing: the object the line names (when its model is on this PC), else the line's name in 3D letters, else
// nothing is made. A full-size shot shows what its preview showed. No engine runs; the model folder is a made-up one with an empty file.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { masterShot, remakeShot } from '../src/looks/remake-service.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { finishPreview, setLook, setStatus, world3d } from './looks-master-helpers.js';
import { enqueue } from '../src/jobs/queue.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { writeShotSpec } from '../src/reels/write-spec.js';

const TOOLS = { checks: OK_CHECKS, deps: SIGNAL_DEPS };
const TEMPLATES = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');
const firstLine = (narration) => (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration } : s)) });

/** REEL_MODELS = a folder that holds the alarm clock only, for one test (`there` false: the variable is not set). */
function models(t, there) {
  const before = process.env.REEL_MODELS;
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'kit-models-'));
  fs.mkdirSync(path.join(dir, 'alarm_clock_01'));
  fs.writeFileSync(path.join(dir, 'alarm_clock_01', 'alarm_clock_01_1k.gltf'), '{}');
  if (there) process.env.REEL_MODELS = dir;
  else delete process.env.REEL_MODELS;
  t.after(() => {
    if (before === undefined) delete process.env.REEL_MODELS;
    else process.env.REEL_MODELS = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

function world(t, narration, { folder = true } = {}) {
  models(t, folder);
  const w = world3d(t, { mutate: firstLine(narration) });
  setLook(w, 's1', '3d');
  const entry = (id) => {
    const payload = JSON.parse(w.db.get('SELECT payload_json FROM jobs WHERE id = ?', id).payload_json);
    return { job: { id }, payload, name: path.basename(payload.specFile), spec: JSON.parse(fs.readFileSync(payload.specFile, 'utf8')) };
  };
  const remake = async (action) => entry((await remakeShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, ...(action ? { action } : {}) }, TOOLS)).data.job.id);
  const master = async () => entry((await masterShot(w.ctx, w.item.id, 's1', { versionId: w.version.id }, TOOLS)).data.job.id);
  const finish = (e) => { finishPreview(w, { ...e, reelId: 'made-up' }); return e; };
  const line = { lineId: 's1', look: '3d', textHash: w.shot('s1').textHash, seconds: 2 };
  const row = () => withThreeDStates(w.db, [{ lineId: 's1', look: '3d', state: 'none' }], { contentId: w.item.id, versionId: w.version.id, lines: [line], minutesFor: () => null, settings: w.settings, root: w.root })[0];
  const jobs = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels'").n;
  return { ...w, textHash: line.textHash, remake, master, finish, row, jobs };
}

test('with nothing chosen, a line that names an object is made as that object, and the row says so', async (t) => {
  const w = world(t, 'Aaj deadline hai.');
  const made = await w.remake();
  assert.equal(made.name, `${w.textHash}.object.spec.json`);
  assert.deepEqual(made.spec.beats[0].params, { object: 'alarm_clock_01', bg: 'paper' });
  assert.equal(fs.readFileSync(path.join(made.payload.projectDir, 'scenes', 'object.js'), 'utf8'), fs.readFileSync(path.join(TEMPLATES, 'model3d.js'), 'utf8'));
  assert.equal(w.row().action, 'object');
});

test('without the model folder the object is not offered: the name is shown, and a line without one makes nothing', async (t) => {
  const named = world(t, 'Aaj UPI ki deadline hai.', { folder: false });
  const made = await named.remake();
  assert.equal(made.spec.beats[0].params.hero, 'UPI');
  const bare = world(t, 'Aaj deadline hai.', { folder: false });
  await assert.rejects(bare.remake(), (e) => e.message === 'This line has no word for a 3D title.');
  await assert.rejects(bare.remake('object'), (e) => e.message === 'This line has no 3D object to show.');
  assert.equal(bare.jobs(), 0);
});

test('his Word choice stays a word, whatever object the line names', async (t) => {
  const w = world(t, 'Aaj UPI ki deadline hai.');
  const word = w.finish(await w.remake('word'));
  assert.equal(word.spec.beats[0].params.hero, 'UPI');
  const again = await w.remake();
  assert.equal(again.name, `${w.textHash}.spec.json`);
});

test('a full-size shot keeps the word its preview showed, also one the rule would not choose today', async (t) => {
  const w = world(t, 'lagbhag har kaam UPI se', { folder: false });
  const preview = w.finish(await w.remake('word'));
  const old = { ...preview.spec, beats: [{ ...preview.spec.beats[0], params: { ...preview.spec.beats[0].params, hero: 'LAGBHAG' } }] };
  fs.writeFileSync(preview.payload.specFile, JSON.stringify(old)); // as a preview made before this rule left it
  const master = await w.master();
  assert.equal(master.spec.beats[0].params.hero, 'LAGBHAG');
});

test('a full-size object shot shows the object of its preview', async (t) => {
  const w = world(t, 'Aaj deadline hai.');
  const preview = w.finish(await w.remake());
  const master = await w.master();
  assert.deepEqual([master.name, master.spec], [preview.name, preview.spec]);
  assert.equal(master.payload.mode, 'master');
});

test('a Word shot made before keeps its word when the line has no name now; with a name, Make it again shows the name', async (t) => {
  const bare = world(t, 'lagbhag har kaam UPI se', { folder: false });
  const preview = bare.finish(await bare.remake('word'));
  const older = (word) => fs.writeFileSync(preview.payload.specFile, JSON.stringify({ ...preview.spec, beats: [{ ...preview.spec.beats[0], params: { ...preview.spec.beats[0].params, hero: word } }] }));
  older('LAGBHAG');
  assert.equal(bare.finish(await bare.remake()).spec.beats[0].params.hero, 'UPI', 'the line has a name: it is shown');
  const none = world(t, 'lagbhag har kaam hota hai', { folder: false });
  const { spec, files } = specFromLine({ line: { lineId: 's1', narration: 'lagbhag har kaam hota hai' }, timing: { seconds: 2 }, word: 'LAGBHAG' });
  const written = writeShotSpec({ root: none.root, contentId: none.item.id, lineId: 's1', specName: `${none.textHash}.spec.json`, spec, files });
  const job = enqueue(none.db, { type: 'engine.reels', payload: { ...written, mode: 'preview', contentId: none.item.id }, maxAttempts: 6, priority: 1 });
  setStatus(none, job.id, 'succeeded');
  for (const action of [undefined, 'word']) assert.equal(none.finish(await none.remake(action)).spec.beats[0].params.hero, 'LAGBHAG', String(action));
});
