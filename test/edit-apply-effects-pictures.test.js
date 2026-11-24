// R5 final review, finding 1, through addVersion: approved effects follow a new version only while the pictures are the same.
// The old chat ("point 3 full screen"), the Storyboard ("cutaway") and the Studio all make versions without R5 involved.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion } from '../src/content/store.js';
import { previewEffectsCarry } from '../src/moves/carry-store.js';
import { fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const POINT_3 = moveAt('mv_a', 'Point 3 begins', 18);
const NOTE = /effects need a re-check: the pictures changed$/i;
const FACE = { mode: 'camera', assetId: 'ast_cam', focusY: 0.4, layout: 'face' };
const withScene = (pkg, i, extra) => ({ ...pkg, scenes: pkg.scenes.map((s, n) => (n === i ? { ...s, ...extra } : s)) });
const noteOf = (db, versionId) => db.get('SELECT change_note FROM content_versions WHERE id = ?', versionId).change_note;

/** A video in face layout whose effects were approved on its latest version. */
function approvedOnFace() {
  const f = fixture();
  const face = addVersion(f.db, f.item.id, { ...f.pkg, presenter: FACE }, { createdBy: 'owner' });
  putTimeline(f.db, f.item.id, face.id, { status: 'approved', moves: [POINT_3] });
  return { ...f, face, pkg: face.package };
}

test('face to cutaway on one point (the old chat or the Storyboard): a draft that says the pictures changed', () => {
  const f = approvedOnFace();
  const v = addVersion(f.db, f.item.id, withScene(f.pkg, 2, { shot: 'cutaway' }), { createdBy: 'owner' });
  const row = timelineOf(f.db, v.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.checks[0].reason, 'pictures_changed');
  assert.deepEqual(row.moves.map((m) => [m.uid, m.anchor.wordIdx]), [['mv_a', 18]], 'the effect itself is kept as it was');
  assert.equal(noteOf(f.db, v.id), 'Effects need a re-check: the pictures changed');
  assert.equal(timelineOf(f.db, f.face.id).status, 'approved', 'the old version keeps its own approval');
  const audit = f.db.all("SELECT details_json FROM audit_log WHERE action = 'moves.carry' ORDER BY rowid DESC LIMIT 1").map((r) => JSON.parse(r.details_json));
  assert.deepEqual(audit.map((a) => [a.status, a.versionId]), [['draft', v.id]]);
});

test('a note of the caller comes first: "<note> - effects need a re-check: the pictures changed"', () => {
  const f = approvedOnFace();
  const v = addVersion(f.db, f.item.id, withScene(f.pkg, 2, { layout: 'split' }), { createdBy: 'owner', note: 'Point 3 shown half screen' });
  assert.match(noteOf(f.db, v.id), /^Point 3 shown half screen — effects need a re-check: the pictures changed$/);
});

test('footage added to a point, a card removed, or the presenter layout changed: each is a draft with the same reason', () => {
  const f = approvedOnFace();
  const withCard = addVersion(f.db, f.item.id, withScene(f.pkg, 1, { visual: { type: 'prompt', label: 'L', text: 'T' } }), { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, withCard.id).checks[0].reason, 'pictures_changed', 'a card added over his face');
  const noCard = addVersion(f.db, f.item.id, withScene(withCard.package, 1, { visual: { type: 'title', headline: 'H' } }), { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, noCard.id).checks[0].reason, 'pictures_changed', 'a card removed');
  const footage = addVersion(f.db, f.item.id, withScene(noCard.package, 3, { broll: { kind: 'stock', assetId: 'ast_s1' } }), { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, footage.id).checks[0].reason, 'pictures_changed', 'footage on a point');
  const split = addVersion(f.db, f.item.id, { ...footage.package, presenter: { ...FACE, layout: 'split' } }, { createdBy: 'owner' });
  assert.equal(timelineOf(f.db, split.id).checks[0].reason, 'pictures_changed', 'the presenter layout');
  for (const v of [withCard, noCard, footage, split]) assert.equal(timelineOf(f.db, v.id).status, 'draft');
});

test('only style changed: the effects stay approved and nothing says re-check', () => {
  const f = approvedOnFace();
  const v = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy: 'owner' });
  const row = timelineOf(f.db, v.id);
  assert.equal(row.status, 'approved');
  assert.equal(row.checks[0].reason, undefined);
  assert.doesNotMatch(noteOf(f.db, v.id) ?? '', /re-check/i);
});

test('a video made outside the app (a baked import) carries nothing, whatever changed', () => {
  const f = approvedOnFace();
  const before = f.db.get('SELECT COUNT(*) AS n FROM move_timelines').n;
  const v = addVersion(f.db, f.item.id, withScene(f.pkg, 2, { shot: 'cutaway' }), { createdBy: 'import' });
  assert.equal(timelineOf(f.db, v.id), null);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM move_timelines').n, before);
});

test('a restore: its own effects come back with the pictures they were made for; with none of its own the version before is a draft and is compared', () => {
  const f = approvedOnFace();
  addVersion(f.db, f.item.id, withScene(f.pkg, 2, { shot: 'cutaway' }), { createdBy: 'owner' });
  const back = addVersion(f.db, f.item.id, f.pkg, { createdBy: 'owner', restoredFrom: f.face.id });
  const own = timelineOf(f.db, back.id);
  assert.equal(own.status, 'approved', 'its own approved effects, for the very same pictures');
  assert.equal(own.checks[0].reason, undefined, 'the restored version has the same pictures as its own row');
  assert.equal(own.checks[0].fromVersionId, f.face.id);
  const first = addVersion(f.db, f.item.id, f.version.package, { createdBy: 'owner', restoredFrom: f.version.id });
  const row = timelineOf(f.db, first.id);
  assert.equal(row.status, 'draft');
  assert.equal(row.checks[0].fromVersionId, back.id, 'the first version never had effects: the version before is carried');
  assert.equal(row.checks[0].reason, 'pictures_changed', 'and its pictures (no presenter) differ from the version before');
});

test('the preview of an edit says re-check for a picture change and not for a style change', () => {
  const f = approvedOnFace();
  assert.equal(previewEffectsCarry(f.db, f.item.id, withScene(f.pkg, 2, { shot: 'cutaway' })).recheck, true);
  assert.equal(previewEffectsCarry(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }).recheck, false);
});
