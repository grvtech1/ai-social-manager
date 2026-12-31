// Command log v2 over HTTP: the editor read stays cheap, a step's diff comes from GET /editor/history/:i, no migration.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { fakeRenderAndQc } from './helpers.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { commandEditorDraft, commandsEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { openDatabase } from '../src/db/database.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { migrations } from '../src/db/migrations.js';
import { nowIso } from '../src/core/util.js';
import { registerEditor } from '../src/web/api-editor.js';
import { createRouter } from '../src/web/http.js';
import { batchOf, countRows, fixture, nthCommand, rawRow } from './edit-history-helpers.js';

function client({ db, item, settings }) {
  const router = createRouter();
  registerEditor(router, { db, getSettings: () => ({ ...settings, aiEdit: { ...settings.aiEdit, proposals: true } }) });
  return async (method, suffix, body) => {
    const url = new URL(`http://127.0.0.1/api/content/${item.id}/editor${suffix}`);
    const route = router.match(method, url.pathname);
    assert.ok(route, `no route for ${method} ${suffix}`);
    let status; let result;
    const res = { writeHead(code) { status = code; }, end(value) { result = JSON.parse(value); } };
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    await route.handler(req, res, route.params, url);
    assert.equal(status, 200);
    return result.data;
  };
}
const add = (db, item, d, commands, extra = {}) => commandsEditorDraft(db, item.id, { commands, by: 'ai', why: 'because', expectedRev: d.rev, ...extra });
const CHEAP_KEYS = ['type', 'at', 'applied', 'by', 'why', 'commandKinds'];

test('GET /editor lists steps with only the cheap fields; no summary, no snapshots', async () => {
  const f = fixture();
  const call = client(f);
  let d = await call('GET', '');
  d = add(f.db, f.item, d, batchOf(3));
  const read = await call('GET', '');
  assert.equal(read.history.length, 1);
  assert.deepEqual(Object.keys(read.history[0]), CHEAP_KEYS);
  assert.deepEqual(read.history[0], { type: 'music.set', at: read.history[0].at, applied: true, by: 'ai', why: 'because', commandKinds: ['music.set', 'style.set', 'captions.set'] });
  assert.ok(Array.isArray(read.takes));
  assert.ok(!JSON.stringify(read.history).includes('"before"'));
});

test('the list never computes a diff: snapshots the diff would refuse still list fine, and only the detail route fails on them', async () => {
  const f = fixture();
  const call = client(f);
  const d = add(f.db, f.item, await call('GET', ''), batchOf(2));
  const entries = JSON.parse(rawRow(f.db, f.item.id).commands_json).map((e) => ({ ...e, before: { package: {} }, after: { package: {} } }));
  f.db.run('UPDATE edit_drafts SET commands_json = ? WHERE content_id = ?', JSON.stringify(entries), f.item.id);
  const read = await call('GET', '');
  assert.equal(read.rev, d.rev);
  assert.equal(read.history.length, 1);
  await assert.rejects(call('GET', '/history/0'), (e) => e.status === 422 && /not a valid editor project/.test(e.message));
});

test('GET /editor/history/0 returns the step\'s fields and the P1 diff between its first before and last after', async () => {
  const f = fixture();
  const call = client(f);
  const d0 = await call('GET', '');
  const d1 = add(f.db, f.item, d0, [{ type: 'pace.set', speed: 1.03 }, { type: 'music.set', volumeDb: -30 }]);
  const detail = await call('GET', '/history/0');
  assert.equal(detail.index, 0);
  assert.deepEqual(Object.keys(detail), ['index', ...CHEAP_KEYS, 'summary', 'rev']);
  assert.equal(detail.rev, d1.rev, 'the revision of the draft the step was read from');
  assert.deepEqual(detail.commandKinds, ['pace.set', 'music.set']);
  assert.equal(detail.by, 'ai');
  assert.equal(detail.why, 'because');
  assert.equal(detail.summary.total, 2);
  assert.deepEqual(detail.summary.kinds, { timing: 1, audio: 1 });
  assert.deepEqual(detail.summary.items, JSON.parse(JSON.stringify(diffProjects(d0.project, d1.project, {}))));
});

test('the index is the step, not the entry: a plain command, a 3-command batch and a plain command are steps 0, 1 and 2', async () => {
  const f = fixture();
  const call = client(f);
  let d = await call('GET', '');
  d = commandEditorDraft(f.db, f.item.id, d.rev, nthCommand(2));
  d = add(f.db, f.item, d, batchOf(3, 10), { by: 'rules', why: undefined });
  d = commandEditorDraft(f.db, f.item.id, d.rev, nthCommand(4));
  const list = (await call('GET', '')).history;
  assert.equal(list.length, 3);
  const details = await Promise.all([0, 1, 2].map((i) => call('GET', `/history/${i}`)));
  assert.deepEqual(details.map((x) => x.commandKinds.length), [1, 3, 1]);
  assert.deepEqual(details.map((x) => x.by), ['owner', 'rules', 'owner']);
  assert.deepEqual(details.map(({ summary, index, rev, ...rest }) => rest), list);
  assert.ok(details[1].summary.total >= 3);
});

test('GET /editor/history/:i is 404 for anything that is not a step of this draft', async () => {
  const f = fixture();
  const call = client(f);
  await assert.rejects(call('GET', '/history/0'), (e) => e.status === 404, 'a draft that has no steps');
  assert.equal(rawRow(f.db, f.item.id), null, 'reading a step never creates a draft row');
  await call('GET', '');
  await assert.rejects(call('GET', '/history/0'), (e) => e.status === 404, 'an opened draft with an empty log');
  add(f.db, f.item, getEditorDraft(f.db, f.item.id), batchOf(2));
  await call('GET', '/history/0');
  for (const bad of ['1', '2', '99', '-1', 'abc', '1.5', '0x0', '00', '1e0', '99999999999999999999', '%20']) {
    await assert.rejects(call('GET', `/history/${bad}`), (e) => e.status === 404, `index ${bad}`);
  }
});

test('the step detail names its revision, and ?rev= refuses a list that went stale with a plain 409', async () => {
  const f = fixture();
  const call = client(f);
  let d = add(f.db, f.item, await call('GET', ''), batchOf(2));
  d = commandEditorDraft(f.db, f.item.id, d.rev, nthCommand(2));
  const listed = (await call('GET', '')).rev;
  assert.equal((await call('GET', `/history/1?rev=${listed}`)).type, 'captions.set');
  const other = commandEditorDraft(f.db, f.item.id, undoEditorDraft(f.db, f.item.id, listed).rev, nthCommand(3)); // another window: undo, then a different command
  assert.equal((await call('GET', '/history/1')).type, 'sfx.set', 'without ?rev= the route answers as before');
  await assert.rejects(call('GET', `/history/1?rev=${listed}`), (e) => e.status === 409 && e.message === 'This draft changed in another window' && /Reload/.test(e.hint));
  const current = await call('GET', `/history/1?rev=${other.rev}`);
  assert.deepEqual([current.type, current.rev], ['sfx.set', other.rev]);
  await assert.rejects(call('GET', '/history/9?rev=0'), (e) => e.status === 409, 'a wrong revision is told before a missing step');
});

test('?rev= must be a whole number: anything else is a plain 422 and reads nothing', async () => {
  const f = fixture();
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), batchOf(2));
  for (const bad of ['', 'abc', '-1', '1.5', '1e1', '0x1', '12345678901', '%20', '1,2']) {
    await assert.rejects(call('GET', `/history/0?rev=${bad}`), (e) => e.status === 422 && /revision/.test(e.message), `rev=${JSON.stringify(bad)}`);
  }
});

test('reading a step is a plain read: it opens no write transaction and works while another connection holds the write lock', async () => {
  const f = fixture();
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), batchOf(2));
  const tx = f.db.tx;
  let opened = 0;
  f.db.tx = (fn) => { opened += 1; return tx(fn); };
  try { await call('GET', '/history/0'); } finally { f.db.tx = tx; }
  assert.equal(opened, 0);
  const second = openDatabase(f.db.get('PRAGMA database_list').file);
  try {
    second.raw.exec('BEGIN IMMEDIATE');
    const t0 = Date.now();
    assert.equal((await call('GET', '/history/0')).summary.total, 2);
    assert.ok(Date.now() - t0 < 2000, 'it did not wait for the lock');
  } finally { second.raw.exec('ROLLBACK'); second.close(); }
});

test('the step detail is read-only and works on a stale draft (a newer saved version exists)', async () => {
  const f = fixture();
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), batchOf(2));
  addVersion(f.db, f.item.id, { ...currentVersion(f.db, f.item.id).package, cardStyle: 'pink' }, { createdBy: 'test' });
  const before = rawRow(f.db, f.item.id);
  const detail = await call('GET', '/history/0');
  assert.equal(detail.summary.total, 2);
  assert.deepEqual(rawRow(f.db, f.item.id), before);
  assert.equal(countRows(f.db, 'jobs'), 0);
});

test('the diff gets the saved render\'s length and the take\'s words, so cuts show their words and timing shows seconds', async () => {
  const f = fixture();
  const words = [{ text: 'A', start: 0, end: 0.4 }, { text: 'word', start: 0.5, end: 0.9 }, { text: 'here', start: 1, end: 1.5 }];
  f.db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,content_id,created_at,meta_json) VALUES ('ast_take','take_video','t.mp4','t.mp4','h','user_upload','owned',?,?,?)", f.item.id, nowIso(), JSON.stringify({ takeLook: { seconds: 4 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words } }));
  const { renderId } = await fakeRenderAndQc(f.db, f.item.id, f.version.id);
  f.db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: ['p1', 'p2', 'p3', 'p4', 'p5'].map((sceneId, i) => ({ sceneId, start: i * 6, end: i * 6 + 6 })) }), renderId);
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), [{ type: 'take.exclude', takeId: 'ast_take', firstWord: 1, lastWord: 2 }, { type: 'pace.set', speed: 1.05 }]);
  const { summary } = await call('GET', '/history/0');
  const cut = summary.items.find((i) => i.kind === 'cut');
  assert.deepEqual(cut.words.map((w) => w.text), ['word', 'here']);
  const timing = summary.items.find((i) => i.kind === 'timing');
  assert.equal(timing.before.durationSeconds, 30, 'the render of the draft\'s base version gives the old length');
  assert.ok(timing.after.durationSeconds < 30);
});

test('a step after a point.remove still reads: the base version\'s render has a point the step no longer has, so its clock is left out', async () => {
  const f = fixture();
  const { renderId } = await fakeRenderAndQc(f.db, f.item.id, f.version.id);
  f.db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ scenes: ['p1', 'p2', 'p3', 'p4', 'p5'].map((sceneId, i) => ({ sceneId, start: i * 6, end: i * 6 + 6 })) }), renderId);
  const call = client(f);
  let d = await call('GET', '');
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'point.remove', sceneId: 'p3' });
  d = commandEditorDraft(f.db, f.item.id, d.rev, { type: 'pace.set', speed: 1.03 });
  d = add(f.db, f.item, d, [{ type: 'music.set', volumeDb: -30 }, { type: 'pace.set', speed: 1.04 }]);
  const first = await call('GET', '/history/0');
  assert.ok(first.summary.items.some((i) => i.oldRange), 'step 0 is made on the base project: its render still gives video time');
  for (const i of [1, 2]) {
    const detail = await call('GET', `/history/${i}`);
    assert.equal(detail.index, i);
    assert.ok(detail.summary.total >= 1, `step ${i} reads`);
    assert.ok(detail.summary.items.every((x) => x.oldRange == null), `step ${i}: no video time without a render that fits`);
  }
});

test('a damaged render record gives a smaller diff context, never an error', async () => {
  const f = fixture();
  const { renderId } = await fakeRenderAndQc(f.db, f.item.id, f.version.id);
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), [{ type: 'pace.set', speed: 1.02 }]);
  const damaged = ['null', '[]', '"x"', '{"scenes":"p1"}', '{"scenes":[null,{"sceneId":5,"start":0,"end":3},{"sceneId":"p1","start":4,"end":2},{"sceneId":"p1","start":-1,"end":2},{"sceneId":"p2","start":0,"end":99999}]}', 'not json'];
  for (const timings of damaged) {
    f.db.run('UPDATE renders SET timings_json = ? WHERE id = ?', timings, renderId);
    const { summary } = await call('GET', '/history/0');
    assert.equal(summary.items[0].kind, 'timing', timings);
    assert.equal(summary.items[0].before.durationSeconds, 30, 'the render length still counts');
  }
  f.db.run('UPDATE renders SET timings_json = NULL, duration_s = NULL WHERE id = ?', renderId);
  assert.equal((await call('GET', '/history/0')).summary.items[0].before.durationSeconds, null);
});

test('a render of another version is never used for the clock', async () => {
  const f = fixture();
  const call = client(f);
  add(f.db, f.item, await call('GET', ''), [{ type: 'pace.set', speed: 1.02 }]);
  const newer = addVersion(f.db, f.item.id, { ...f.version.package, cardStyle: 'blue' }, { createdBy: 'test' });
  await fakeRenderAndQc(f.db, f.item.id, newer.id);
  const { summary } = await call('GET', '/history/0');
  assert.equal(summary.items[0].kind, 'timing');
  assert.equal(summary.items[0].before.durationSeconds, null, 'the draft\'s base version has no render, so no old length');
});

test('no migration: the edit_drafts table keeps its eight columns, no history table appears, the latest migration is 42 (ai_picks, line_looks, catch_up_offers, voice_words, the freeze indexes, word_fixes, the new screens, AI failure reasons)', () => {
  const { db } = fixture();
  assert.deepEqual(db.all("PRAGMA table_info('edit_drafts')").map((c) => c.name), ['content_id', 'base_version_id', 'rev', 'project_json', 'base_json', 'commands_json', 'cursor', 'updated_at']);
  // 1 Dec: raised to 31 on purpose — the riso series Phase 1 adds riso_episodes / riso_steps (src/db/migrations.js v31)
  // 4 Dec: raised to 32 on purpose — riso Phase 6 adds riso_voice_runs (v32)
  // 9 Dec: raised to 33 on purpose — v3 step 0 adds tool_calls telemetry (v33)
  // 10 Dec: raised to 35 on purpose — v5 P1B adds ai_picks (v34) and line_looks (v35)
  // 14 Dec: raised to 36 on purpose — W0.4 adds catch_up_offers (v36)
  // 14 Dec: raised to 37 on purpose — W0.3 adds voice_words (v37)
  // 15 Dec: raised to 38 on purpose — W1.1 adds six indexes (v38)
  // 28 Dec: raised to 40 on purpose — the words he corrected (word_fixes, v40)
  // 29 Dec: raised to 41 on purpose — the new screens are the default (v41, data only)
  // 31 Dec: raised to 42 on purpose — why an AI call failed (two columns of tool_calls, v42)
  assert.equal(migrations.at(-1).version, 42, 'phase P2 adds no migration; raise this number only when a later phase adds one on purpose');
  assert.equal(db.get('SELECT MAX(version) AS v FROM schema_migrations').v, 42);
  const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name);
  assert.deepEqual(tables.filter((n) => /edit_hist|edit_batch|edit_log|edit_proposal/.test(n)), []);
});

test('one editor read with a full 60-entry history stays cheap (the list does no per-entry diff work)', async () => {
  const f = fixture();
  const call = client(f);
  let d = await call('GET', '');
  for (let i = 0; i < 60; i += 1) d = add(f.db, f.item, d, batchOf(6, i * 6));
  assert.equal(JSON.parse(rawRow(f.db, f.item.id).commands_json).length, 60);
  await call('GET', '');
  const t0 = process.hrtime.bigint();
  const read = await call('GET', '');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`edit-history: GET /editor with 60 entries (60 batches of 6) took ${ms.toFixed(1)} ms; commands_json ${rawRow(f.db, f.item.id).commands_json.length} bytes`);
  assert.equal(read.history.length, 60);
  assert.ok(read.history.every((h) => h.commandKinds.length === 6));
  assert.ok(ms < 250, `${ms} ms`);
});
