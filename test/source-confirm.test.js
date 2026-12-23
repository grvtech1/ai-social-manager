// "Page still says this" on the video (18 Oct 2026): a source the re-check flagged is cleared where it blocks the video,
// with a note and an audit entry, and the quality checks run again; only a flag he may clear, never on a video going out.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { confirmSource, sourceChecks } from '../src/content/source-confirm.js';

let pages = 0;
function videoCiting(db, { status = 'changed', excerpt = 'Ray-Ban Meta (Gen 3) Starting at ₹44,300.' } = {}) {
  pages += 1;
  const item = { url: `https://www.meta.com/in/ai-glasses/ray-ban-meta/?v=${pages}`, title: 'Ray-Ban Meta (Gen 3)', publisher: 'Meta India store', trust_tier: 'primary', summary: '' };
  const ev = insertEvidence(db, item, heuristicExtract(item));
  db.run("UPDATE evidence SET status = ?, excerpt = ?, check_note = 'Page changed since it was captured: the page text is largely different — review the claims' WHERE id = ?", status, excerpt, ev.id);
  const content = createContentItem(db, { title: 'Ray-Ban', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settingsFor(db));
  const sources = base.sources.map((s, i) => (i === 0 ? { ...s, evidenceId: ev.id } : s));
  addVersion(db, content.id, { ...base, sources }, { createdBy: 'test' });
  return { contentId: content.id, evidenceId: ev.id, sourceId: sources[0].id };
}

test('sourceChecks: each source with its last re-check, how much page text is saved, and whether he may clear it', () => {
  const db = freshDb();
  const { contentId, sourceId } = videoCiting(db);
  const pkg = JSON.parse(db.get('SELECT v.package_json FROM content_versions v JOIN content_items i ON i.current_version_id = v.id WHERE i.id = ?', contentId).package_json);
  const checks = sourceChecks(db, pkg);
  const first = checks.find((c) => c.sourceId === sourceId);
  assert.equal(first.status, 'changed');
  assert.equal(first.text, 'full');
  assert.equal(first.confirmable, true);
  assert.match(first.note, /largely different/);
  assert.equal(first.excerpt, undefined, 'the page text stays on the server');
  assert.ok(checks.filter((c) => c.sourceId !== sourceId).every((c) => c.status === null && !c.confirmable), 'a source with no captured page has nothing to confirm');
  db.close();
});

test('confirmSource: the flag is cleared with a note and an audit entry, and the quality checks run again', () => {
  const db = freshDb();
  const { contentId, evidenceId, sourceId } = videoCiting(db);
  const r = confirmSource(db, contentId, sourceId);
  assert.equal(r.source.status, 'active');
  const ev = db.get('SELECT status, check_note FROM evidence WHERE id = ?', evidenceId);
  assert.equal(ev.status, 'active');
  assert.match(ev.check_note, /You confirmed on \d{4}-\d{2}-\d{2} that the page still says what this video cites/);
  assert.equal(db.get("SELECT type FROM jobs WHERE id = ?", r.job.id).type, 'content.qc');
  assert.ok(db.get("SELECT 1 AS x FROM audit_log WHERE action = 'evidence.confirm' AND target = ?", evidenceId), 'audited');
  db.close();
});

test('confirmSource refuses a source not flagged, a page that is gone, and a video already going out', () => {
  const db = freshDb();
  const active = videoCiting(db, { status: 'active' });
  assert.throws(() => confirmSource(db, active.contentId, active.sourceId), /not flagged/);
  const gone = videoCiting(db, { status: 'retracted' });
  assert.throws(() => confirmSource(db, gone.contentId, gone.sourceId), /page is gone/);
  const out = videoCiting(db);
  db.run("UPDATE content_items SET state = 'uploading' WHERE id = ?", out.contentId);
  assert.throws(() => confirmSource(db, out.contentId, out.sourceId), /already going out/);
  assert.throws(() => confirmSource(db, out.contentId, 's9'), /no captured page|already going out/);
  db.close();
});

test('confirmSource: another version than the one he read is a conflict and clears nothing; a caller that names none still works', () => {
  const db = freshDb();
  const { contentId, evidenceId, sourceId } = videoCiting(db);
  assert.throws(() => confirmSource(db, contentId, sourceId, { expectedVersionId: 'v_old' }), (err) => err.code === 'version_stale' && err.status === 409);
  assert.equal(db.get('SELECT status FROM evidence WHERE id = ?', evidenceId).status, 'changed');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.qc'").n, 0);
  const now = db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId).id;
  assert.equal(confirmSource(db, contentId, sourceId, { expectedVersionId: now }).source.status, 'active');
  db.close();
});
