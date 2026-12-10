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
import { parseJson } from '../src/core/util.js';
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

test('the dry check says an approved video will hold its post (the cover is part of the approval): revokesApproval', async () => {
  const db = freshDb('undo-cover');
  const { settings, renderId, item, version } = await seedRender(db);
  chooseCover(db, renderId, { run: RUN, id: '1A' }, 'claude-code');
  const [pick] = listPicks(db, item.id);
  assert.equal(checkUndo(ctxOf(db, settings), pick).revokesApproval, false);
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  assert.deepEqual({ ...checkUndo(ctxOf(db, settings), pick) }, { undoable: true, why: '', revokesApproval: true });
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
