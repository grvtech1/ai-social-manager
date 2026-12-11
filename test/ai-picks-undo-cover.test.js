// P1B B2: a cover the AI chose (any actor other than him: the Paper drawing importer, a tool) is recorded with the exact cover
// before; Undo puts that cover back, or the automatic one when there was none.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-undo-cover.test.js
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { chooseCover, clearCover } from '../src/media/cover-choice.js';
import { getPick, listPicks } from '../src/ai-picks/store.js';
import { undoPick, checkUndo } from '../src/ai-picks/undo.js';
import { listViews, pickView } from '../src/ai-picks/view.js';
import { parseJson, sha256 } from '../src/core/util.js';
import { RUN, RUN2, quiet, seedRender } from './p1b-fixtures.js';

const choice = (db, renderId) => parseJson(db.get('SELECT cover_choice_json FROM renders WHERE id = ?', renderId).cover_choice_json, null);
const ctxOf = (db, settings) => ({ db, settings, log: quiet });
const same = (c) => (c ? [c.run, c.id, c.look] : null);

test('the AI chooses a cover over none: one cover pick (before null, after = the cover); Undo goes back to no chosen cover', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id, { kind: 'cover' });
  assert.equal(pick.target, renderId);
  assert.equal(pick.actor, 'claude-code');
  assert.equal(pick.before, null);
  assert.deepEqual(pick.after, { run: RUN, id: '1A', look: 'pro' });
  assert.match(pick.reason, /cover/i);
  const out = undoPick(ctxOf(db, settings), pick.id);
  assert.equal(choice(db, renderId), null);
  assert.deepEqual([out.kind, out.chosen], ['cover', null]);
  assert.ok(getPick(db, pick.id).undoneAt);
  assert.equal(listPicks(db, item.id, { kind: 'cover' }).length, 1, 'Undo is done by him: it writes no new pick');
});

test('the AI chooses over his cover: Undo puts his cover back', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db, { runs: [RUN, RUN2] });
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'owner');
  assert.equal(listPicks(db, item.id).length, 0, 'his own choice writes no pick');
  chooseCover(db, renderId, { run: RUN2, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  assert.deepEqual(pick.before, { run: RUN, id: '1B', look: 'blast' });
  const out = undoPick(ctxOf(db, settings), pick.id);
  assert.deepEqual(same(choice(db, renderId)), [RUN, '1B', 'blast']);
  assert.deepEqual(out.chosen, { run: RUN, id: '1B', look: 'blast' });
  assert.equal(db.get("SELECT action FROM audit_log WHERE target = ? ORDER BY id DESC LIMIT 1", renderId).action, 'cover.choose');
  assert.equal(db.get("SELECT actor FROM audit_log WHERE target = ? ORDER BY id DESC LIMIT 1", renderId).actor, 'owner');
});

test('his own actors write no row: owner, phone (and clearing his cover by hand)', async () => {
  const db = freshDb('undo-cover');
  const { renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'owner');
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'phone');
  chooseCover(db, renderId, { run: RUN, id: '1A' });
  clearCover(db, renderId, 'owner');
  clearCover(db, renderId);
  assert.equal(listPicks(db, item.id).length, 0);
});

test('the AI clears a chosen cover: recorded (before = the cover, after = null); Undo brings the cover back', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'owner');
  clearCover(db, renderId, 'claude-code');
  const [pick] = listPicks(db, item.id);
  assert.deepEqual([pick.before, pick.after], [{ run: RUN, id: '1A', look: 'pro' }, null]);
  assert.equal(choice(db, renderId), null);
  undoPick(ctxOf(db, settings), pick.id);
  assert.deepEqual(same(choice(db, renderId)), [RUN, '1A', 'pro']);
});

test('the AI clears when no cover was chosen: nothing changed, so no row', async () => {
  const db = freshDb('undo-cover');
  const { renderId, item } = await seedRender(db);
  clearCover(db, renderId, 'claude-code');
  assert.equal(listPicks(db, item.id).length, 0);
});

test('he chose another cover since: 409, his cover stays, the pick stays open', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'owner');
  const [pick] = listPicks(db, item.id);
  const dry = checkUndo(ctxOf(db, settings), pick);
  assert.deepEqual([dry.undoable, dry.why], [false, 'You picked another cover since.']);
  assert.throws(() => undoPick(ctxOf(db, settings), pick.id), (e) => e.status === 409 && /picked another cover since/.test(e.message));
  assert.deepEqual(same(choice(db, renderId)), [RUN, '1B', 'blast']);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('the earlier cover was pruned: 409 "That cover is gone", nothing changes, the pick stays open', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, renderDir, item } = await seedRender(db, { runs: [RUN, RUN2] });
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'owner');
  chooseCover(db, renderId, { run: RUN2, id: '1B' }, 'claude-code');
  fs.rmSync(path.join(renderDir, 'covers', RUN), { recursive: true, force: true });
  const [pick] = listPicks(db, item.id);
  assert.match(checkUndo(ctxOf(db, settings), pick).why, /That cover is gone/);
  assert.throws(() => undoPick(ctxOf(db, settings), pick.id), (e) => e.status === 409 && /That cover is gone/.test(e.message));
  assert.deepEqual(same(choice(db, renderId)), [RUN2, '1B', 'blast']);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('the video is being uploaded: 409 and nothing changes', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  db.run("UPDATE content_items SET state = 'uploading' WHERE id = ?", item.id);
  const [pick] = listPicks(db, item.id);
  assert.equal(checkUndo(ctxOf(db, settings), pick).undoable, false);
  assert.throws(() => undoPick(ctxOf(db, settings), pick.id), (e) => e.status === 409 && /published right now/.test(e.message));
  assert.deepEqual(same(choice(db, renderId)), [RUN, '1A', 'pro']);
  assert.equal(getPick(db, pick.id).undoneAt, null);
});

test('Undo twice is a 409', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  undoPick(ctxOf(db, settings), pick.id);
  assert.throws(() => undoPick(ctxOf(db, settings), pick.id), (e) => e.status === 409 && /Already undone/.test(e.message));
});

test('the stored pick and its public view never hold a file path or a folder', async () => {
  const db = freshDb('undo-cover');
  const { renderId, renderDir, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const raw = db.get('SELECT before_json, after_json FROM ai_picks WHERE content_id = ?', item.id);
  for (const text of [raw.before_json ?? '', raw.after_json, JSON.stringify(pickView(listPicks(db, item.id)[0], { undoable: true }))]) {
    assert.ok(!text.includes(renderDir), text);
    assert.doesNotMatch(text, /[A-Za-z]:[\\/]|\.png|\/Users\//, text);
  }
});

test('the AI choosing the cover that is already chosen changes nothing, so it writes no pick', async () => {
  const db = freshDb('undo-cover');
  const { renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  assert.equal(listPicks(db, item.id).length, 1);
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'claude-code');
  assert.equal(listPicks(db, item.id).length, 2);
});

// The cover is part of the approval (approvals.cover_sha256): a post is held only when the cover that would go out now is not the
// one he approved (src/publishing/publisher.js, export.js). So revokesApproval is true only when the cover Undo restores differs.
const sha = (run, id) => sha256(Buffer.from(`fake ${run} ${id}`)); // what seedRender wrote into each cover file
function approveWith(db, { item, version, renderId }, coverSha, id = 'apr_1') {
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, cover_sha256, decision, reviewer, created_at) VALUES (?, ?, ?, ?, 'h', ?, 'approved', 'owner', ?)", id, item.id, version.id, renderId, coverSha, new Date().toISOString());
}

test('the dry check: Undo holds an approved video\'s post only when the cover it puts back differs from the approved one', async () => {
  const db = freshDb('undo-cover');
  const world = await seedRender(db, { runs: [RUN, RUN2] });
  const { settings, renderId, item } = world;
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'owner');
  chooseCover(db, renderId, { run: RUN2, id: '1A' }, 'claude-code'); // the AI replaced his cover 1B
  const [pick] = listPicks(db, item.id);
  const check = () => ({ ...checkUndo(ctxOf(db, settings), pick) });
  assert.equal(check().revokesApproval, false, 'not approved: nothing to hold');
  approveWith(db, world, sha(RUN, '1B'));
  assert.deepEqual(check(), { undoable: true, why: '', revokesApproval: false }, 'approved with his cover 1B: putting it back matches the approval');
  db.run("UPDATE approvals SET cover_sha256 = ? WHERE id = 'apr_1'", sha(RUN2, '1A'));
  assert.deepEqual(check(), { undoable: true, why: '', revokesApproval: true }, 'approved with the AI cover 1A: putting 1B back is a change');
  db.run("UPDATE approvals SET cover_sha256 = NULL WHERE id = 'apr_1'");
  assert.equal(check().revokesApproval, true, 'approved with the automatic cover: 1B is a change');
});

test('the dry check: a saved cover with no look is found by its run and id (the look comes from the candidate list)', async () => {
  const db = freshDb('undo-cover');
  const world = await seedRender(db, { runs: [RUN, RUN2] });
  const { settings, renderId, item } = world;
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'owner');
  chooseCover(db, renderId, { run: RUN2, id: '1A' }, 'claude-code');
  const [saved] = listPicks(db, item.id);
  db.run('UPDATE ai_picks SET before_json = ? WHERE id = ?', JSON.stringify({ run: RUN, id: '1B' }), saved.id);
  const pick = listPicks(db, item.id)[0];
  assert.equal(pick.before.look, undefined);
  approveWith(db, world, sha(RUN, '1B'));
  assert.deepEqual({ ...checkUndo(ctxOf(db, settings), pick) }, { undoable: true, why: '', revokesApproval: false });
  db.run("UPDATE approvals SET cover_sha256 = ? WHERE id = 'apr_1'", sha(RUN2, '1A'));
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, true);
});

test('the dry check: back to the automatic cover matches an approval made without a chosen cover, and not one made with it', async () => {
  const db = freshDb('undo-cover');
  const world = await seedRender(db);
  const { settings, renderId, item } = world;
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  approveWith(db, world, null);
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, false);
  db.run("UPDATE approvals SET cover_sha256 = ? WHERE id = 'apr_1'", sha(RUN, '1A'));
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, true);
});

test('the dry check: an approval of another render, or one already revoked, holds nothing', async () => {
  const db = freshDb('undo-cover');
  const world = await seedRender(db);
  const { settings, renderId, item } = world;
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  approveWith(db, world, sha(RUN, '1A'));
  db.run("UPDATE approvals SET render_id = 'rnd_other' WHERE id = 'apr_1'");
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, false);
  db.run("UPDATE approvals SET render_id = ?, revoked_at = ? WHERE id = 'apr_1'", renderId, new Date().toISOString());
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, false);
});

test('a pick that cannot be checked is "not undoable" with a plain reason, is logged, and never breaks the list', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  chooseCover(db, renderId, { run: RUN, id: '1B' }, 'claude-code');
  const logged = [];
  const broken = { ...db, get: (sql, ...p) => { if (/FROM renders/.test(sql)) throw new Error('disk image is malformed'); return db.get(sql, ...p); } };
  const views = listViews({ db: broken, settings, log: (...a) => logged.push(a) }, item.id);
  assert.equal(views.length, 2);
  assert.ok(views.every((v) => v.undoable === false && v.why === 'This cover cannot be checked now.' && v.revokesApproval === false));
  assert.doesNotMatch(JSON.stringify(views), /malformed/);
  assert.ok(logged.length >= 1 && /malformed/.test(JSON.stringify(logged)));
});

test('a failure to record never stops the cover choice; it is written to the audit log', async () => {
  const db = freshDb('undo-cover');
  const { renderId } = await seedRender(db);
  db.exec('DROP TABLE ai_picks');
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  assert.deepEqual(same(choice(db, renderId)), [RUN, '1A', 'pro']);
  assert.ok(db.get("SELECT 1 AS x FROM audit_log WHERE action = 'ai_pick.record_failed' AND target = ?", renderId));
});
