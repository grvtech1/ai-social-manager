// Slice 1A B2: Review's player model binds what it shows to the render being watched. A step (chapter) names a package scene only
// through an explicit mapping (a scene id stored with the render, or the segment -> scene table a native 3D render wrote); a missing,
// stale or refused mapping shows the part's play time and the source file instead of a scene name. A finding (a QC warning with a time)
// carries the render identity (render id, MP4 sha256, receipt timeline sha256) and the mapped scene at its time. Times are the video's
// own clock (first frame at 0). Pure (a small fake DOM for the v1 lib the page imports).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };
const core = await import('../public/v2/shared/status-model.js');
const api = await import('../public/v2/features/videos/videos.api.js');

const SHA = 'f'.repeat(64);
const TL = 'e'.repeat(64);
const pkgScenes = [{ id: 'hook', role: 'hook', narration: 'a' }, { id: 's1', role: 'explanation', narration: 'b' }, { id: 'cta', role: 'cta', narration: 'c' }];
const warn = (detail) => ({ id: 'audio.silence', label: 'No dead air', group: 'Audio', status: 'warn', detail });

/** a native 3D render filed by B2: three segments mapped BY ID (the only case that fills timings.scenes), a receipt */
function nativeDetail(over = {}, timingsOver = {}) {
  const scenes = [{ sceneId: 'hook', segmentId: 'hook', start: 0, end: 1 }, { sceneId: 's1', segmentId: 's1', start: 1, end: 2 }, { sceneId: 'cta', segmentId: 'cta', start: 2, end: 3 }];
  return {
    item: { id: 'c1', title: 'T', state: 'review_required', current_version_id: 'v1', target_platforms_json: '["youtube"]' },
    version: { id: 'v1', version_no: 1, package: { scenes: pkgScenes } },
    render: { id: 'r1', version_id: 'v1', duration_s: 3, video_sha256: SHA, timings: {
      imported: { from: 'render.mp4' }, scenes,
      sceneMap: { v: 1, by: 'id', reason: null, rows: scenes.map(({ sceneId, segmentId, start, end }) => ({ segmentId, sceneId, start, end })) },
      timingReceipt: { receiptVersion: 1, videoSha256: SHA, timelineSha256: TL, renderId: 'r1', fps: 30, range: null, sceneIds: ['hook', 's1', 'cta'] },
      ...timingsOver } },
    qc: { id: 'q1', render_id: 'r1', result: 'warn', checks: [warn('1 silence(s) at 1.50 s')] },
    urls: { video: '/media/v.mp4' }, next: { action: 'approve' }, qcOverridable: [], costs: 0,
    ...over,
  };
}
const model = (d) => api.buildDetailModel(d, core.toVideo(d.item, { posts: [], jobs: [] }));

test('mapped native 3D: one step per mapped scene at its exact start, named by that scene; no source line', () => {
  const p = model(nativeDetail()).player;
  assert.deepEqual(p.chapters.map((c) => ({ ...c })), [{ at: 0, label: 'Hook', sceneId: 'hook' }, { at: 1, label: 'Explanation', sceneId: 's1' }, { at: 2, label: 'Call to action', sceneId: 'cta' }]);
  assert.equal(p.source, null);
});

test('a finding is bound to the render identity and to the mapped scene playing at its time; its seek is the video time', () => {
  const [f] = model(nativeDetail()).player.warnings;
  assert.equal(f.at, 1.5);
  assert.equal(f.renderId, 'r1');
  assert.equal(f.videoSha256, SHA);
  assert.equal(f.timelineSha256, TL);
  assert.equal(f.sceneId, 's1');
  assert.equal(f.sceneLabel, 'Explanation');
});

test('findings of a quality check made on ANOTHER render are not offered as seek points on this one', () => {
  const d = nativeDetail({ qc: { id: 'q0', render_id: 'r0', result: 'warn', checks: [warn('at 1.50 s')] } });
  assert.deepEqual(model(d).player.warnings, []);
});

test('refused mapping (wrong order, count mismatch): the table\'s parts are shown as "Part n" at their play time, with the source file', () => {
  const rows = [{ segmentId: 'two', sceneId: null, start: 0, end: 1.5 }, { segmentId: 'one', sceneId: null, start: 1.5, end: 3 }];
  for (const reason of ['wrong_order', 'count_mismatch', 'partial_ids']) {
    const p = model(nativeDetail({}, { scenes: [], sceneMap: { v: 1, by: null, reason, rows } })).player;
    assert.deepEqual(p.chapters.map((c) => ({ ...c })), [{ at: 0, label: 'Part 1', sceneId: null }, { at: 1.5, label: 'Part 2', sceneId: null }], reason);
    assert.equal(p.source, 'render.mp4');
    assert.equal(p.warnings[0].sceneId, null);
    assert.equal(p.warnings[0].at, 1.5);
  }
});

test('stale mapping: a scene id the package no longer has, or a render of another version, never shows a scene name', () => {
  const gone = model(nativeDetail({ version: { id: 'v1', version_no: 1, package: { scenes: [pkgScenes[0], { id: 'new', role: 'context', narration: 'x' }, pkgScenes[2]] } } })).player;
  assert.deepEqual(gone.chapters.map((c) => c.label), ['Hook', 'Part 2', 'Call to action']);
  assert.equal(gone.source, 'render.mp4');
  const other = model(nativeDetail({ render: { ...nativeDetail().render, version_id: 'v0' } })).player;
  assert.deepEqual(other.chapters.map((c) => c.label), ['Part 1', 'Part 2', 'Part 3']);
  assert.ok(other.chapters.every((c) => c.sceneId === null));
  assert.equal(other.warnings[0].sceneId, null);
});

test('an older file with no mapping at all (a legacy import: no scenes, no table) keeps its valid seek points and shows its source file', () => {
  const d = nativeDetail({}, { scenes: [], sceneMap: undefined, timingReceipt: undefined, imported: { from: 'final-cut.mp4' } });
  const p = model(d).player;
  assert.deepEqual(p.chapters, []);
  assert.equal(p.source, 'final-cut.mp4');
  assert.equal(p.warnings[0].at, 1.5);
  assert.equal(p.warnings[0].timelineSha256, null);
  assert.equal(p.warnings[0].sceneId, null);
});

test('review fix (LOW 7): an unmapped native reel whose parts are its BEATS keeps the old Review (no steps, no "Part n" per beat); its chapters would show as parts', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ segmentId: `b${i + 1}`, sceneId: null, start: i * 0.25, end: (i + 1) * 0.25 }));
  const beats = model(nativeDetail({}, { scenes: [], sceneMap: { v: 1, by: null, reason: 'count_mismatch', rows }, engineTimeline: { fps: 30, durationS: 3, segmentsFrom: 'beats', scenes: [], captions: [] } })).player;
  assert.deepEqual(beats.chapters, []);
  assert.equal(beats.source, 'render.mp4');
  assert.equal(beats.warnings[0].at, 1.5, 'the finding keeps its valid seek');
  const chapters = model(nativeDetail({}, { scenes: [], sceneMap: { v: 1, by: null, reason: 'count_mismatch', rows: rows.slice(0, 2) }, engineTimeline: { fps: 30, durationS: 3, segmentsFrom: 'chapters', scenes: [], captions: [] } })).player;
  assert.deepEqual(chapters.chapters.map((c) => c.label), ['Part 1', 'Part 2']);
});

test('the page draws the source file under the player only when the steps are not scenes (simple English)', async () => {
  const view = await import('../public/v2/features/videos/detail.view.js');
  const draw = (d) => {
    const root = document.createElement('div');
    document.body.append(root);
    const slot = (name) => { const el = document.createElement('div'); el.setAttribute('data-slot', name); return el; };
    const player = slot('player');
    root.replaceChildren(player, slot('error'), slot('tracker'), slot('status'), slot('bar'));
    // the player is mounted first; the fake DOM then cannot paint the tabs (they use innerHTML), which this test does not look at
    try { view.mountDetail(root, model(d), { detail: d, refresh() {}, onTick() {}, onReason() {}, observe: () => () => {} }); } catch (err) { assert.match(err.message, /fake dom: innerHTML/); }
    return player.querySelector('[data-source]')?.textContent ?? null;
  };
  assert.equal(draw(nativeDetail({}, { scenes: [], sceneMap: undefined, timingReceipt: undefined, imported: { from: 'C:\\cuts\\final-cut.mp4' } })),
    'Source file: final-cut.mp4. The parts are not matched to scenes, so use the play times.');
  assert.equal(draw(nativeDetail()), null);
});

test('legacy rows without scene ids: equal counts keep the old step names; other counts are parts, never a shifted scene', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ start: i, end: i + 1 }));
  assert.deepEqual(model(nativeDetail({}, { scenes: rows(3), sceneMap: undefined, timingReceipt: undefined })).player.chapters.map((c) => c.label), ['Hook', 'Explanation', 'Call to action']);
  assert.deepEqual(model(nativeDetail({}, { scenes: rows(2), sceneMap: undefined, timingReceipt: undefined })).player.chapters.map((c) => c.label), ['Part 1', 'Part 2']);
});

test('re-review fix: parts matched BY POSITION are "Part n (likely <role>)", never a certain scene; a finding keeps its seek and says "likely" too', () => {
  const rows = [{ segmentId: 'one', sceneId: 'hook', start: 0, end: 1 }, { segmentId: 'two', sceneId: 's1', start: 1, end: 2 }, { segmentId: 'three', sceneId: 'cta', start: 2, end: 3 }];
  const p = model(nativeDetail({}, { scenes: [], sceneMap: { v: 1, by: 'position', reason: null, rows } })).player;
  assert.deepEqual(p.chapters.map((c) => [c.at, c.label, c.sceneId]), [[0, 'Part 1 (likely Hook)', null], [1, 'Part 2 (likely Explanation)', null], [2, 'Part 3 (likely Call to action)', null]]);
  const [f] = p.warnings;
  assert.equal(f.at, 1.5, 'the seek point is the video time, as before');
  assert.equal(f.sceneId, null, 'the scene is not claimed as certain');
  assert.equal(f.sceneLabel, 'Part 2 (likely Explanation)');
  // a stale position table (another version) has no "likely" either: plain parts
  const other = model(nativeDetail({ render: { ...nativeDetail({}, { scenes: [], sceneMap: { v: 1, by: 'position', reason: null, rows } }).render, version_id: 'v0' } })).player;
  assert.deepEqual(other.chapters.map((c) => c.label), ['Part 1', 'Part 2', 'Part 3']);
});

test('re-review fix: parts mapped BY ID keep the plain scene name and the finding names the scene', () => {
  const p = model(nativeDetail()).player;
  assert.deepEqual(p.chapters.map((c) => c.label), ['Hook', 'Explanation', 'Call to action']);
  assert.equal(p.warnings[0].sceneId, 's1');
  assert.equal(p.warnings[0].sceneLabel, 'Explanation');
});
