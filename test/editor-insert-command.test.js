// P1C PR C2: `insert.set` / `insert.clear` put a text card (or another look) over a run of his words. The author of an
// insert is made by the server (one command = the owner, a batch = its `by`); the client can never claim it.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb } from './helpers.js';
import { applyEditorCommand, createEditProject, sameProject } from '../src/content/edit-project.js';
import { INSERT_LOOKS, clearInsert, setInsert } from '../src/content/edit-inserts.js';
import { commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';
import { baseProject, deepFreeze, takeWords } from './edit-diff-helpers.js';

const ctx = (extra = {}) => ({ takeWords: takeWords(60), takeLimit: 30, author: 'owner', ...extra });
const set = (fromWord, toWord, extra = {}) => ({ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look: 'text', ...extra });
const clear = (fromWord, takeId = 'tk_a') => ({ type: 'insert.clear', takeId, fromWord });
const run = (project, command, context = ctx()) => applyEditorCommand(project, command, context).project;
const insertsOf = (project) => project.package.editSettings?.inserts;

test('the looks are the four the plan names, and his own file (over-words-command.test.js)', () => {
  assert.deepEqual(INSERT_LOOKS, ['text', '3d', 'screen', 'paper', 'file']);
});

test('set stores the insert with its words, times and the server-made author', () => {
  const before = deepFreeze(baseProject());
  const next = run(before, set(0, 3, { text: 'Seeds need water' }));
  assert.deepEqual(insertsOf(next), [{ takeId: 'tk_a', fromWord: 0, toWord: 3, from: 0, to: 1.9, look: 'text', by: 'owner', text: 'Seeds need water' }]);
  assert.equal(insertsOf(before), undefined, 'the input project is unchanged');
});

test('set with the same fromWord replaces; clear removes it and leaves no empty list', () => {
  const start = deepFreeze(createEditProject(baseProject().package)); // the draft holds the checked package
  const one = run(start, set(0, 3));
  const replaced = run(one, set(0, 5, { look: '3d' }));
  assert.deepEqual(insertsOf(replaced).map((i) => [i.fromWord, i.toWord, i.look]), [[0, 5, '3d']]);
  const cleared = run(replaced, clear(0));
  assert.equal(insertsOf(cleared), undefined);
  assert.ok(sameProject(start, cleared));
});

test('clearing the only insert of a package with no other edit settings leaves no empty editSettings', () => {
  const bare = baseProject();
  delete bare.package.editSettings;
  const start = deepFreeze(createEditProject(bare.package));
  const cleared = run(run(start, set(0, 3)), clear(0));
  assert.equal('editSettings' in cleared.package, false);
  assert.ok(sameProject(start, cleared));
});

test('inserts are kept sorted by their start', () => {
  const a = run(baseProject(), set(10, 12));
  const b = run(a, set(0, 2));
  assert.deepEqual(insertsOf(b).map((i) => i.fromWord), [0, 10]);
});

test('clear of an insert that is not there is a 404', () => {
  assert.throws(() => run(baseProject(), clear(0)), (e) => e.status === 404 && /Insert/.test(e.message));
  const one = run(baseProject(), set(0, 3));
  assert.throws(() => run(one, clear(0, 'tk_b')), (e) => e.status === 404);
});

test('an insert that overlaps another insert of the same take is refused', () => {
  const one = run(baseProject(), set(0, 3));
  assert.throws(() => run(one, set(2, 6)), /overlaps another insert/);
  // the other take is free
  assert.ok(insertsOf(run(one, set(0, 3, { takeId: 'tk_b' }))).length === 2);
});

test('a range outside the take or outside kept lines is refused', () => {
  assert.throws(() => run(baseProject(), set(40, 99)), /That word is not in this take\./);
  assert.throws(() => run(baseProject(), set(5, 4)), /The range ends before it starts\./);
  assert.throws(() => run(baseProject(), set(50, 53)), /inside kept sentences/);
  const dropped = run(baseProject(), { type: 'line.decision', lineId: 's2:1', decision: 'drop' });
  assert.throws(() => run(dropped, set(16, 19)), /inside kept sentences/);
  const est = takeWords(60).map((w) => ({ ...w, est: true }));
  assert.throws(() => run(baseProject(), set(0, 3), ctx({ takeWords: est })), /measured words/);
});

test('an insert lasts 0.8 to 20 seconds', () => {
  assert.throws(() => run(baseProject(), set(0, 0)), /0\.8 to 20 seconds/);
  assert.throws(() => run(baseProject(), set(0, 47)), /0\.8 to 20 seconds/);
  assert.ok(insertsOf(run(baseProject(), set(0, 1))).length === 1, '0.9 s is fine');
});

test('an insert whose words are all cut is refused', () => {
  const cutWords = run(baseProject(), { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 1, lastWord: 3 }], cut: true });
  assert.throws(() => run(cutWords, set(1, 3)), /at least one word you kept/);
  assert.ok(insertsOf(run(cutWords, set(1, 4))).length === 1);
});

test('a look outside the list, long text and unknown keys are refused by the strict schema', () => {
  assert.throws(() => run(baseProject(), set(0, 3, { look: 'violet' })), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), set(0, 3, { text: 'x'.repeat(121) })), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), set(0, 3, { why: 'x'.repeat(161) })), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), set(0, 3, { by: 'ai' })), /The editor command is invalid/);
  assert.throws(() => run(baseProject(), set(0, 3, { author: 'ai' })), /The editor command is invalid/);
});

test('the AI may not choose the Paper look; the owner may', () => {
  assert.throws(() => run(baseProject(), set(0, 3, { look: 'paper' }), ctx({ author: 'ai' })), /AI cannot choose the Paper/);
  assert.equal(insertsOf(run(baseProject(), set(0, 3, { look: 'paper' })))[0].look, 'paper');
});

test('why is cleaned and kept only when the AI made the insert', () => {
  const ai = run(baseProject(), set(0, 3, { why: '  A <b>step</b>\ncard ' }), ctx({ author: 'ai' }));
  assert.deepEqual([insertsOf(ai)[0].by, insertsOf(ai)[0].why], ['ai', 'A step card']);
  const owner = run(baseProject(), set(0, 3, { why: 'mine' }));
  assert.equal('why' in insertsOf(owner)[0], false);
});

test('the 21st insert is refused', () => {
  const twenty = Array.from({ length: 20 }, (_, k) => set(2 * k, 2 * k + 1)).reduce((p, c) => run(p, c), baseProject());
  assert.equal(insertsOf(twenty).length, 20);
  assert.throws(() => run(twenty, set(40, 41)), /at most 20 inserts/);
  assert.equal(insertsOf(run(twenty, set(0, 1, { look: '3d' }))).length, 20, 'a replace is not a new insert');
});

test('setInsert and clearInsert are pure: they return new packages', () => {
  const pkg = deepFreeze(baseProject().package);
  const next = setInsert(pkg, set(0, 3), ctx());
  assert.notEqual(next, pkg);
  assert.equal(pkg.editSettings.inserts, undefined);
  const back = clearInsert(deepFreeze(next), clear(0));
  assert.equal(next.editSettings.inserts.length, 1);
  assert.equal(back.editSettings.inserts, undefined);
});

// --- through the draft and the HTTP route (the server makes `author`) ---

function dbFixture() {
  const db = freshDb('insert');
  const item = createContentItem(db, { title: 'Insert fixture', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, baseProject().package, { createdBy: 'test' });
  for (const id of ['tk_a', 'tk_b']) {
    db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', id, 'take_video', `${id}.mp4`, `${id}.mp4`, 'h', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify({ takeLook: { seconds: 24 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: takeWords(48) } }));
  }
  return { db, item };
}
function client({ db, item }) {
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => ({}) });
  return async (body) => {
    const route = router.match('POST', `/api/content/${item.id}/editor/command`);
    let status; let result;
    const res = { writeHead(code) { status = code; }, end(value) { result = JSON.parse(value); } };
    await route.handler(Readable.from([Buffer.from(JSON.stringify(body))]), res, route.params, new URL('http://127.0.0.1'));
    assert.equal(status, 200);
    return result.data;
  };
}

test('an owner insert through /editor/command is stored by the owner; a body that claims an author is refused', async () => {
  const f = dbFixture();
  const call = client(f);
  const d = getEditorDraft(f.db, f.item.id);
  await assert.rejects(call({ rev: d.rev, command: set(0, 3, { author: 'ai' }) }), /The editor command is invalid/);
  await assert.rejects(call({ rev: d.rev, command: set(0, 3, { by: 'ai' }) }), /The editor command is invalid/);
  await assert.rejects(call({ rev: d.rev, command: set(0, 3), author: 'ai' }), /unknown fields/);
  const saved = await call({ rev: d.rev, command: set(0, 3, { why: 'not kept for the owner' }) });
  assert.deepEqual(saved.project.package.editSettings.inserts.map((i) => [i.by, i.why]), [['owner', undefined]]);
  await assert.rejects(call({ rev: saved.rev, command: set(10, 12, { takeId: 'tk_missing' }) }), (e) => e.status === 404);
  f.db.close();
});

test('a batch by the AI stores by "ai"; the AI picking Paper fails the whole batch', () => {
  const f = dbFixture();
  const d = getEditorDraft(f.db, f.item.id);
  assert.throws(() => commandsEditorDraft(f.db, f.item.id, { commands: [set(0, 3), set(10, 12, { look: 'paper' })], by: 'ai', expectedRev: d.rev }), /Command 2 of 2 failed: The AI cannot choose the Paper/);
  const saved = commandsEditorDraft(f.db, f.item.id, { commands: [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 5, lastWord: 5 }], cut: true }, set(0, 3, { why: 'a step card' })], by: 'ai', why: 'AI first pass', expectedRev: d.rev });
  assert.deepEqual(saved.project.package.editSettings.inserts.map((i) => [i.by, i.why]), [['ai', 'a step card']]);
  assert.deepEqual(saved.project.package.takePlan.wordCuts, [{ takeId: 'tk_a', ranges: [{ firstWord: 5, lastWord: 5, from: 2.5, to: 2.9 }] }]);
  assert.deepEqual(saved.history.at(-1).commandKinds, ['words.cut', 'insert.set']);
  f.db.close();
});
