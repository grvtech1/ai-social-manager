// Slice 1A B2: the exact timeline of a native 3D reel, read from its (sanitised) engine spec, and the explicit table that maps
// the engine's segment ids to the package's scene ids. Both are written at render time (reels-render.js) and never guessed later.
//
// Segments are the spec's chapters (the reel's scene-level parts), else its beats. Times are whole frames on the spec's grid,
// as the engine cuts the picture (lib/range.mjs: frame f = round(t * fps)); the reel length is round(duration * fps) / fps. The
// segments must cover the reel without a gap or an overlap, else there is no timeline (and no receipt): the caller files the
// render the old way. Captions are the beats' on-screen headline words at their authored times (not heard words).
//
// The table (sceneMap): by 'id' when every segment id IS a package scene id in package order; by 'position' when no segment id
// is a package scene id and the counts are equal (row i = package scene i); otherwise nothing is mapped and `reason` says why
// (wrong_order, partial_ids, count_mismatch, no_segments). Names, labels and scene file names are never compared.
import { timingSha256, verifyReceipt } from '../content/timing-receipt.js';

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;

function segmentsOf(spec) {
  const list = Array.isArray(spec.chapters) && spec.chapters.length ? spec.chapters : Array.isArray(spec.beats) ? spec.beats : [];
  return list.map((s) => ({ id: s?.id, a: s?.a, b: s?.b }));
}

function snapSegments(raw, fps, frames) {
  if (!raw.length) return { problem: 'the spec has no segments (chapters or beats)' };
  if (raw.some((s) => !isId(s.id) || !Number.isFinite(s.a) || !Number.isFinite(s.b))) return { problem: 'a segment has no id or no times' };
  if (new Set(raw.map((s) => s.id)).size !== raw.length) return { problem: 'two segments have the same id' };
  let prev = 0;
  const scenes = [];
  for (const s of raw) {
    const f0 = Math.round(s.a * fps);
    const f1 = Math.min(Math.round(s.b * fps), frames);
    if (f0 !== prev || f1 <= f0) return { problem: `segment "${s.id}" does not follow the one before it frame for frame` };
    scenes.push({ segmentId: s.id, start: f0 / fps, end: f1 / fps });
    prev = f1;
  }
  if (prev !== frames) return { problem: 'the segments do not reach the end of the reel' };
  return { scenes };
}

function captionsOf(spec, fps, frames) {
  const beats = Array.isArray(spec.beats) ? spec.beats : [];
  return beats
    .map((b) => ({ b, words: (Array.isArray(b?.headline?.words) ? b.headline.words : []).filter((w) => isId(w?.w) && Number.isFinite(w?.t)) }))
    .filter(({ b, words }) => words.length && Number.isFinite(b.a) && Number.isFinite(b.b))
    .map(({ b, words }) => ({
      start: Math.round(b.a * fps) / fps,
      end: Math.min(Math.round(b.b * fps), frames) / fps,
      words: words.map((w) => ({ start: w.t, text: w.w })).sort((x, y) => x.start - y.start),
    }))
    .sort((x, y) => x.start - y.start);
}

/** spec: the sanitised engine spec -> { timeline: { fps, durationS, scenes: [{ segmentId, start, end }], captions }, problem: null } | { timeline: null, problem } */
export function engineTimeline(spec) {
  const fps = spec?.fps ?? 30;
  const frames = Math.round(Number(spec?.duration) * fps);
  if (!(frames > 0)) return { timeline: null, problem: 'the spec has no duration' };
  const snapped = snapSegments(segmentsOf(spec), fps, frames);
  if (snapped.problem) return { timeline: null, problem: snapped.problem };
  // segmentsFrom (not part of the receipt hash): an unmapped reel whose parts are its beats keeps the old Review look (no per-beat parts)
  const segmentsFrom = Array.isArray(spec.chapters) && spec.chapters.length ? 'chapters' : 'beats';
  return { timeline: { fps, durationS: frames / fps, segmentsFrom, scenes: snapped.scenes, captions: captionsOf(spec, fps, frames) }, problem: null };
}

/** segments: timeline.scenes; pkgScenes: the package's scenes -> { v: 1, by: 'id' | 'position' | null, reason, rows: [{ segmentId, sceneId | null, start, end }] } */
export function mapSegments(segments, pkgScenes) {
  const pkgIds = (pkgScenes ?? []).map((s) => s.id);
  const segIds = segments.map((s) => s.segmentId);
  const table = (by, reason, idAt) => ({ v: 1, by, reason, rows: segments.map((s, i) => ({ segmentId: s.segmentId, sceneId: idAt(i), start: s.start, end: s.end })) });
  const none = (reason) => table(null, reason, () => null);
  if (!segments.length) return none('no_segments');
  const known = segIds.filter((id) => pkgIds.includes(id)).length;
  if (known === segIds.length) {
    if (segIds.length !== pkgIds.length) return none('count_mismatch');
    return segIds.every((id, i) => id === pkgIds[i]) ? table('id', null, (i) => segIds[i]) : none('wrong_order');
  }
  if (known > 0) return none('partial_ids');
  return segIds.length === pkgIds.length ? table('position', null, (i) => pkgIds[i]) : none('count_mismatch');
}

/**
 * At a successful native 3D render, before the result is filed: the timing receipt (the final MP4's sha256, the sha256 of the exact
 * engine timeline in the canonical timing form, the render id) and the segment -> scene table. -> { timings, problem: null } where
 * timings = { scenes, sceneMap, engineTimeline, timingReceipt }, or { timings: null, problem } when the timeline is not as long as the
 * picture (then nothing about scenes can be trusted: the render is filed the old way).
 * timings.scenes gets the parts ONLY when the table mapped them by id: its readers (the Facebook cut, the retention report, privacy
 * moments, the critic) take it as the render's own scene times. Rows matched by position (ids unrelated, counts merely equal) stay in
 * sceneMap only (Review shows them as parts), so those readers keep their pre-B2 behaviour (no scene times; the FB cut needs review).
 * timingReceipt.renderId is the identity of the render that made it, not a binding: reusing a filed render's media copies timings_json
 * to a new render row, and the receipt still verifies by the MP4 hash and the timeline hash.
 */
export function nativeTimings({ timeline, pkgScenes, videoSha256, videoDurationS, renderId }) {
  if (!(Math.abs(timeline.durationS - videoDurationS) <= 1 / timeline.fps + 0.001)) {
    return { timings: null, problem: `the engine timeline is ${timeline.durationS} s but the video is ${Number(videoDurationS).toFixed(3)} s` };
  }
  const sceneIds = timeline.scenes.map((s) => s.segmentId);
  const timingReceipt = { receiptVersion: 1, videoSha256, timelineSha256: timingSha256(timeline, sceneIds), renderId, fps: timeline.fps, range: null, sceneIds };
  verifyReceipt({ ...timeline, receipt: timingReceipt }, videoSha256);
  const sceneMap = mapSegments(timeline.scenes, pkgScenes);
  const scenes = sceneMap.by === 'id' ? sceneMap.rows.map((r) => ({ sceneId: r.sceneId, segmentId: r.segmentId, start: r.start, end: r.end })) : [];
  return { timings: { scenes, sceneMap, engineTimeline: timeline, timingReceipt }, problem: null };
}
