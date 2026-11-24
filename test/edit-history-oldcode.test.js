// Rollback safety, proven against the REAL code from before this phase (git 7d5a73e), not against a copy of its checks:
// the old edit-drafts.js is read from git, its imports are pointed at this checkout, and it runs on the same database.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { paths } from '../src/config.js';
import { sameProject } from '../src/content/edit-project.js';
import { commandsEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { MAX_HISTORY } from '../src/content/edit-history.js';
import { batchOf, fixture, nthCommand, rawRow } from './edit-history-helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OLD_COMMIT = '7d5a73e';
const OLD_FILE = 'src/content/edit-drafts.js';

/** The old file's text from git, or the reason it is not available (no git, or a clone without that commit). */
function oldSource() {
  try {
    return { source: execFileSync('git', ['show', `${OLD_COMMIT}:${OLD_FILE}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024 }) };
  } catch (error) {
    return { skip: `git or commit ${OLD_COMMIT} is not available here (${String(error.message).split('\n')[0]}); the rollback proof was not run` };
  }
}

/** The old module, loaded from a temp file under the test data folder, its relative imports pointed at this checkout. */
async function importOld(source) {
  const here = path.join(ROOT, path.dirname(OLD_FILE));
  const pointed = source.replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_, from, rel) => `${from}'${pathToFileURL(path.resolve(here, rel)).href}'`);
  const file = path.join(paths.data, `old-edit-drafts-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(file, pointed);
  try { return await import(pathToFileURL(file).href); } finally { fs.rmSync(file, { force: true }); }
}

const { source, skip } = oldSource();
const old = source ? await importOld(source) : null;
const opts = skip ? { skip } : {};

const log = (db, item) => JSON.parse(rawRow(db, item.id).commands_json);
const asBatch = (db, item, d, commands, by = 'ai') => commandsEditorDraft(db, item.id, { commands, by, why: 'rollback probe', expectedRev: d.rev });

test('the old module really is the old code: it knows nothing of by, why or commandKinds', opts, () => {
  const { db, item } = fixture();
  const d = old.getEditorDraft(db, item.id);
  assert.deepEqual(Object.keys(d.history), []);
  const next = old.commandEditorDraft(db, item.id, d.rev, nthCommand(0));
  assert.deepEqual(Object.keys(next.history[0]), ['type', 'at', 'applied']);
});

test('ROLLBACK: the old getEditorDraft reads a draft written by the new commandsEditorDraft, as one step', opts, () => {
  const { db, item } = fixture();
  const d0 = getEditorDraft(db, item.id);
  const commands = batchOf(5);
  const d1 = asBatch(db, item, d0, commands);
  const seen = old.getEditorDraft(db, item.id);
  assert.equal(seen.rev, d1.rev);
  assert.equal(seen.history.length, 1, 'the old code sees one change, not five');
  assert.deepEqual([seen.history[0].type, seen.history[0].applied], [commands[0].type, true]);
  assert.ok(sameProject(seen.project, d1.project));
  assert.equal(seen.canUndo, true);
  assert.equal(seen.canRedo, false);
});

test('ROLLBACK: the old undo of a batch gives exactly the project from before it, the old redo gives it back', opts, () => {
  const { db, item } = fixture();
  const d0 = getEditorDraft(db, item.id);
  const d1 = asBatch(db, item, d0, batchOf(6));
  const undone = old.undoEditorDraft(db, item.id, d1.rev);
  assert.ok(sameProject(undone.project, d0.project), 'the whole batch is undone in one step, no half-batch state');
  assert.equal(undone.canUndo, false);
  assert.equal(undone.canRedo, true);
  assert.ok(sameProject(getEditorDraft(db, item.id).project, d0.project), 'the new code reads what the old code wrote');
  const redone = old.redoEditorDraft(db, item.id, undone.rev);
  assert.ok(sameProject(redone.project, d1.project));
  assert.equal(redone.canRedo, false);
  const again = undoEditorDraft(db, item.id, getEditorDraft(db, item.id).rev);
  assert.ok(sameProject(again.project, d0.project), 'and the new undo still works after the old code touched the draft');
});

test('ROLLBACK: the old commandEditorDraft appends on top of a batch and the new code reads it back, undoing step by step', opts, () => {
  const { db, item } = fixture();
  const d0 = getEditorDraft(db, item.id);
  const d1 = asBatch(db, item, d0, batchOf(4), 'rules');
  const d2 = old.commandEditorDraft(db, item.id, d1.rev, nthCommand(40));
  assert.equal(d2.history.length, 2);
  const read = getEditorDraft(db, item.id);
  assert.deepEqual(read.history.map((h) => [h.by, h.commandKinds.length]), [['rules', 4], ['owner', 1]]);
  const first = undoEditorDraft(db, item.id, read.rev);
  assert.ok(sameProject(first.project, d1.project), 'one undo takes back the old code\'s command only');
  const second = undoEditorDraft(db, item.id, first.rev);
  assert.ok(sameProject(second.project, d0.project), 'the next undo takes back the whole batch');
});

test('ROLLBACK: the old code after an old undo drops the undone batch from the log, like any redo branch', opts, () => {
  const { db, item } = fixture();
  const d1 = asBatch(db, item, getEditorDraft(db, item.id), batchOf(3));
  const undone = old.undoEditorDraft(db, item.id, d1.rev);
  old.commandEditorDraft(db, item.id, undone.rev, nthCommand(41));
  assert.equal(log(db, item).length, 1);
  assert.equal(getEditorDraft(db, item.id).history[0].by, 'owner');
});

test('the 60-entry limit is the same in both: after 61 steps, old and new both keep 60 and drop the oldest', opts, () => {
  const written = (write) => {
    const { db, item } = fixture();
    let d = getEditorDraft(db, item.id);
    for (let i = 0; i < 61; i += 1) d = write(db, item, d, i);
    return { entries: log(db, item), d };
  };
  const viaOld = written((db, item, d, i) => old.commandEditorDraft(db, item.id, d.rev, nthCommand(i)));
  const viaNew = written((db, item, d, i) => asBatch(db, item, d, [nthCommand(i)]));
  assert.equal(viaOld.entries.length, MAX_HISTORY);
  assert.equal(viaNew.entries.length, MAX_HISTORY);
  assert.deepEqual(viaNew.entries.map((e) => e.command), viaOld.entries.map((e) => e.command), 'the same oldest entry went');
  assert.equal(viaNew.d.history.length, MAX_HISTORY);
});

test('the 60-entry limit across the two: a full log written by new code takes one more from old code, and the reverse', opts, () => {
  const { db, item } = fixture();
  let d = getEditorDraft(db, item.id);
  for (let i = 0; i < 60; i += 1) d = asBatch(db, item, d, batchOf(2, 2 * i));
  assert.equal(log(db, item).length, 60);
  d = old.commandEditorDraft(db, item.id, d.rev, nthCommand(999));
  assert.equal(log(db, item).length, 60);
  assert.equal(getEditorDraft(db, item.id).history.at(-1).by, 'owner', 'the old code\'s command is the newest entry');
  d = asBatch(db, item, getEditorDraft(db, item.id), batchOf(3, 300));
  assert.equal(log(db, item).length, 60);
  assert.equal(d.history.length, 60);
  assert.equal(d.history.at(-1).commandKinds.length, 3);
});
