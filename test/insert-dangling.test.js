// B1 / S5: an insert never silently loses its words or its sentence. Cutting every word under an insert, or leaving out
// a sentence that has one, is refused in plain words (the same words in the editor, in chat and in an AI batch, which then
// applies nothing); a carry onto a new plan drops an insert whose sentence is no longer kept, with the existing note.
// No new saved field and no new editNotes code. OR2: a project that already holds a dangling insert still opens, takes
// other edits and saves it untouched (no rewrite, no refusal on open).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { carryWordEdits } from '../src/content/word-edits-carry.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { canonicalJson, nowIso } from '../src/core/util.js';
import { baseProject, takeWords } from './edit-diff-helpers.js';

// The fixture package: take tk_a, two words a second (w0 0.0-0.4, w1 0.5-0.9 ...), lines hook:1 0-4 s, hook:2 4-8, s2:1 8-12 ...
const ctx = { takeWords: takeWords(48), takeLimit: 24, author: 'owner' };
const run = (project, command) => applyEditorCommand(project, command, ctx).project;
const card = (fromWord, toWord, extra = {}) => ({ type: 'insert.set', takeId: 'tk_a', fromWord, toWord, look: 'text', text: 'A card', ...extra });
const cut = (firstWord, lastWord, cutIt = true) => ({ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord, lastWord }], cut: cutIt });
const decide = (lineId, decision) => ({ type: 'line.decision', lineId, decision });
const withCard = (fromWord = 2, toWord = 4) => run(baseProject(), card(fromWord, toWord));

const UNDER = (n) => `These words are under Insert ${n}. Take the insert off first, or keep at least one word.`;
const ON_LINE = (n) => `This sentence has Insert ${n} on it. Take the insert off first, then leave the sentence out.`;

// ---- cutting every word under an insert ----

test('cutting every word under an insert is refused, naming the insert; the project is not changed', () => {
  const project = withCard();
  const before = canonicalJson(project);
  assert.throws(() => run(project, cut(2, 4)), { message: UNDER(1) });
  assert.throws(() => run(project, cut(1, 5)), { message: UNDER(1) }, 'more words than the insert covers');
  assert.equal(canonicalJson(project), before);
});

test('guard (green before and after) cutting some of the words under an insert, or words beside it, is allowed', () => {
  const project = withCard();
  assert.ok(run(project, cut(2, 3)).package.takePlan.wordCuts, 'two of its three words');
  assert.ok(run(project, cut(5, 6)).package.takePlan.wordCuts, 'words after it');
  assert.ok(run(project, cut(0, 1)).package.takePlan.wordCuts, 'words before it');
});

test('the last kept word of an insert cannot be cut in a second step either', () => {
  const half = run(withCard(), cut(2, 3));
  assert.throws(() => run(half, cut(4, 4)), { message: UNDER(1) });
  assert.ok(run(half, cut(3, 3)), 'a word that is already cut does not change what is left');
});

test('the number is the one the Edit screen shows: the place among the inserts of that take, by time', () => {
  const two = run(withCard(10, 12), card(2, 4));
  assert.deepEqual(two.package.editSettings.inserts.map((i) => i.fromWord), [2, 10], 'saved by time');
  assert.throws(() => run(two, cut(10, 12)), { message: UNDER(2) });
  assert.throws(() => run(two, cut(2, 4)), { message: UNDER(1) });
});

test('guard (green before and after) keeping words again is never refused', () => {
  const half = run(withCard(), cut(2, 3));
  assert.ok(run(half, cut(2, 3, false)));
});

// ---- leaving out a sentence that has an insert ----

test('leaving out a sentence that has an insert is refused, naming the insert; "drop" and "leave" alike', () => {
  const project = withCard(); // words 2-4 are 1.0-2.4 s: in hook:1 (0-4 s)
  for (const decision of ['drop', 'leave']) assert.throws(() => run(project, decide('hook:1', decision)), { message: ON_LINE(1) }, decision);
});

test('guard (green before and after) a sentence without an insert can be left out; putting a sentence back is never refused; clearing the insert first allows it', () => {
  const project = withCard();
  assert.ok(run(project, decide('hook:2', 'drop')).package.takePlan.lines.find((l) => l.id === 'hook:2').status === 'dropped');
  const dropped = run(baseProject(), decide('hook:1', 'drop'));
  assert.ok(run(dropped, decide('hook:1', null)), 'put back');
  const cleared = run(project, { type: 'insert.clear', takeId: 'tk_a', fromWord: 2 });
  assert.equal(run(cleared, decide('hook:1', 'drop')).package.takePlan.lines.find((l) => l.id === 'hook:1').status, 'dropped');
});

// ---- the same words through the draft and an AI batch, which applies nothing ----

function dbFixture() {
  const db = freshDb('insert-dangling');
  const item = createContentItem(db, { title: 'Dangling', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, baseProject().package, { createdBy: 'test' });
  db.run('INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES (?,?,?,?,?,?,?,?,?,?)', 'tk_a', 'take_video', 'tk_a.mp4', 'tk_a.mp4', 'h', 'user_upload', 'owned', item.id, nowIso(), JSON.stringify({ takeLook: { seconds: 24 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: takeWords(48) } }));
  return { db, item };
}

test('one command through the draft is refused in the same words and writes nothing', () => {
  const f = dbFixture();
  const first = commandEditorDraft(f.db, f.item.id, getEditorDraft(f.db, f.item.id).rev, card(2, 4));
  assert.throws(() => commandEditorDraft(f.db, f.item.id, first.rev, cut(2, 4)), { message: UNDER(1) });
  assert.throws(() => commandEditorDraft(f.db, f.item.id, first.rev, decide('hook:1', 'drop')), { message: ON_LINE(1) });
  assert.equal(getEditorDraft(f.db, f.item.id).rev, first.rev, 'nothing written');
  f.db.close();
});

test('an AI batch that hits a refusal reports it by name and applies nothing of its set', () => {
  const f = dbFixture();
  const d = getEditorDraft(f.db, f.item.id);
  assert.throws(() => commandsEditorDraft(f.db, f.item.id, { commands: [cut(20, 21), card(2, 4), cut(2, 4)], by: 'ai', why: 'first pass', expectedRev: d.rev }), { message: `Command 3 of 3 failed: ${UNDER(1)}` });
  assert.throws(() => commandsEditorDraft(f.db, f.item.id, { commands: [card(2, 4), decide('hook:1', 'drop')], by: 'ai', why: 'first pass', expectedRev: d.rev }), { message: `Command 2 of 2 failed: ${ON_LINE(1)}` });
  const after = getEditorDraft(f.db, f.item.id);
  assert.equal(after.rev, d.rev, 'no revision written');
  assert.equal(after.project.package.editSettings?.inserts, undefined, 'not even the cards before the refused command');
  assert.equal(after.project.package.takePlan.wordCuts, undefined, 'nor the cut before it');
  f.db.close();
});

// ---- the carry onto a new plan ----

const planWith = (status, takeId = 'tk_a') => ({ engine: 'lines', lines: [{ id: 'hook:1', sceneId: 'hook', takeId, start: 0, end: 4, status }, { id: 'hook:2', sceneId: 'hook', takeId, start: 4, end: 8, status: 'kept' }] });
const previous = () => ({ ...withCard().package });
const words = { tk_a: takeWords(48) };

test('carry: an insert whose sentence is no longer kept is dropped, with the existing note', () => {
  const { package: next, note } = carryWordEdits(previous(), { takePlan: planWith('dropped') }, words);
  assert.equal(next.editSettings, undefined);
  assert.equal(note, 'Your words changed, so 1 insert was removed. Check the edit.');
});

test('carry: an insert whose sentence now comes from another take is dropped; one in a kept sentence stays; a plan without lines drops nothing', () => {
  const moved = carryWordEdits(previous(), { takePlan: planWith('kept', 'tk_b') }, { ...words, tk_b: takeWords(48) });
  assert.equal(moved.package.editSettings, undefined);
  assert.equal(moved.note, 'Your words changed, so 1 insert was removed. Check the edit.');
  const kept = carryWordEdits(previous(), { takePlan: planWith('kept') }, words);
  assert.equal(kept.package.editSettings.inserts.length, 1);
  assert.equal(kept.note, null);
  const byPoints = carryWordEdits(previous(), { takePlan: { engine: 'points', points: [] } }, words);
  assert.equal(byPoints.package.editSettings.inserts.length, 1, 'a plan made point by point has no sentences to check');
});

test('carry: an insert over the words of two sentences stays while one of them is kept', () => {
  for (const status of ['kept', 'dropped']) {
    const { package: next, note } = carryWordEdits({ ...withCard(6, 9).package }, { takePlan: planWith(status) }, words);
    assert.deepEqual([next.editSettings?.inserts?.length, note], [1, null], status);
  }
});

// ---- OR2: a project that already holds a dangling insert ----

/** A saved version with two dangling inserts: one with every word cut (words 2-4), one on a sentence that is left out (s2:1, words 17-19). */
function danglingVersion() {
  const f = dbFixture();
  const base = baseProject().package;
  const inserts = [
    { takeId: 'tk_a', fromWord: 2, toWord: 4, from: 1, to: 2.4, look: 'text', by: 'owner', text: 'All cut' },
    { takeId: 'tk_a', fromWord: 17, toWord: 19, from: 8.5, to: 9.9, look: 'text', by: 'owner', text: 'Left out' },
  ];
  const lines = base.takePlan.lines.map((l) => (l.id === 's2:1' ? { ...l, status: 'dropped', decision: 'drop', why: 'left out by you' } : l));
  const takePlan = { ...base.takePlan, lines, wordCuts: [{ takeId: 'tk_a', ranges: [{ firstWord: 2, lastWord: 4, from: 1, to: 2.4 }] }] };
  addVersion(f.db, f.item.id, { ...base, takePlan, editSettings: { inserts } }, { createdBy: 'test' });
  f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
  return { ...f, saved: currentVersion(f.db, f.item.id).package };
}

test('guard (green before and after) OR2: a dangling insert reopens untouched (no refusal, no rewrite) and takes other edits, saving it as it was', () => {
  const f = danglingVersion();
  const opened = getEditorDraft(f.db, f.item.id);
  assert.equal(canonicalJson(opened.project.package), canonicalJson(f.saved), 'the package bytes as saved');
  assert.equal(opened.dirty, false);
  const next = commandEditorDraft(f.db, f.item.id, opened.rev, cut(30, 31));
  assert.deepEqual(next.project.package.editSettings, f.saved.editSettings, 'both inserts as saved');
  assert.deepEqual(next.project.package.takePlan.wordCuts[0].ranges.map((r) => [r.firstWord, r.lastWord]), [[2, 4], [30, 31]], 'its own cut stays, the new one is added');
  assert.equal(next.project.package.takePlan.lines.find((l) => l.id === 's2:1').status, 'dropped');
  const more = commandEditorDraft(f.db, f.item.id, next.rev, cut(5, 6));
  assert.deepEqual(more.project.package.editSettings, f.saved.editSettings, 'a cut next to the dangling insert is not refused either');
  f.db.close();
});
