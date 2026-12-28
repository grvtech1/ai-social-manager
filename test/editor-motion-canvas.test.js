import './helpers.js';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { getEditorDraft, commandEditorDraft } from '../src/content/edit-drafts.js';
import { editorMotionPreview, motionRgbaPng, registerEditorMotion } from '../src/web/api-editor-motion.js';
import { createRouter } from '../src/web/http.js';
import { pageFrameFor } from '../src/media/page-motion.js';
import { splitFrame } from '../src/media/slides.js';
import { createMotionCard } from '../src/media/motion-cards.js';
import { motionSpecFor, splitFrameOf } from '../src/media/render.js';
import { styleOfSettings, withCardStyle } from '../src/media/card-style.js';
import { nowIso } from '../src/core/util.js';
import { pointToMotionArea, motionAreaToPoint } from '../public/js/views/studio-motion-canvas.js';

function fixture({ presenter = 'none', order = 'faceTop', layout = 'face' } = {}) {
  const db = freshDb('motion-canvas');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } }, presenter: { cameraLayout: 'face' } });
  const item = createContentItem(db, { title: 'Motion draft', series: 'ai-in-30', pillar: 'tutorial' });
  const source = packageFromIdea(getIdea('token-basics'), settings);
  const sceneId = source.scenes[1].id;
  const scenes = source.scenes.map((s, i) => i === 1 ? { ...s, visual: { type: 'stat', value: '42', label: 'Useful count' }, broll: { kind: 'motion', motion: { type: 'big', value: '42' } }, ...(presenter !== 'none' ? { layout: 'split' } : {}) } : s);
  const pkg = { ...source, scenes, presenter: { mode: presenter, assetId: presenter === 'none' ? null : 'presenter_fixture', focusY: 0.4, layout, splitOrder: order } };
  const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const draft = getEditorDraft(db, item.id);
  return { db, settings, item, version, draft, sceneId };
}

test('card-local pointer mapping round trips within safe area, including a split card', () => {
  const image = { left: 25, top: 100, width: 540, height: 460 };
  const frame = { w: 1080, h: 920 }, area = { x: 80, y: 130, w: 840, h: 550 };
  for (const p of [{ x: 0, y: 0 }, { x: 0.5, y: 0.7 }, { x: 1, y: 1 }]) {
    const screen = motionAreaToPoint(p.x, p.y, image, frame, area);
    const mapped = pointToMotionArea(screen.x, screen.y, image, frame, area);
    assert.ok(Math.abs(mapped.x - p.x) < 1e-12);
    assert.ok(Math.abs(mapped.y - p.y) < 1e-12);
  }
  const centre = motionAreaToPoint(0.5, 0.5, image, frame, area);
  assert.notEqual(centre.x, image.left + image.width / 2, 'asymmetric safe margins must affect the guide centre');
  assert.deepEqual(pointToMotionArea(-1000, -1000, image, frame, area), { x: 0, y: 0 });
  assert.deepEqual(pointToMotionArea(10000, 10000, image, frame, area), { x: 1, y: 1 });
  assert.throws(() => pointToMotionArea(1, 2, { ...image, width: 0 }, frame, area), /geometry/);
});

test('full card geometry matches the existing renderer, without jobs or versions', () => {
  const { db, settings, item, draft, sceneId } = fixture();
  const result = editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev, at: 0.4 });
  const scene = draft.project.package.scenes.find((s) => s.id === sceneId);
  const resolved = withCardStyle(settings, draft.project.package);
  const { spec, sources } = motionSpecFor(scene, draft.project.package);
  const geometry = pageFrameFor(resolved, { full: true });
  const reference = createMotionCard({ spec, duration: result.view.durationEstimate, frame: geometry, style: styleOfSettings(resolved), cardSeed: 1, sources, control: result.view.control });
  assert.deepEqual(result.view.frame, { w: 1080, h: 1920 });
  assert.deepEqual(result.view.area, reference.area);
  assert.equal(result.view.timing, 'estimated');
  assert.equal(result.view.wordTiming, 'estimated');
  assert.match(result.view.notes.at(-1), /estimated word timing/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions').n, 1);
});

for (const order of ['faceTop', 'clipTop']) test(`split ${order} card uses clip-local geometry and caption clearance`, () => {
  const { db, settings, item, draft, sceneId } = fixture({ presenter: 'camera', order });
  const result = editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev });
  const split = splitFrame(settings, order);
  const expected = pageFrameFor(settings, { full: false, splitF: split });
  assert.deepEqual(result.view.frame, { w: 1080, h: expected.h });
  assert.equal(result.view.area.x, expected.safe.x);
  assert.equal(result.view.area.y, expected.safe.y);
  assert.equal(result.view.area.w, expected.safe.w);
  assert.ok(result.view.area.h <= expected.safe.h);
  const rect = { left: 5, top: 10, width: 270, height: result.view.frame.h / 4 };
  const at = motionAreaToPoint(0.75, 0.3, rect, result.view.frame, result.view.area);
  const mapped = pointToMotionArea(at.x, at.y, rect, result.view.frame, result.view.area);
  assert.ok(Math.abs(mapped.x - 0.75) < 1e-12 && Math.abs(mapped.y - 0.3) < 1e-12);
});

test('a split video with his head measured: the card is drawn in the frame of the video, and the seam is chosen once', () => {
  const { db, settings, item, draft, sceneId } = fixture({ presenter: 'camera', order: 'clipTop', layout: 'split' });
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, meta_json, created_at) VALUES ('presenter_fixture', 'presenter_video', 'made-up.mp4', 'user_upload', 'owned', ?, '2026-01-01')",
    JSON.stringify({ head: { headTop: 0.25, faceY: 0.44, neck: 0.64 } }));
  const pkg = draft.project.package;
  const resolved = withCardStyle(settings, pkg);
  const looks = (work) => { const get = mock.method(db, 'get'); try { return { out: work(), n: get.mock.calls.filter((c) => c.arguments[1] === 'presenter_fixture').length }; } finally { get.mock.restore(); } };
  const { out: frame, n } = looks(() => splitFrameOf(db, resolved, pkg));
  const { out: result, n: asked } = looks(() => editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev, at: 0.4 }));
  const { spec, sources } = motionSpecFor(pkg.scenes.find((s) => s.id === sceneId), pkg);
  const geometry = pageFrameFor(resolved, { full: false, splitF: frame });
  const card = createMotionCard({ spec, duration: result.view.durationEstimate, frame: geometry, style: styleOfSettings(resolved), cardSeed: 1, sources, control: result.view.control });
  assert.notEqual(frame.seamY, splitFrame(resolved, 'clipTop').seamY, 'his head moves the seam');
  assert.deepEqual([result.view.frame, result.view.area], [{ w: 1080, h: frame.clipH }, card.area]);
  assert.ok(result.frameAt().equals(card.frameAt(0.4)), 'the same picture');
  assert.equal(asked, n);
});

test('preview rejects stale revisions, stale versions, non-motion and hidden opening cards', () => {
  const f = fixture({ presenter: 'camera' });
  assert.throws(() => editorMotionPreview(f.db, f.settings, f.item.id, f.sceneId, { rev: f.draft.rev + 1 }), /draft changed/);
  assert.throws(() => editorMotionPreview(f.db, f.settings, f.item.id, 'missing', { rev: f.draft.rev }), /not found/);
  assert.throws(() => editorMotionPreview(f.db, f.settings, f.item.id, f.draft.project.package.scenes[0].id, { rev: f.draft.rev }), /motion card/);
  const pkg = structuredClone(f.version.package);
  pkg.scenes[0].broll = { kind: 'motion', motion: { type: 'big', value: 'Hook' } };
  addVersion(f.db, f.item.id, pkg, { createdBy: 'test' });
  assert.throws(() => editorMotionPreview(f.db, f.settings, f.item.id, f.sceneId, { rev: f.draft.rev }), /draft changed/);
  // Opening-only positive control: create a clean draft of that version, then verify it is refused.
  f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
  const newest = getEditorDraft(f.db, f.item.id);
  assert.throws(() => editorMotionPreview(f.db, f.settings, f.item.id, pkg.scenes[0].id, { rev: newest.rev }), /opening keeps your face/);
});

test('matching full render supplies duration; changing the take plan makes it an estimate again', () => {
  const { db, settings, item, draft, sceneId, version } = fixture();
  db.run("INSERT INTO renders (id,content_id,version_id,status,duration_s,timings_json,created_at) VALUES ('rnd_motion',?,?,'succeeded',12,?,?)", item.id, version.id, JSON.stringify({ scenes: [{ sceneId, start: 2, end: 9 }] }), nowIso());
  const measured = editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev, at: 6 });
  assert.equal(measured.view.durationEstimate, 7);
  assert.equal(measured.view.timing, 'measured');
  assert.throws(() => editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev, at: 8 }), /inside this point/);
  const changed = commandEditorDraft(db, item.id, draft.rev, { type: 'point.duplicate', sceneId });
  const estimate = editorMotionPreview(db, settings, item.id, sceneId, { rev: changed.rev });
  assert.equal(estimate.view.timing, 'estimated');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
});

test('PNG route contains exact renderer pixels at the selected frame and rejects bad query input', async () => {
  const { db, settings, item, draft, sceneId } = fixture();
  const router = createRouter(); registerEditorMotion(router, { db, getSettings: () => settings });
  const routePath = `/api/content/${item.id}/editor/motion/${sceneId}/frame.png`;
  const route = router.match('GET', routePath);
  let headers, body;
  const res = { writeHead(status, values) { assert.equal(status, 200); headers = values; }, end(value) { body = value; } };
  const req = { method: 'GET', url: `${routePath}?rev=${draft.rev}&at=0.4` };
  await route.handler(req, res, route.params, new URL(req.url, 'http://127.0.0.1'));
  assert.equal(headers['Content-Type'], 'image/png');
  assert.deepEqual([...body.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(body.readUInt32BE(16), 1080); assert.equal(body.readUInt32BE(20), 1920);
  const compressed = [];
  for (let offset = 8; offset < body.length;) { const length = body.readUInt32BE(offset), type = body.toString('ascii', offset + 4, offset + 8); if (type === 'IDAT') compressed.push(body.subarray(offset + 8, offset + 8 + length)); offset += length + 12; }
  const scanlines = inflateSync(Buffer.concat(compressed));
  const reference = editorMotionPreview(db, settings, item.id, sceneId, { rev: draft.rev, at: 0.4 }).frameAt();
  for (const row of [0, 400, 1000, 1919]) { assert.equal(scanlines[row * 4321], 0); assert.deepEqual(scanlines.subarray(row * 4321 + 1, (row + 1) * 4321), reference.subarray(row * 4320, (row + 1) * 4320)); }
  const bad = { ...req, url: `${routePath}?rev=${draft.rev}&at=NaN` };
  assert.throws(() => route.handler(bad, res, route.params, new URL(bad.url, 'http://127.0.0.1')), /valid revision/);
  const wrong = { ...req, url: `${routePath}?rev=${draft.rev}&file=secret` };
  assert.throws(() => route.handler(wrong, res, route.params, new URL(wrong.url, 'http://127.0.0.1')), /Unsupported/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
  assert.throws(() => motionRgbaPng(Buffer.alloc(0), 100, 100), /pixels/);
});
