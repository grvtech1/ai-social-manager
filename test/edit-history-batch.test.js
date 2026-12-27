// Command log v2 at the database layer: commandsEditorDraft writes N commands as ONE step, all or nothing.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { applyEditorCommand, parseEditorCommand, sameProject } from '../src/content/edit-project.js';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft, redoEditorDraft, resetEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { MAX_DRAFT_BYTES, MAX_HISTORY } from '../src/content/edit-history.js';
import { batchOf, countRows, fixture, nthCommand, rawRow } from './edit-history-helpers.js';

const open = (db, item) => getEditorDraft(db, item.id);
const log = (db, item) => JSON.parse(rawRow(db, item.id).commands_json);
const batch = (db, item, d, commands, extra = {}) => commandsEditorDraft(db, item.id, { commands, by: 'ai', why: 'test batch', expectedRev: d.rev, ...extra });
const replay = (project, commands) => commands.reduce((p, c) => applyEditorCommand(p, c, {}).project, project);
const bytes = (db, item) => { const r = rawRow(db, item.id); return Buffer.byteLength(r.project_json) + Buffer.byteLength(r.commands_json); };

test('a batch of three commands is ONE revision, ONE history step, and equals the commands applied one by one', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const commands = [{ type: 'pace.set', speed: 1.03 }, { type: 'music.set', volumeDb: -30 }, { type: 'style.set', cardStyle: 'neo' }];
  const d1 = batch(db, item, d0, commands);
  assert.equal(d1.rev, d0.rev + 1, 'one compare-and-swap, one revision');
  assert.equal(d1.history.length, 1);
  assert.deepEqual(d1.history[0].commandKinds, ['pace.set', 'music.set', 'style.set']);
  assert.equal(d1.history[0].type, 'pace.set');
  assert.equal(d1.history[0].by, 'ai');
  assert.equal(d1.history[0].why, 'test batch');
  assert.equal(d1.history[0].applied, true);
  assert.equal(d1.dirty, true);
  assert.ok(sameProject(d1.project, replay(d0.project, commands)), 'the result equals the dry run of the same commands');
  assert.equal(countRows(db, 'jobs'), 0);
  assert.equal(countRows(db, 'content_versions'), 1);
});

test('batch undo is exactly one step and gives back the same project; redo restores the batch; the cursor moves one entry', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, batchOf(5));
  assert.equal(rawRow(db, item.id).cursor, 1);
  const undone = undoEditorDraft(db, item.id, d1.rev);
  assert.ok(sameProject(undone.project, d0.project), 'sameProject is true after one undo');
  assert.equal(undone.canUndo, false);
  assert.equal(undone.canRedo, true);
  assert.equal(undone.dirty, false);
  assert.equal(undone.history[0].applied, false);
  assert.equal(rawRow(db, item.id).cursor, 0);
  const redone = redoEditorDraft(db, item.id, undone.rev);
  assert.ok(sameProject(redone.project, d1.project));
  assert.equal(redone.canRedo, false);
  assert.equal(rawRow(db, item.id).cursor, 1);
  assert.equal(redone.history[0].applied, true);
});

test('a batch is ONE log entry in the plan\'s shape: first command, first before, last after, batch { id, commands, kinds }', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const commands = batchOf(4);
  const d1 = batch(db, item, d0, commands);
  const entries = log(db, item);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.deepEqual(Object.keys(entry), ['command', 'before', 'after', 'at', 'by', 'why', 'batch']);
  assert.deepEqual(Object.keys(entry.batch), ['id', 'commands', 'kinds']);
  assert.deepEqual(entry.command, commands[0]);
  assert.deepEqual(entry.batch.commands, commands);
  assert.deepEqual(entry.batch.kinds, commands.map((c) => c.type));
  assert.match(entry.batch.id, /^bat_/);
  assert.equal(entry.by, 'ai');
  assert.equal(entry.why, 'test batch');
  assert.ok(sameProject(entry.before, d0.project));
  assert.ok(sameProject(entry.after, d1.project));
  entry.batch.commands.forEach((c) => assert.doesNotThrow(() => parseEditorCommand(c)));
});

test('a batch needs two snapshots, not one per command: the log of a 12-command batch is about the size of a 1-command one', () => {
  const sizes = [1, 12].map((n) => {
    const { db, item } = fixture({ cues: 100, cueChars: 100 });
    batch(db, item, open(db, item), batchOf(n));
    return Buffer.byteLength(rawRow(db, item.id).commands_json);
  });
  assert.ok(sizes[1] < sizes[0] * 1.1, `12 commands: ${sizes[1]} bytes, 1 command: ${sizes[0]} bytes`);
});

/** A log as the first build of this phase wrote it: N plain entries that share one batch id, no batch.commands. */
function legacyBatch(project, commands, id = 'bat_old') {
  const at = '2026-11-24T10:00:00.000Z';
  return commands.reduce((acc, command) => {
    const result = applyEditorCommand(acc.project, command, {});
    return { project: result.project, entries: [...acc.entries, { command: result.command, before: acc.project, after: result.project, at, by: 'ai', why: 'old build', batch: { id } }] };
  }, { project, entries: [] });
}

test('legacy read: a batch stored as N entries sharing a batch id (earlier build) is one step; a cursor left inside it undoes to its start, redoes to its end', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const { project, entries } = legacyBatch(d0.project, batchOf(4));
  db.run('UPDATE edit_drafts SET cursor = 2, project_json = ?, commands_json = ?, rev = rev + 1 WHERE content_id = ?', JSON.stringify(entries[1].after), JSON.stringify(entries), item.id);
  const mid = getEditorDraft(db, item.id);
  assert.equal(mid.history.length, 1);
  assert.deepEqual(mid.history[0].commandKinds, entries.map((e) => e.command.type));
  assert.equal(mid.history[0].applied, false, 'half a batch is not applied');
  const back = undoEditorDraft(db, item.id, mid.rev);
  assert.ok(sameProject(back.project, d0.project));
  assert.equal(rawRow(db, item.id).cursor, 0);
  const again = redoEditorDraft(db, item.id, back.rev);
  assert.ok(sameProject(again.project, project));
  assert.equal(rawRow(db, item.id).cursor, 4);
});

test('all or nothing: a failing 3rd command writes nothing, keeps the revision, and the error names command 3', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const before = rawRow(db, item.id);
  const auditBefore = countRows(db, 'audit_log');
  const commands = [{ type: 'music.set', volumeDb: -30 }, { type: 'style.set', cardStyle: 'neo' }, { type: 'point.move', sceneId: 'no_such_point', toIndex: 1 }, { type: 'pace.set', speed: 1.02 }];
  assert.throws(() => batch(db, item, d0, commands), (e) => e.status === 404 && /^Command 3 of 4 failed: Point not found$/.test(e.message) && e.details.commandIndex === 2);
  assert.deepEqual(rawRow(db, item.id), before, 'the row is byte-identical');
  assert.equal(getEditorDraft(db, item.id).rev, d0.rev);
  assert.equal(countRows(db, 'audit_log'), auditBefore);
  assert.equal(countRows(db, 'jobs'), 0);
});

test('all or nothing: a command the schema refuses, anywhere in the list, is named and nothing is written', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const before = rawRow(db, item.id);
  const commands = [{ type: 'music.set', volumeDb: -30 }, { type: 'music.set', volumeDb: -300 }, { type: 'style.set', cardStyle: 'neo' }];
  assert.throws(() => batch(db, item, d0, commands), (e) => e.status === 422 && /^Command 2 of 3 failed/.test(e.message) && e.details.commandIndex === 1);
  assert.throws(() => batch(db, item, d0, [{ type: 'style.set', cardStyle: 'neo', admin: true }]), (e) => e.status === 422 && /Command 1 of 1/.test(e.message));
  assert.deepEqual(rawRow(db, item.id), before);
});

test('a command that needs a server-made file check cannot ride in a batch: refused up front with a plain message that names it', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const before = rawRow(db, item.id);
  const audits = countRows(db, 'audit_log');
  const relink = { type: 'asset.relink', assetId: 'ast_a', replacementAssetId: 'ast_b' };
  const clip = { type: 'scene.clip', sceneId: 'p2', clipStart: 1 };
  const plain = (e, place, total, index) => e.status === 422 && e.message.startsWith(`Command ${place} of ${total} failed: `) && e.details.commandIndex === index
    && /cannot be part of a batch/.test(e.message) && !/ENOENT|Measure the unchanged|Verify the unchanged/.test(e.message);
  assert.throws(() => batch(db, item, d0, [{ type: 'music.set', volumeDb: -30 }, relink]), (e) => plain(e, 2, 2, 1));
  assert.throws(() => batch(db, item, d0, [clip]), (e) => plain(e, 1, 1, 0));
  assert.throws(() => batch(db, item, d0, [...batchOf(3), clip, relink]), (e) => plain(e, 4, 5, 3), 'the first one is named, whatever follows it');
  assert.deepEqual(rawRow(db, item.id), before);
  assert.equal(countRows(db, 'audit_log'), audits);
});

test('a failure between commands never leaks: a rolled back batch leaves the next valid batch exactly as if nothing happened', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  assert.throws(() => batch(db, item, d0, [...batchOf(2), { type: 'point.move', sceneId: 'zzz', toIndex: 1 }]), /Command 3 of 3/);
  const d1 = batch(db, item, d0, batchOf(2));
  assert.equal(d1.rev, d0.rev + 1);
  assert.equal(log(db, item).length, 1);
});

test('compare-and-swap: a stale expectedRev writes nothing', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, batchOf(2));
  const before = rawRow(db, item.id);
  assert.throws(() => batch(db, item, d0, batchOf(2, 10)), /another window/);
  assert.throws(() => commandsEditorDraft(db, item.id, { commands: batchOf(1), by: 'ai', expectedRev: 'x' }), (e) => e.status === 422 && /revision/.test(e.message));
  assert.throws(() => commandsEditorDraft(db, item.id, { commands: batchOf(1), by: 'ai' }), (e) => e.status === 422);
  assert.deepEqual(rawRow(db, item.id), before);
  assert.equal(getEditorDraft(db, item.id).rev, d1.rev);
});

test('concurrency: two writers with the same expectedRev on two connections - exactly one wins, the other is told to reload', async () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const second = openDatabase(db.get('PRAGMA database_list').file);
  try {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => batch(db, item, d0, batchOf(2, 0), { why: 'writer one' })),
      Promise.resolve().then(() => commandsEditorDraft(second, item.id, { commands: batchOf(2, 20), by: 'rules', why: 'writer two', expectedRev: d0.rev })),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const loser = results.find((r) => r.status === 'rejected').reason;
    assert.equal(loser.status, 409);
    assert.match(loser.message, /another window/);
    const draft = getEditorDraft(db, item.id);
    assert.equal(draft.rev, d0.rev + 1);
    assert.equal(draft.history.length, 1);
    assert.equal(log(db, item).length, 1);
  } finally { second.close(); }
});

test('a stale draft (both changed the card colour) blocks batch, undo and redo, names it, and nothing changes', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, batchOf(2));
  const current = currentVersion(db, item.id);
  addVersion(db, item.id, { ...current.package, cardStyle: 'neo' }, { createdBy: 'test' });
  const before = rawRow(db, item.id);
  assert.equal(getEditorDraft(db, item.id).stale, true);
  assert.throws(() => batch(db, item, d1, batchOf(1, 30)), /card colour also changed on another screen/);
  assert.throws(() => undoEditorDraft(db, item.id, d1.rev), /card colour also changed on another screen/);
  assert.throws(() => redoEditorDraft(db, item.id, d1.rev), /card colour also changed on another screen/);
  assert.deepEqual(rawRow(db, item.id), before);
  const reset = resetEditorDraft(db, item.id, d1.rev);
  assert.equal(reset.history.length, 0, 'reset clears the log, as before');
});

test('undo and redo with nothing to move change nothing: same revision, no write, no audit row', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const audits = countRows(db, 'audit_log');
  assert.equal(undoEditorDraft(db, item.id, d0.rev).rev, d0.rev);
  assert.equal(redoEditorDraft(db, item.id, d0.rev).rev, d0.rev);
  const d1 = batch(db, item, d0, batchOf(2));
  assert.equal(redoEditorDraft(db, item.id, d1.rev).rev, d1.rev);
  assert.equal(countRows(db, 'audit_log'), audits + 1, 'only the batch itself was audited');
});

test('no-op commands inside a batch leave no entry; a batch that changes nothing is not written at all', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, [{ type: 'music.set', volumeDb: -31 }, { type: 'music.set', volumeDb: -31 }, { type: 'style.set', cardStyle: 'neo' }]);
  assert.equal(log(db, item).length, 1);
  assert.deepEqual(log(db, item)[0].batch.commands, [{ type: 'music.set', volumeDb: -31 }, { type: 'style.set', cardStyle: 'neo' }]);
  assert.deepEqual(d1.history[0].commandKinds, ['music.set', 'style.set']);
  const before = rawRow(db, item.id);
  const same = batch(db, item, d1, [{ type: 'music.set', volumeDb: -31 }, { type: 'style.set', cardStyle: 'neo' }]);
  assert.equal(same.rev, d1.rev);
  assert.deepEqual(rawRow(db, item.id), before);
});

test('by and why: stored clean, author required, markup and length removed, bad types refused with nothing written', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const before = rawRow(db, item.id);
  for (const by of [undefined, 'admin', 'AI', '']) assert.throws(() => batch(db, item, d0, batchOf(1), { by }), (e) => e.status === 422 && /owner, rules or ai/.test(e.message));
  assert.throws(() => batch(db, item, d0, batchOf(1), { why: { html: '<b>' } }), (e) => e.status === 422);
  assert.deepEqual(rawRow(db, item.id), before);
  const d1 = batch(db, item, d0, batchOf(1), { why: '<img src=x onerror=alert(1)>fix <b>the</b> slip ' + 'z'.repeat(400) });
  assert.match(d1.history[0].why, /^fix the slip z+$/);
  assert.equal(d1.history[0].why.length, 160);
  assert.ok(!/[<>]/.test(log(db, item)[0].why), 'the stored text has no markup either');
  const d2 = batch(db, item, d1, batchOf(1, 7), { by: 'rules', why: undefined });
  assert.equal(d2.history[1].by, 'rules');
  assert.equal(d2.history[1].why, null);
  assert.equal('why' in log(db, item).at(-1), false);
});

test('why: invisible and direction-changing characters never reach the log; a reason with nothing left is stored as no reason', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, batchOf(1), { why: '\u202efix\u200b the\u2066 slip\u202c' });
  assert.equal(d1.history[0].why, 'fix the slip');
  assert.equal(log(db, item)[0].why, 'fix the slip');
  const d2 = batch(db, item, d1, batchOf(1, 5), { why: '\u202e\u200b \u2069\ufeff' });
  assert.equal(d2.history[1].why, null);
  assert.equal('why' in log(db, item)[1], false, 'no key at all');
  const raw = log(db, item).map((e, i) => (i ? e : { ...e, why: '\u202eold\u200b text' }));
  db.run('UPDATE edit_drafts SET commands_json = ? WHERE content_id = ?', JSON.stringify(raw), item.id);
  assert.equal(getEditorDraft(db, item.id).history[0].why, 'old text', 'a reason saved before this fix is cleaned when it is read');
});

test('a batch is 1 to 12 commands', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  assert.throws(() => batch(db, item, d0, []), /between 1 and 12/);
  assert.throws(() => batch(db, item, d0, batchOf(13)), /between 1 and 12/);
  assert.throws(() => batch(db, item, d0, 'style.set'), /between 1 and 12/);
  assert.equal(batch(db, item, d0, batchOf(12)).history[0].commandKinds.length, 12);
});

test('mixed history: single, batch, single - each undo and redo is one step and lands on the exact project', () => {
  const { db, item } = fixture();
  const states = [open(db, item)];
  states.push(commandEditorDraft(db, item.id, states[0].rev, nthCommand(1)));
  states.push(batch(db, item, states[1], batchOf(3, 10)));
  states.push(commandEditorDraft(db, item.id, states[2].rev, nthCommand(2)));
  assert.equal(states[3].history.length, 3);
  assert.deepEqual(states[3].history.map((h) => h.by), ['owner', 'ai', 'owner']);
  assert.equal(rawRow(db, item.id).cursor, 3);
  let d = states[3];
  for (const expected of [states[2], states[1], states[0]]) {
    d = undoEditorDraft(db, item.id, d.rev);
    assert.ok(sameProject(d.project, expected.project));
  }
  assert.equal(d.canUndo, false);
  for (const expected of [states[1], states[2], states[3]]) {
    d = redoEditorDraft(db, item.id, d.rev);
    assert.ok(sameProject(d.project, expected.project));
  }
  assert.equal(rawRow(db, item.id).cursor, 3);
  assert.equal(d.canRedo, false);
});

test('a new command after an undo drops the whole undone batch from the log', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  const d1 = batch(db, item, d0, batchOf(4));
  const undone = undoEditorDraft(db, item.id, d1.rev);
  const d2 = commandEditorDraft(db, item.id, undone.rev, nthCommand(9));
  assert.equal(d2.canRedo, false);
  assert.equal(d2.history.length, 1);
  assert.equal(log(db, item).length, 1);
  assert.deepEqual(Object.keys(log(db, item)[0]), ['command', 'before', 'after', 'at'], 'a single command still writes the old four keys');
});

test('the audit log records a batch as its kinds, author and revision, with no snapshots and no reason text; the actor is who made it', () => {
  const { db, item } = fixture();
  let d = batch(db, item, open(db, item), [{ type: 'pace.set', speed: 1.02 }, { type: 'music.set', volumeDb: -33 }]);
  d = batch(db, item, d, batchOf(1, 20), { by: 'rules' });
  d = batch(db, item, d, batchOf(1, 31), { by: 'owner' });
  const rows = db.all("SELECT actor, target, details_json FROM audit_log WHERE action = 'editor.batch' ORDER BY id");
  assert.deepEqual(rows.map((r) => r.actor), ['ai', 'rules', 'owner']);
  assert.ok(rows.every((r) => r.target === item.id));
  assert.deepEqual(JSON.parse(rows[0].details_json), { types: ['pace.set', 'music.set'], by: 'ai', rev: d.rev - 2 });
  assert.deepEqual(rows.map((r) => JSON.parse(r.details_json).by), ['ai', 'rules', 'owner'], 'details.by stays');
  assert.ok(!rows.some((r) => /test batch|"before"|"after"/.test(r.details_json)));
});

test('MAX_HISTORY: a batch costs ONE of the 60 slots: 61 batches of 12 keep 60, the oldest goes, and 60 batches can be undone', () => {
  const { db, item } = fixture();
  let d = open(db, item);
  for (let i = 0; i < 61; i += 1) d = batch(db, item, d, batchOf(12, i * 12), { why: `batch ${i}` });
  assert.equal(log(db, item).length, MAX_HISTORY);
  assert.deepEqual(d.history.map((h) => h.why), Array.from({ length: 60 }, (_, i) => `batch ${i + 1}`));
  assert.ok(d.history.every((h) => h.commandKinds.length === 12), 'every batch is whole');
  let depth = 0;
  for (let back = d; back.canUndo; depth += 1) back = undoEditorDraft(db, item.id, back.rev);
  assert.equal(depth, 60);
});

test('MAX_HISTORY: plain commands and batches share the 60 slots; the oldest entry goes first', () => {
  const { db, item } = fixture();
  let d = batch(db, item, open(db, item), batchOf(6), { why: 'old batch' });
  for (let i = 0; i < 59; i += 1) d = commandEditorDraft(db, item.id, d.rev, nthCommand(100 + i));
  assert.equal(log(db, item).length, MAX_HISTORY);
  assert.equal(d.history[0].why, 'old batch');
  d = batch(db, item, d, batchOf(4, 500), { why: 'new batch' });
  assert.equal(log(db, item).length, MAX_HISTORY);
  assert.equal(d.history[0].why, null, 'the old batch went');
  assert.equal(d.history.at(-1).why, 'new batch');
  assert.ok(d.history.every((h) => h.why !== 'old batch'));
});

test('8 MB cap (big project, plain commands): today\'s behaviour - the draft refuses more edits with the same message, nothing is lost', () => {
  const { db, item } = fixture({ cues: 1000, cueChars: 300 }); // ~370 KB project: about 10 entries fill 8 MB
  let d = open(db, item);
  let refused = null;
  for (let i = 0; i < 60 && !refused; i += 1) {
    const before = rawRow(db, item.id);
    try { d = commandEditorDraft(db, item.id, d.rev, nthCommand(i)); } catch (e) { refused = e; assert.deepEqual(rawRow(db, item.id), before, 'the refused command wrote nothing'); }
  }
  assert.ok(refused, 'the byte cap, not the 60-entry limit, stops a 2,000-cue project');
  assert.match(refused.message, /This draft history is full/);
  assert.ok(d.history.length < MAX_HISTORY && d.history.length > 5);
  assert.ok(bytes(db, item) <= MAX_DRAFT_BYTES);
});

test('8 MB cap (big project, batches): the oldest whole batches drop, the newest batch stays one exact undo step', () => {
  const { db, item } = fixture({ cues: 1000, cueChars: 300 });
  let d = open(db, item);
  const sizes = [];
  let beforeLast;
  for (let i = 0; i < 14; i += 1) {
    beforeLast = d;
    d = batch(db, item, d, batchOf(3, i * 3), { why: `batch ${i}` });
    sizes.push(log(db, item).length);
    assert.ok(bytes(db, item) <= MAX_DRAFT_BYTES, `batch ${i}: ${bytes(db, item)} bytes`);
  }
  assert.ok(sizes.at(-1) < 14, `some batches were dropped: ${sizes}`);
  assert.ok(d.history.every((h) => h.commandKinds.length === 3), 'only whole batches are left');
  assert.equal(d.history.at(-1).why, 'batch 13', 'the newest batch is always kept');
  assert.notEqual(d.history[0].why, 'batch 0', 'the oldest went first');
  assert.ok(sameProject(undoEditorDraft(db, item.id, d.rev).project, beforeLast.project), 'one undo gives back the project before the newest batch');
});

test('8 MB cap, exact: a draft whose project + log is exactly 8 MB keeps every batch; one byte more drops the oldest whole batch (multi-byte text)', () => {
  const { db, item } = fixture({ cues: 600, cueChars: 300 });
  let d = open(db, item);
  d = batch(db, item, d, batchOf(3, 0), { why: 'A' });
  d = batch(db, item, d, batchOf(3, 3), { why: 'B' });
  const row = rawRow(db, item.id);
  const entries = JSON.parse(row.commands_json);
  // A probe that can be repeated: put the row back (revision included), then write the same third batch over a log padded by n bytes.
  const filler = (n) => 'é日\u{1F600}'.repeat(Math.floor(n / 9)) + 'x'.repeat(n % 9); // 2 + 3 + 4 bytes per unit
  const probe = (n) => {
    const log = n === null ? entries : entries.map((e, i) => (i ? e : { ...e, pad: filler(n) }));
    db.run('UPDATE edit_drafts SET rev = ?, project_json = ?, commands_json = ?, cursor = ?, updated_at = ?, base_version_id = ?, base_json = ? WHERE content_id = ?', row.rev, row.project_json, JSON.stringify(log), row.cursor, row.updated_at, row.base_version_id, row.base_json, item.id);
    return batch(db, item, { rev: row.rev }, batchOf(3, 6), { why: 'C' });
  };
  probe(null);
  const room = MAX_DRAFT_BYTES - bytes(db, item); // bytes still free after the third batch
  const KEY = 9; // ,"pad":"" costs 9 bytes the first time the key appears
  assert.ok(room > 1000);
  const fits = probe(room - KEY);
  assert.equal(bytes(db, item), MAX_DRAFT_BYTES, 'the saved draft is exactly 8 MB');
  assert.deepEqual(fits.history.map((h) => h.why), ['A', 'B', 'C'], 'at exactly the limit nothing is dropped');
  const over = probe(room - KEY + 1);
  assert.deepEqual(over.history.map((h) => h.why), ['B', 'C'], 'one byte more: the oldest whole batch goes, and only it');
  assert.ok(bytes(db, item) <= MAX_DRAFT_BYTES);
  assert.ok(sameProject(over.project, fits.project));
});

test('old rows: a log written before this phase (8 captions.set entries, 4-key entries) reads, undoes, redoes and takes new commands', () => {
  const { db, item } = fixture();
  const d0 = open(db, item);
  // The 30 Oct format, built the way the old commandEditorDraft built it.
  const stamps = Array.from({ length: 8 }, (_, i) => `2026-10-30T09:0${i}:00.000Z`);
  const entries = []; let project = d0.project;
  for (let i = 0; i < 8; i += 1) {
    const r = applyEditorCommand(project, { type: 'captions.set', fontSize: 41 + i }, {});
    entries.push({ command: r.command, before: project, after: r.project, at: stamps[i] });
    project = r.project;
  }
  db.run('UPDATE edit_drafts SET project_json = ?, commands_json = ?, cursor = 6, rev = rev + 1 WHERE content_id = ?', JSON.stringify(entries[5].after), JSON.stringify(entries), item.id);
  const d = getEditorDraft(db, item.id);
  assert.deepEqual(d.history, entries.map((e, i) => ({ type: 'captions.set', at: stamps[i], applied: i < 6, by: 'owner', why: null, commandKinds: ['captions.set'] })));
  assert.equal(d.canUndo, true);
  assert.equal(d.canRedo, true);
  const back = undoEditorDraft(db, item.id, d.rev);
  assert.ok(sameProject(back.project, entries[4].after));
  const fwd = redoEditorDraft(db, item.id, back.rev);
  assert.ok(sameProject(fwd.project, entries[5].after));
  const next = commandEditorDraft(db, item.id, fwd.rev, { type: 'captions.set', fontSize: 72 });
  assert.equal(next.history.length, 7, 'redo branch dropped, new entry appended');
  assert.equal(next.history.at(-1).by, 'owner');
  const grown = batch(db, item, next, batchOf(2, 3));
  assert.equal(grown.history.length, 8, 'a batch can follow old entries');
  assert.equal(grown.history[7].by, 'ai');
});

test('old rows: an empty log, a clean row and a stale row all decode as before', () => {
  const { db, item } = fixture();
  const d = open(db, item);
  assert.deepEqual(d.history, []);
  assert.equal(d.canUndo, false);
  assert.equal(d.canRedo, false);
  assert.equal(rawRow(db, item.id).commands_json, '[]');
  const d1 = commandEditorDraft(db, item.id, d.rev, nthCommand(0));
  addVersion(db, item.id, { ...currentVersion(db, item.id).package, editSettings: { music: { volumeDb: -40 } } }, { createdBy: 'test' }); // the same thing as his
  const stale = getEditorDraft(db, item.id);
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.history.map((h) => [h.type, h.by, h.applied]), [['music.set', 'owner', true]]);
  assert.equal(stale.rev, d1.rev);
});

test('an unreadable log is still refused with today\'s resettable message', () => {
  const { db, item } = fixture();
  const d = batch(db, item, open(db, item), batchOf(2));
  const entries = log(db, item);
  db.run('UPDATE edit_drafts SET commands_json = ? WHERE content_id = ?', JSON.stringify([{ ...entries[0], command: { type: 'batch', commands: [] } }]), item.id);
  assert.throws(() => getEditorDraft(db, item.id), (e) => e.status === 409 && /cannot be read/.test(e.message) && e.details.resettable === true && e.details.rev === d.rev);
});
