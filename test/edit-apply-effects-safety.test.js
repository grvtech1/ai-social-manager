// R5 P6: the hook inside addVersion never fails a version, never leaves an orphan row, never runs twice, never touches baked reels.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion } from '../src/content/store.js';
import { planEffectsCarry, saveEffectsCarry } from '../src/moves/carry-store.js';
import { countRows, fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const A = moveAt('mv_a', 'Point 3 begins', 18);
const audits = (db, action) => db.all('SELECT details_json FROM audit_log WHERE action = ?', action).map((r) => JSON.parse(r.details_json));
const noteOf = (db, id) => db.get('SELECT change_note FROM content_versions WHERE id = ?', id).change_note;

/** The same database with one of its calls made to fail (statements and tx still run on the real one). */
function failing(db, { get = () => false, run = () => false, audit = () => false }) {
  return new Proxy(db, {
    get(target, key) {
      if (key === 'get') return (sql, ...p) => { if (get(sql)) throw new Error('injected read failure'); return target.get(sql, ...p); };
      if (key === 'run') return (sql, ...p) => { if (run(sql)) throw new Error('injected write failure'); return target.run(sql, ...p); };
      if (key === 'audit') return (actor, action, ...rest) => { if (audit(action)) throw new Error('injected audit failure'); return target.audit(actor, action, ...rest); };
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

test('a corrupt saved timeline never blocks the version: it is copied as it is, as a draft, with a plain note and an audit row', () => {
  const f = fixture();
  f.db.run("INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES ('mvt_x', ?, ?, 'approved', 'baseline', '{not json', '[]', 'a', 'a')", f.item.id, f.version.id);
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner', note: 'Style' });
  assert.equal(v2.version_no, 2);
  const row = f.db.get('SELECT * FROM move_timelines WHERE version_id = ?', v2.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.moves_json, '{not json');
  assert.equal(noteOf(f.db, v2.id), 'Style — effects need a re-check');
  const [audit] = audits(f.db, 'moves.carry');
  assert.equal(audit.versionId, v2.id);
  assert.match(audit.failure, /timeline/i);
});

test('any error while working out the carry (here a failed read) still makes the version, the draft copy and the audit row', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const broken = failing(f.db, { get: (sql) => /SELECT package_json FROM content_versions/.test(sql) });
  const v2 = addVersion(broken, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(v2.version_no, 2);
  const row = timelineOf(f.db, v2.id);
  assert.equal(row.status, 'draft');
  assert.deepEqual(row.moves.map((m) => m.uid), ['mv_a']);
  assert.equal(noteOf(f.db, v2.id), 'Effects need a re-check', 'no note of his own: the re-check line stands alone');
  assert.match(audits(f.db, 'moves.carry')[0].failure, /injected read failure/);
});

test('a failing read of the saved timeline itself still makes the version, with the note and the audit row', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const broken = failing(f.db, { get: (sql) => /FROM move_timelines/.test(sql) });
  const v2 = addVersion(broken, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(v2.version_no, 2);
  assert.equal(timelineOf(f.db, v2.id), null, 'nothing could be copied');
  assert.match(noteOf(f.db, v2.id), /effects need a re-check/i);
  assert.match(audits(f.db, 'moves.carry')[0].failure, /injected read failure/);
});

test('a failing write of the effects row still makes the version and leaves the failure in the audit log', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const broken = failing(f.db, { run: (sql) => /INSERT INTO move_timelines/.test(sql) });
  const v2 = addVersion(broken, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(v2.version_no, 2);
  assert.equal(timelineOf(f.db, v2.id), null);
  assert.equal(noteOf(f.db, v2.id), 'Effects need a re-check', 'the effects are not there, and the version says so');
  assert.match(audits(f.db, 'moves.carry')[0].failure, /injected write failure/);
});

test('a log that cannot be written for the carry does not stop the version or its effects row', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const broken = failing(f.db, { audit: (action) => action === 'moves.carry' });
  const v2 = addVersion(broken, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, v2.id).status, 'approved');
  assert.equal(audits(f.db, 'content.version').length, 2);
});

test('a later failure in the same transaction leaves no orphan timeline row, no version and no audit line', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const broken = failing(f.db, { audit: (action) => action === 'content.version' });
  assert.throws(() => addVersion(broken, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' }), /injected audit failure/);
  assert.equal(countRows(f.db, 'move_timelines'), 1);
  assert.equal(countRows(f.db, 'content_versions'), 1);
  assert.equal(audits(f.db, 'moves.carry').length, 0);
});

test('saving the carry twice for one version writes one row and one audit line', () => {
  const f = fixture();
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const next = { ...f.pkg, cardStyle: 'neo' };
  const v2 = addVersion(f.db, f.item.id, next, { createdBy: 'owner' });
  const again = planEffectsCarry(f.db, { contentId: f.item.id, previousId: f.version.id, restoredFromId: null, nextPackage: next, createdBy: 'owner' });
  assert.equal(saveEffectsCarry(f.db, again, { contentId: f.item.id, versionId: v2.id, actor: 'owner' }), false);
  assert.equal(countRows(f.db, 'move_timelines'), 2);
  assert.equal(audits(f.db, 'moves.carry').length, 1);
});

test('baked versions (import, reels.render) have no app effects: nothing is carried and no row is made', () => {
  for (const createdBy of ['import', 'reels.render']) {
    const f = fixture();
    putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
    const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy, note: 'Baked' });
    assert.equal(timelineOf(f.db, v2.id), null, createdBy);
    assert.equal(countRows(f.db, 'move_timelines'), 1, createdBy);
    assert.equal(noteOf(f.db, v2.id), 'Baked');
    assert.equal(audits(f.db, 'moves.carry').length, 0);
  }
});

test('the version approval is still revoked by the new version: only the effects approval travels', () => {
  const f = fixture();
  f.db.run("UPDATE content_items SET approved_version_id = ?, state = 'approved' WHERE id = ?", f.version.id, f.item.id);
  putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [A] });
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  assert.equal(f.db.get('SELECT approved_version_id FROM content_items WHERE id = ?', f.item.id).approved_version_id, null);
  assert.equal(timelineOf(f.db, v2.id).status, 'approved');
});

test('a database without the effects table is left alone (no note, no audit)', () => {
  const f = fixture();
  f.db.run('DROP TABLE move_timelines');
  const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner', note: 'Plain' });
  assert.equal(noteOf(f.db, v2.id), 'Plain');
  assert.equal(audits(f.db, 'moves.carry').length, 0);
});
