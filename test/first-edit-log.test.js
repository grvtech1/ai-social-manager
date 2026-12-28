// Counting what became of the first edit (src/content/first-edit-log.js) and its address. Made-up talk only.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { differenceOf, firstEditReport, logHeard } from '../src/content/first-edit-log.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { firstPackage } from './v5-edit-first-fixture.js';

const PKG = firstPackage();
const marks = (ask) => PKG.takePlan.marks.filter((m) => m.ask === ask).map((m) => m.lineId);
const after = (...commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, {}).project.package, PKG);
const COUNTS = { kind: 'again', lines: 10, heard: 9, kept: 2, seconds: 21, ended: true };

test('what he put back, cut and kept is counted by reason, with nothing of his words', () => {
  const own = PKG.takePlan.lines.find((l) => l.status === 'kept' && !PKG.takePlan.marks.some((m) => m.lineId === l.id)).id;
  const now = after({ type: 'lines.decision', lineIds: [...marks('again').slice(0, 8), own], decision: 'drop' }, { type: 'lines.decision', lineIds: [PKG.takePlan.cuts.find((c) => c.why === 'broke').lineId], decision: null });
  const found = differenceOf(PKG.takePlan, now.takePlan);
  assert.deepEqual(found, { cuts: { again: { offered: 2, out: 2 }, broke: { offered: 1, out: 0 } }, asked: { again: { offered: 10, out: 8 }, side: { offered: 7, out: 0 }, fact: { offered: 1, out: 0 } }, otherLinesOut: 1 });
});

test('the report reads the version he was given and the one he approved', () => {
  const db = freshDb();
  const { id } = createContentItem(db, { title: 'Save your plants' });
  assert.equal(firstEditReport(db, id), null);
  addVersion(db, id, PKG, { createdBy: 'system' });
  logHeard(db, id, COUNTS);
  assert.deepEqual(firstEditReport(db, id), { heard: [COUNTS], approved: null });
  const mine = addVersion(db, id, after({ type: 'lines.decision', lineIds: marks('side'), decision: 'drop' }), { createdBy: 'owner' });
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, note, created_at) VALUES ('a1', ?, ?, 'h', 'approved', 'owner', '', '2026-12-27T00:00:00Z')", id, mine.id);
  assert.deepEqual(firstEditReport(db, id).approved.asked.side, { offered: 7, out: 7 });
});

test('the address takes counts and nothing else', async () => {
  const db = freshDb();
  const { id } = createContentItem(db, { title: 'Save your plants' });
  const router = createRouter();
  registerEditorFirst(router, { db });
  const post = async (body, video = id) => {
    const url = `/api/content/${video}/editor/first/heard`;
    const route = router.match('POST', url);
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url, headers: { 'content-type': 'application/json' } });
    const out = {};
    await route.handler(req, { writeHead(status) { out.status = status; return this; }, setHeader() {}, end(text) { out.body = JSON.parse(text); } }, route.params);
    return out;
  };
  assert.equal((await post(COUNTS)).body.data.counted, true);
  assert.equal((await post({ ...COUNTS, kind: 'unheard' })).body.data.counted, true);
  await assert.rejects(post({ ...COUNTS, text: 'a sentence' }), /not counts/);
  await assert.rejects(post(COUNTS, 'nobody'), /not found/i);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'editor.first.heard'").n, 2);
});
