// GET /api/content/:id/editor/plan: the join's own plan of the draft as it stands, told to the Edit screen in numbers. Read only: no file, no job.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorPlan } from '../src/web/api-editor-plan.js';
import { addVersion } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { takesOf } from '../src/content/takes-job.js';
import { keptLevels } from '../src/edit/kept-levels.js';
import { levelsOf, planned, recordedVideo, saidAs, sentences } from './real-clock-helpers.js';
import { windowFixture } from './editor-window-fixture.js';

const TALK = ['aaj dukaan 0.5 ke kaam', 'roz subah 0.5 printer saaf', 'grahak ko 0.5 paisa wapas', 'invoice yahan 0.5 se nikalta', 'chai garam 0.5 rakhna zaroori', 'agle hafte 0.5 phir milenge'];
const video = () => recordedVideo([saidAs(sentences(TALK.slice(0, 3), 1.2)), saidAs(sentences(TALK.slice(3), 1.2))]);
const revOf = (v) => getEditorDraft(v.db, v.id).rev;
const run = (v, command) => commandEditorDraft(v.db, v.id, revOf(v), command);

/** The route on the made-up sound; `ask(id)` -> { status, body }. */
function route(v) {
  const byPath = Object.fromEntries(Object.entries(v.said).map(([id, said]) => [takesOf(v.db, v.id).find((t) => t.id === id).path, levelsOf(said)]));
  const router = createRouter();
  registerEditorPlan(router, { db: v.db, getSettings: () => v.settings, levelsOf: async (file) => byPath[file] });
  return async (id = v.id) => {
    const found = router.match('GET', `/api/content/${id}/editor/plan`);
    const reply = {};
    const res = { setHeader() {}, writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
    try { await found.handler({ headers: {} }, res, found.params, new URL('http://127.0.0.1/')); } catch (err) { fail(res, err); }
    return reply;
  };
}

test('the plan of the draft as it stands: every word, part and sentence as the join has them', async () => {
  const v = video();
  const [takeId] = Object.keys(v.said);
  run(v, { type: 'words.cut', takeId, ranges: [{ firstWord: 1, lastWord: 1 }], cut: true });
  const { status, body: { data } } = await route(v)();
  assert.equal(status, 200);
  assert.equal(data.rev, revOf(v));
  const { edit } = await planned(v, getEditorDraft(v.db, v.id).project.package);
  assert.equal(data.seconds, edit.seconds);
  assert.equal(data.pace, 1);
  assert.deepEqual(data.pieces.map((p) => [p.takeId, p.in, p.out, p.rate]), edit.segments.map((s) => [s.takeId, Math.round(s.in * 1000) / 1000, Math.round(s.out * 1000) / 1000, 1]));
  assert.equal(data.pieces[0].at, 0);
  assert.ok(data.pieces.slice(1).every((p, i) => Math.abs(p.at - (data.pieces[i].at + data.pieces[i].out - data.pieces[i].in)) < 0.002), 'each part starts where the one before ends');
  assert.deepEqual(data.lines, edit.lines.map(({ id, start, end }) => ({ id, start, end })));
  const words = data.takes.flatMap((t) => t.starts.flatMap((s, i) => (s === null ? [] : [[s, t.ends[i]]])));
  assert.deepEqual(words.sort((a, b) => a[0] - b[0]), edit.words.map((w) => [w.start, w.end]));
  assert.equal(data.takes.find((t) => t.id === takeId).starts[1], null, 'the cut word');
});

test('what the join refuses the plan says in the same words, with the revision it is about', async () => {
  const v = video();
  const pkg = v.version().package;
  const waiting = { ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration: `${s.narration} Yeh kisi ne kabhi bola nahi tha.` })) };
  addVersion(v.db, v.id, waiting, { createdBy: 'test' });
  const rev = revOf(v);
  const said = await planned(v, waiting).then(() => null, (err) => err.message);
  assert.match(said, /in no take/);
  const { status, body: { data } } = await route(v)();
  assert.equal(status, 200);
  assert.deepEqual(data, { rev, why: said });
});

test('nothing is changed by asking: a version another screen saved is left for the page to follow and to tell', async () => {
  const v = video();
  const rev = revOf(v);
  addVersion(v.db, v.id, { ...v.version().package, cardStyle: 'blue' }, { createdBy: 'test' });
  const before = v.db.all('SELECT * FROM edit_drafts');
  const jobs = v.db.all('SELECT id FROM jobs').length;
  const { body: { data } } = await route(v)();
  assert.equal(data.rev, rev, 'the plan of the draft that is on his page');
  assert.deepEqual(v.db.all('SELECT * FROM edit_drafts'), before);
  assert.equal(v.db.all('SELECT id FROM jobs').length, jobs);
});

test('only for a video cut from its takes line by line, and only once its draft is open', async () => {
  const v = video();
  assert.equal((await route(v)()).status, 409, 'no draft yet');
  const f = windowFixture({ lines: false });
  assert.equal((await route({ ...f, said: {}, id: f.item.id })()).status, 409);
  assert.equal((await route(v)('cnt_none')).status, 404);
});

test('the loudness of a take is measured once, again when its file or what is left out of it changes, and never kept after a failure', async () => {
  const v = video();
  const [file, other] = takesOf(v.db, v.id).map((t) => t.path);
  const asked = [];
  const measure = async (f, { exclude = [] }) => { asked.push([f, exclude.length]); return Float32Array.of(asked.length); };
  const [a, b] = await Promise.all([keptLevels(file, {}, measure), keptLevels(file, {}, measure)]);
  assert.equal(a, b);
  assert.equal(asked.length, 1, 'two at once are one');
  await keptLevels(other, {}, measure);
  await keptLevels(file, { exclude: [{ from: 1, to: 2 }] }, measure);
  await keptLevels(file, { exclude: [{ from: 1, to: 2 }] }, measure);
  assert.equal(asked.length, 3);
  fs.appendFileSync(file, 'more');
  await keptLevels(file, {}, measure);
  assert.equal(asked.length, 4, 'the file is another one');
  const failing = async () => { throw new Error('no sound'); };
  fs.appendFileSync(file, 'again');
  await assert.rejects(keptLevels(file, {}, failing), /no sound/);
  await keptLevels(file, {}, measure);
  assert.equal(asked.length, 5);
});
