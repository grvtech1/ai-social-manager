// P1B B2: the Undo dispatcher: one map { look, hook, cover }, one transaction (mark undone + restore), plain errors.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-undo.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { recordPick, getPick } from '../src/ai-picks/store.js';
import { undoPick, checkUndo, UNDO_KINDS } from '../src/ai-picks/undo.js';
import { listViews } from '../src/ai-picks/view.js';
import { HOOKS, quiet, seedItem } from './p1b-fixtures.js';
import { settingsFor } from './helpers.js';

test('the map has exactly look, hook and cover', () => {
  assert.deepEqual([...UNDO_KINDS].sort(), ['cover', 'hook', 'look']);
});

test('an unknown pick is a 404', () => {
  const db = freshDb('undo');
  assert.throws(() => undoPick({ db, settings: {}, log: quiet }, 'pck_nope0000000'), (e) => e.status === 404);
});

test('a kind with no handler (a row from a later version of the app) is a 422 and is not marked undone', () => {
  const db = freshDb('undo');
  const pick = recordPick(db, { contentId: 'c1', kind: 'look', target: 'looks', before: [], after: [], reason: 'x' });
  db.run("UPDATE ai_picks SET kind = 'caption' WHERE id = ?", pick.id);
  assert.throws(() => undoPick({ db, settings: {}, log: quiet }, pick.id), (e) => e.status === 422);
  assert.equal(getPick(db, pick.id).undoneAt, null);
  assert.equal(checkUndo({ db, settings: {}, log: quiet }, getPick(db, pick.id)).undoable, false);
});

test('when the restore refuses (409), the pick is NOT marked undone: both happen in one transaction', () => {
  const db = freshDb('undo');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings, { chosen: 2 });
  // the AI says it moved the hook from 0 to 1, but the video says hook 2: he picked another since
  const pick = recordPick(db, { contentId: item.id, kind: 'hook', target: 'hook', before: { index: 0, text: 'a' }, after: { index: 1, text: 'b' }, reason: 'x' });
  assert.throws(() => undoPick({ db, settings, log: quiet }, pick.id), (e) => e.status === 409 && /picked another hook/.test(e.message));
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('a dry check that throws (any kind) is "not undoable" with a plain reason: listViews never throws for one pick', () => {
  const db = freshDb('undo');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings, { chosen: 1 });
  recordPick(db, { contentId: item.id, kind: 'hook', target: 'hook', before: { index: 0, text: HOOKS[0].text }, after: { index: 1, text: HOOKS[1].text }, reason: 'hook' });
  recordPick(db, { contentId: item.id, kind: 'look', target: 'looks', before: [], after: [{ line_id: 's1', rev: 1 }], reason: 'look' });
  const broken = { ...db, get: (sql, ...p) => { if (/FROM content_items|FROM line_looks/.test(sql)) throw new Error('boom: C:\\secret\\path'); return db.get(sql, ...p); }, all: (sql, ...p) => { if (/FROM line_looks/.test(sql)) throw new Error('boom'); return db.all(sql, ...p); } };
  const views = listViews({ db: broken, settings, log: quiet }, item.id);
  assert.equal(views.length, 2);
  assert.ok(views.every((v) => !v.undoable && /cannot be checked now/.test(v.why)));
  assert.doesNotMatch(JSON.stringify(views), /boom|secret/);
});

test('listViews: public views of a video\'s picks, newest first, each with the dry check', () => {
  const db = freshDb('undo');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings, { chosen: 1 });
  recordPick(db, { contentId: item.id, kind: 'hook', target: 'hook', before: { index: 0, text: HOOKS[0].text }, after: { index: 1, text: HOOKS[1].text }, reason: 'first' });
  recordPick(db, { contentId: item.id, kind: 'hook', target: 'hook', before: { index: 2, text: HOOKS[2].text }, after: { index: 0, text: HOOKS[0].text }, reason: 'second' });
  const views = listViews({ db, settings, log: quiet }, item.id);
  assert.deepEqual(views.map((v) => [v.reason, v.undoable]), [['second', false], ['first', true]]);
  assert.match(views[0].why, /picked another hook/);
});
