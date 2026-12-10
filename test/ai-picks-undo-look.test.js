// P1B B2: Undo of a look pick puts back exactly what the AI replaced, and keeps what he changed since.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-undo-look.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { canonicalJson } from '../src/core/util.js';
import { applyPlan, listRows, putOwnerRow } from '../src/looks/line-looks.js';
import { planLooks } from '../src/looks/plan.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { recordPick, getPick } from '../src/ai-picks/store.js';
import { undoPick, checkUndo } from '../src/ai-picks/undo.js';
import { quiet } from './p1b-fixtures.js';

const C = 'cnt_1';
const scenes = [
  { id: 's1', narration: 'Look at this.' },
  { id: 's2', narration: 'The page says so.', broll: { kind: 'page', assetId: 'a1' } },
  { id: 's3', narration: 'One number: 40.', broll: { kind: 'motion', motion: { type: 'big' } } },
  { id: 's4', narration: 'Now watch the clip.', broll: { kind: 'ai', assetId: 'a2' } },
];

/** What the plan route will do (B3): plan, write the rows and the pick in one transaction. */
function plan(db, { replaceOwner = false, only = null } = {}) {
  return db.tx(() => {
    const entries = planLooks({ scenes, storyboard: null, rows: listRows(db, C) });
    const picked = only ? entries.filter((e) => only.includes(e.lineId)) : entries;
    const out = applyPlan(db, { contentId: C, versionId: 'v1', entries: picked, replaceOwner });
    return recordPick(db, { contentId: C, versionId: 'v1', kind: 'look', target: 'looks', before: out.before, after: out.after, reason: `Planned ${out.after.length} lines.` });
  });
}
const ctx = (db) => ({ db, settings: {}, log: quiet });
const owner = (db, lineId, look, rev) => putOwnerRow(db, { contentId: C, lineId, versionId: 'v1', look, textHash: lineHash(scenes.find((s) => s.id === lineId).narration), words: wordsOf(scenes.find((s) => s.id === lineId).narration), rev });
const state = (db) => canonicalJson(listRows(db, C));

test('plan, then Undo: the table is exactly what it was before (nothing there)', () => {
  const db = freshDb('undo-look');
  const before = state(db);
  const pick = plan(db);
  assert.equal(listRows(db, C).length, 4);
  const out = undoPick(ctx(db), pick.id);
  assert.equal(state(db), before);
  assert.equal(out.kind, 'look');
  assert.equal(out.restored, 4);
  assert.deepEqual(out.kept, []);
  assert.ok(getPick(db, pick.id).undoneAt);
});

test('plan, he changes line 3, Undo: line 3 stays, the other lines go, and the answer names the kept line', () => {
  const db = freshDb('undo-look');
  const pick = plan(db);
  const s3 = listRows(db, C).find((r) => r.line_id === 's3');
  owner(db, 's3', 'riso', s3.rev);
  const out = undoPick(ctx(db), pick.id);
  assert.deepEqual(listRows(db, C).map((r) => [r.line_id, r.look, r.source]), [['s3', 'riso', 'owner']]);
  assert.equal(out.restored, 3);
  assert.deepEqual(out.kept, ['s3']);
  assert.match(out.message, /Kept 1 line you changed/);
});

test('plan over an earlier owner row of his (made for other words), Undo: his row is back exactly as it was', () => {
  const db = freshDb('undo-look');
  // his pick was made for another sentence (the script was rewritten since), so the line counts as unplanned
  const mine = putOwnerRow(db, { contentId: C, lineId: 's1', versionId: 'v0', look: 'riso', textHash: lineHash('An older sentence entirely'), words: wordsOf('An older sentence entirely'), rev: 0 });
  const pick = plan(db);
  assert.equal(listRows(db, C).find((r) => r.line_id === 's1').source, 'ai');
  undoPick(ctx(db), pick.id);
  assert.deepEqual({ ...listRows(db, C)[0] }, { ...mine });
  assert.equal(listRows(db, C).length, 1);
});

test('Undo of an older pick keeps lines a newer plan wrote on top', () => {
  const db = freshDb('undo-look');
  const first = plan(db, { only: ['s1', 's2'] });
  const second = plan(db, { only: ['s3'] });
  const out = undoPick(ctx(db), first.id);
  assert.deepEqual(listRows(db, C).map((r) => r.line_id), ['s3']);
  assert.equal(out.restored, 2);
  assert.ok(!getPick(db, second.id).undoneAt);
});

test('Undo twice is a 409 and changes nothing', () => {
  const db = freshDb('undo-look');
  const pick = plan(db);
  undoPick(ctx(db), pick.id);
  owner(db, 's1', 'text', 0);
  const after = state(db);
  assert.throws(() => undoPick(ctx(db), pick.id), (e) => e.status === 409 && /Already undone/.test(e.message));
  assert.equal(state(db), after);
});

test('after a full Undo the lines are unplanned again, so planning runs again only when asked', () => {
  const db = freshDb('undo-look');
  const pick = plan(db);
  undoPick(ctx(db), pick.id);
  assert.equal(planLooks({ scenes, storyboard: null, rows: listRows(db, C) }).length, 4);
});

test('the dry check: undoable while any line is unchanged, not when he changed every one', () => {
  const db = freshDb('undo-look');
  const pick = plan(db, { only: ['s1', 's2'] });
  assert.deepEqual({ ...checkUndo(ctx(db), pick) }, { undoable: true, why: '', revokesApproval: false });
  for (const r of listRows(db, C)) owner(db, r.line_id, 'text', r.rev);
  const dry = checkUndo(ctx(db), getPick(db, pick.id));
  assert.equal(dry.undoable, false);
  assert.match(dry.why, /changed every line/);
  assert.equal(listRows(db, C).length, 2, 'a dry check writes nothing');
});

test('a pick with damaged rows has nothing to put back: a plain 409, the pick stays open', () => {
  const db = freshDb('undo-look');
  const pick = recordPick(db, { contentId: C, kind: 'look', target: 'looks', before: [], after: [{ nonsense: true }, null], reason: 'x' });
  assert.throws(() => undoPick(ctx(db), pick.id), (e) => e.status === 409 && /nothing to put back/i.test(e.message));
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('he changed every line since: Undo is a 409 "You changed every line since.", nothing is written, the pick stays open', () => {
  const db = freshDb('undo-look');
  const pick = plan(db, { only: ['s1', 's2'] });
  for (const r of listRows(db, C)) owner(db, r.line_id, 'text', r.rev);
  const before = state(db);
  assert.throws(() => undoPick(ctx(db), pick.id), (e) => e.status === 409 && e.message === 'You changed every line since.');
  assert.equal(state(db), before);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});
