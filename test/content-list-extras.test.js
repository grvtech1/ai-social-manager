// v2 Videos fix (9 Nov): GET /api/content gives each video its picture, so the Videos list can show the real cover (the owner could not
// see his videos). listExtras(db, items, dataDir) adds: coverUrl = the /files/ address of the cover of the LATEST finished render of the
// CURRENT version (the same render the video page shows), only when that file is on disk inside the data folder; renderedAt = when that
// render was made; topic = the title of the topic the video came from. Two queries for the whole list, whatever its length.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/content-list-extras.test.js
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from '../src/config.js';
import { listContent } from '../src/content/store.js';
import { listExtras } from '../src/web/content-list.js';

const T0 = Date.parse('2026-11-01T10:00:00.000Z');
const at = (h) => new Date(T0 + h * 3_600_000).toISOString();

function seed() {
  const db = freshDb('list-extras');
  db.run("INSERT INTO topics (id, title, pillar, kind, origin, created_at, updated_at) VALUES ('tp1', 'Hackers disrupt refrigeration systems', 'news', 'news', 'manual', ?, ?)", at(0), at(0));
  const item = (id, version, { topic = null, h = 0 } = {}) => {
    db.run("INSERT INTO content_items (id, topic_id, title, language, state, current_version_id, created_at, updated_at) VALUES (?, ?, ?, 'en', 'approved', NULL, ?, ?)", id, topic, `Title ${id}`, at(h), at(h));
    if (version) {
      db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, '{}', ?, 'ai', ?)", version, id, Number(version.slice(-1)) || 1, `h-${version}`, at(h));
      db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', version, id);
    }
  };
  const file = (rel) => { const f = path.join(paths.media, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'png'); return f; };
  const render = (id, content, version, status, cover, h) => db.run('INSERT INTO renders (id, content_id, version_id, status, cover_path, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, content, version, status, cover, at(h));
  item('c1', 'v1-1'); render('r1a', 'c1', 'v1-1', 'succeeded', file('c1/r1a/cover.png'), 1); render('r1b', 'c1', 'v1-1', 'succeeded', file('c1/r1b/covers/run 1/cover-1A.png'), 2);
  item('c2', 'v2-1'); render('r2a', 'c2', 'v2-1', 'succeeded', file('c2/r2a/cover.png'), 1); render('r2p', 'c2', 'v2-1', 'preview', file('c2/r2p/cover.png'), 5);
  item('c3', 'v3-1'); render('r3', 'c3', 'v3-1', 'succeeded', path.join(paths.media, 'c3', 'gone', 'cover.png'), 3);
  item('c4', 'v4-1'); item('c4b', null); render('r4', 'c4', 'v4-0', 'succeeded', file('c4/old/cover.png'), 1); // a render of an older version
  const outside = path.join(os.tmpdir(), `asm-outside-${process.pid}.png`);
  fs.writeFileSync(outside, 'png');
  item('c5', 'v5-1'); render('r5', 'c5', 'v5-1', 'succeeded', outside, 1);
  item('c6', null, { topic: 'tp1' });
  item('c7', 'v7-1'); render('r7', 'c7', 'v7-1', 'succeeded', null, 4); // finished, but no cover was made
  return { db, cleanup: () => fs.rmSync(outside, { force: true }) };
}

test('listExtras: the cover of the latest finished render of the current version, as a /files/ address, and when it was made', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const byId = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c1.coverUrl, '/files/media/c1/r1b/covers/run%201/cover-1A.png', 'the newer render wins; every part of the path is encoded');
  assert.equal(byId.c1.renderedAt, at(2));
  assert.equal(byId.c2.coverUrl, '/files/media/c2/r2a/cover.png', 'a preview render is never the picture of the video');
  assert.equal(byId.c2.renderedAt, at(1));
});

test('listExtras: no picture when the file is gone, outside the data folder, of another version, or never made (the row shows a placeholder)', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const byId = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c3.coverUrl, null, 'the file is not on disk');
  assert.equal(byId.c3.renderedAt, at(3), 'the render still says when the video was made');
  assert.deepEqual([byId.c4.coverUrl, byId.c4.renderedAt], [null, null], 'a render of an older version is not this video');
  assert.equal(byId.c5.coverUrl, null, 'a file outside the data folder is never served');
  assert.deepEqual([byId.c7.coverUrl, byId.c7.renderedAt], [null, at(4)]);
  assert.deepEqual([byId.c4b.coverUrl, byId.c4b.renderedAt], [null, null], 'no version yet');
});

test('listExtras: the topic title when the video came from a topic, and every field of the row is kept', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const items = listContent(db);
  const out = listExtras(db, items, paths.data);
  const c6 = out.find((i) => i.id === 'c6');
  assert.equal(c6.topic, 'Hackers disrupt refrigeration systems');
  assert.equal(out.find((i) => i.id === 'c1').topic, null);
  for (const [i, row] of out.entries()) {
    const { coverUrl, frameUrl, renderedAt, topic, approvalId, editable, fromRecording, cloudRender, planWaits, editWaits, soundWaits, noWords, hears, hearsBeside, setAsideAt, loose, ...rest } = row;
    assert.deepEqual(rest, items[i], 'the original row, unchanged, in the same order');
  }
  assert.notEqual(out, items, 'a new array; the rows given are not edited');
  assert.equal(Object.hasOwn(items[0], 'coverUrl'), false);
});

test('listExtras: editable = the Edit screen can open it (current version from his recording, or split into lines)', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const pkg = (id, value) => db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(value), id);
  pkg('v1-1', { generation: { method: 'manual', provider: 'recording' }, takePlan: { engine: 'points' } });
  pkg('v2-1', { generation: { method: 'ai', provider: 'openai' }, takePlan: { engine: 'lines', lines: [] } });
  pkg('v3-1', { generation: { method: 'ai', provider: 'recording' } });
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES ('v4-0', 'c4', 0, ?, 'h-v4-0', 'ai', ?)", JSON.stringify({ generation: { method: 'manual', provider: 'recording' } }), at(0));
  const byId = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c1.editable, true, 'his recording');
  assert.equal(byId.c2.editable, true, 'a lines video');
  assert.equal(byId.c3.editable, false, 'not a manual recording');
  assert.equal(byId.c4.editable, false, 'only the current version counts');
  assert.equal(byId.c4b.editable, false, 'no version yet');
  assert.equal(byId.c5.editable, false, 'an empty package');
  db.run("UPDATE content_versions SET package_json = '{not json' WHERE id = 'v5-1'");
  assert.equal(listExtras(db, listContent(db), paths.data).find((i) => i.id === 'c5').editable, false, 'a damaged package: not editable, no error');
});

test('listExtras: fromRecording = the current version starts from his recording (a lines video from a script is editable but is not one)', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const pkg = (id, value) => db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(value), id);
  pkg('v1-1', { generation: { method: 'manual', provider: 'recording' }, takePlan: { engine: 'points' } });
  pkg('v2-1', { generation: { method: 'ai', provider: 'openai' }, takePlan: { engine: 'lines', lines: [] } });
  pkg('v3-1', { generation: { method: 'ai', provider: 'recording' } });
  const byId = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c1.fromRecording, true, 'his recording');
  assert.equal(byId.c2.fromRecording, false, 'a lines video from a script');
  assert.equal(byId.c3.fromRecording, false, 'not a manual recording');
  assert.equal(byId.c4b.fromRecording, false, 'no version yet');
  assert.equal(byId.c5.fromRecording, false, 'an empty package');
  db.run("UPDATE content_versions SET package_json = '{not json' WHERE id = 'v1-1'");
  assert.equal(listExtras(db, listContent(db), paths.data).find((i) => i.id === 'c1').fromRecording, false, 'a damaged package: no error');
});

test('listExtras: four queries for the whole list, and none for an empty one', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const items = listContent(db);
  let calls = 0;
  const counting = { ...db, all: (...args) => { calls += 1; return db.all(...args); }, get: (...args) => { calls += 1; return db.get(...args); } };
  listExtras(counting, items, paths.data);
  // release 11: one more, for the stills of the takes of every video with no cover (one query whatever the length of the list)
  // and one for the changes that wait in Edit (one query over the drafts)
  // 31 Dec: one more, for what is set aside and what stands on each unfinished piece (one query for the whole list)
  assert.ok(calls <= 9, `${calls} queries`);
  calls = 0;
  assert.deepEqual(listExtras(counting, [], paths.data), []);
  assert.equal(calls, 0);
});

test('listExtras: approvalId is the newest approval of the video that is not revoked (the one a publish or retry is bound to), else null', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const approve = (id, content, version, h, { revoked = false, decision = 'approved' } = {}) => db.run(
    "INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at, revoked_at) VALUES (?, ?, ?, 'h', ?, 'owner', ?, ?)", id, content, version, decision, at(h), revoked ? at(h + 1) : null);
  approve('a-old', 'c1', 'v1-1', 1, { revoked: true });
  approve('a-new', 'c1', 'v1-1', 3);
  approve('a-rej', 'c1', 'v1-1', 5, { decision: 'rejected' });
  approve('a-gone', 'c2', 'v2-1', 2, { revoked: true });
  const byId = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c1.approvalId, 'a-new', 'a revoked or rejected row is never the approval');
  assert.equal(byId.c2.approvalId, null, 'only a revoked approval: none');
  assert.equal(byId.c3.approvalId, null, 'never approved');
});

test('GET /api/content sends the rows through listExtras (the one change to the route)', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'web', 'api-content.js'), 'utf8');
  const route = src.slice(src.indexOf("router.get('/api/content',"), src.indexOf("router.get('/api/content/:id',"));
  assert.match(route, /listContent\(db, \{ state \}\)/);
  assert.match(route, /listExtras\(db, state \? rows : withAside\(db, rows\), paths\.data\)/);
});

test('cloudRender: a video in an unfinished cloud batch is queued or running; a finished batch or none says null', () => {
  const { db, cleanup } = seed();
  const batch = (id, status, ids) => db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES (?, 'kaggle', ?, ?, ?, ?)", id, status, JSON.stringify(ids), at(1), at(1));
  batch('b1', 'collecting', ['c1']); batch('b2', 'running', ['c2']); batch('b3', 'done', ['c3']); batch('b4', 'failed', ['c3']); batch('b5', 'collecting', ['c2']);
  const by = new Map(listExtras(db, listContent(db, {}), paths.data).map((i) => [i.id, i.cloudRender]));
  assert.deepEqual([by.get('c1'), by.get('c2'), by.get('c3')], ['queued', 'running', null]);
  cleanup();
});

test('listExtras: planWaits is true only for a scripted AI-voice video whose made picture plan is not approved', (t) => {
  const db = freshDb('list-extras-plan');
  t.after(() => db.close());
  const item = (id, state, pkg) => {
    db.run("INSERT INTO content_items (id, title, language, state, current_version_id, created_at, updated_at) VALUES (?, ?, 'en', ?, NULL, ?, ?)", id, id, state, at(0), at(0));
    db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, 'ai', ?)", `v_${id}`, id, JSON.stringify(pkg), `h_${id}`, at(0));
    db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', `v_${id}`, id);
  };
  const plan = (approvedAt) => ({ fullAi: { voice: 'x' }, scenes: [], storyboard: { approvedAt } });
  item('waits', 'scripted', plan(null));
  item('approved', 'scripted', plan(at(1)));
  item('nofullai', 'scripted', { scenes: [], storyboard: { approvedAt: null } });
  item('noplan', 'scripted', { fullAi: { voice: 'x' }, scenes: [] });
  item('later', 'approved', plan(null));
  item('ownvoice', 'scripted', plan(null));
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, created_at) VALUES ('ast_n', 'audio_narration', 'n.wav', 'n.wav', 'own', 'own', 'ownvoice', ?)", at(0));
  const out = Object.fromEntries(listExtras(db, listContent(db), paths.data).map((r) => [r.id, r.planWaits]));
  assert.deepEqual(out, { waits: true, approved: false, nofullai: false, noplan: false, later: false, ownvoice: false });
});

test('listExtras: a video without a cover shows its newest measured take; the record of an older take is not opened, and a damaged one is no still', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const take = (id, content, h, meta) => db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'upload', 'own', ?, ?, ?)", id, `${id}.webm`, content, at(h), meta);
  const seconds = (n) => JSON.stringify({ takeLook: { seconds: n } });
  take('ast_old', 'c4', 1, seconds(9)); take('ast_new', 'c4', 2, seconds(12)); take('ast_bare', 'c4', 3, '{}'); take('ast_bad', 'c4', 4, '{"takeLook":');
  take('ast_other', 'c5', 1, seconds(0));
  const opened = [];
  const spy = { all: (sql, ...args) => db.all(sql, ...args), get: (sql, ...args) => { if (sql.includes('takeLook')) opened.push(args[0]); return db.get(sql, ...args); } };
  const byId = Object.fromEntries(listExtras(spy, listContent(db), paths.data).map((i) => [i.id, i]));
  assert.equal(byId.c4.frameUrl, '/api/takes/ast_new/frame?t=0');
  assert.equal(byId.c5.frameUrl, null, 'a take with no length has no still');
  assert.equal(byId.c1.frameUrl, null, 'its cover is there');
  assert.deepEqual(opened.filter((id) => id !== 'ast_other'), ['ast_bad', 'ast_bare', 'ast_new'], 'the older take is never opened: a record can be 100 KB');
});

test('listExtras: the record of a take is opened once, and again only when it has changed', (t) => {
  const { db, cleanup } = seed();
  t.after(cleanup);
  const put = (n) => JSON.stringify({ takeLook: { seconds: n } });
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, content_id, created_at, meta_json) VALUES ('ast_t', 'take_video', 't.webm', 'upload', 'own', 'c4', ?, '{}')", at(1));
  let opened = 0;
  const spy = { all: (sql, ...args) => db.all(sql, ...args), get: (sql, ...args) => { if (sql.includes('takeLook')) opened += 1; return db.get(sql, ...args); } };
  const still = () => listExtras(spy, listContent(db), paths.data).find((i) => i.id === 'c4').frameUrl;
  assert.equal(still(), null);
  assert.equal(still(), null);
  assert.equal(opened, 1);
  db.run("UPDATE assets SET meta_json = ? WHERE id = 'ast_t'", put(12));
  assert.equal(still(), '/api/takes/ast_t/frame?t=0', 'measured since');
  assert.equal(still(), '/api/takes/ast_t/frame?t=0');
  assert.equal(opened, 2);
});
