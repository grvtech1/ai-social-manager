// Pure: a hand-made caption stays on its words. A cue is tied to the source words it stands on (the point it plays in,
// the take, the first and last word, the span's times) with his own lead and lag kept apart from them, and is put back on
// the joined clip with the ONE timeline map (timeline-map.js), the way an insert is (insert-spans.js).
//   anchorCue(cue, { clip, wordsByTake })  -> anchor, or null when the words cannot be told without doubt
//   projectCues(cues, clip)                -> { cues, hidden, notPlaced }: the cues as the clip plays them
// clip = { segments, speed, shifts, lines }: the joined clip's cut clip (segments, shifts: insert-spans.js) and where each
// kept line landed on it (lines: [{ id, sceneId, start, end }], the join's own result). A part of the clip can hold
// the end of one point and the start of the next (one unbroken stretch of his take), so the point of a word is the line it
// is in, never the part. wordsByTake = { [takeId]: saved words }.
import { tokensOf } from './tokens.js';
import { hasGeometry } from './insert-spans.js';
import { timelineMap } from './timeline-map.js';
import { FPS } from './cut.js';

/** How far (s) his lead or lag may be from the words and still be a retime of them. */
export const MAX_OFFSET = 2.5;
/** A projected cue shorter than this (s) is not drawn: its words are gone, only its lag is left. */
const MIN_SECONDS = 0.05;
const EPS = 1e-9;
const ms = (x) => Math.round(x * 1000) / 1000;

const LINE_SLACK = 0.02;
/** The point whose kept line holds this moment of the clip, or null (a pause between lines belongs to none). */
const sceneAt = (clip, t) => clip.lines.find((l) => t >= l.start - LINE_SLACK && t <= l.end + LINE_SLACK)?.sceneId ?? null;

/** The pieces of [from, to) of a take (transcript clock) the clip keeps and that hold a kept word, on the output clock. */
function keptPieces(map, clip, takeId, from, to) {
  const shift = clip.shifts?.[takeId] ?? 0;
  return map.spanToOutput(takeId, from + shift, to + shift)
    .filter((p) => p.to > clip.segments[p.part].wordsIn + EPS && p.from < clip.segments[p.part].wordsOut - EPS);
}
/** What of those pieces plays in the lines of one point: a part of the clip can run on from one point into the next. */
const withinPoint = (clip, sceneId, pieces) => pieces.flatMap((p) => clip.lines.filter((l) => l.sceneId === sceneId).flatMap((l) => {
  const start = p.start >= l.start - LINE_SLACK ? p.start : l.start;
  const end = p.end <= l.end + LINE_SLACK ? p.end : l.end;
  return end > start + EPS ? [{ start, end }] : [];
})).sort((a, b) => a.start - b.start);
/** Whether the clip can place a cue: cut clip and the lines of the join. */
export const canPlace = (clip) => hasGeometry(clip) && Array.isArray(clip.lines) && clip.lines.every((l) => typeof l.sceneId === 'string' && Number.isFinite(l.start) && Number.isFinite(l.end));

/** Every time the clip plays a measured word of its takes, on the output clock: { takeId, index, sceneId, start, end, est, text }, in time order. */
export function placeWords(clip, wordsByTake) {
  if (!canPlace(clip)) return [];
  const map = timelineMap(clip);
  const found = [];
  for (const takeId of new Set(clip.segments.map((s) => s.takeId))) {
    (wordsByTake[takeId] ?? []).forEach((w, index) => {
      if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || !String(w.text ?? '').trim()) return;
      for (const p of keptPieces(map, clip, takeId, w.start, w.end)) {
        const sceneId = sceneAt(clip, (p.start + p.end) / 2);
        if (sceneId !== null) found.push({ takeId, index, sceneId, start: p.start, end: p.end, est: Boolean(w.est), text: w.text });
      }
    });
  }
  return found.sort((x, y) => x.start - y.start);
}

/**
 * The anchor of a cue standing at its output times, or null when it cannot be told without doubt: no cut geometry, no
 * word under it, a word of estimated time, words of two points or two takes, or a lead / lag that is no retime of its words.
 * `placed` (placeWords) may be given when many cues are anchored on one clip.
 */
export function anchorCue(cue, { clip, wordsByTake = {}, placed = null } = {}) {
  if (!canPlace(clip)) return null;
  const found = (placed ?? placeWords(clip, wordsByTake)).filter((f) => {
    const middle = (f.start + f.end) / 2;
    return middle >= cue.start - EPS && middle < cue.end - EPS;
  });
  if (!found.length || found.some((f) => f.est)) return null;
  if (new Set(found.map((f) => f.takeId)).size !== 1 || new Set(found.map((f) => f.sceneId)).size !== 1) return null;
  const { takeId, sceneId } = found[0];
  const indices = found.map((f) => f.index);
  const firstWord = Math.min(...indices);
  const lastWord = Math.max(...indices);
  const words = wordsByTake[takeId];
  const lead = cue.start - Math.min(...found.filter((f) => f.index === firstWord).map((f) => f.start));
  const lag = cue.end - Math.max(...found.filter((f) => f.index === lastWord).map((f) => f.end));
  if (Math.abs(lead) > MAX_OFFSET || Math.abs(lag) > MAX_OFFSET) return null;
  const heard = [...new Set(indices)].sort((x, y) => x - y).map((i) => tokensOf(words[i].text).join(' ')).filter(Boolean).join(' ').slice(0, 300);
  return { sceneId, takeId, firstWord, lastWord, from: words[firstWord].start, to: words[lastWord].end, heard, lead: ms(lead), lag: ms(lag) };
}

/** The output times of one anchor on this clip: { start, end } or null when none of its words is in that point any more. */
export function placeAnchor(anchor, clip, map = timelineMap(clip)) {
  const pieces = withinPoint(clip, anchor.sceneId, keptPieces(map, clip, anchor.takeId, anchor.from, anchor.to));
  if (!pieces.length) return null;
  const total = clip.segments.reduce((t, s) => t + s.frames, 0) / FPS;
  const start = Math.max(0, pieces[0].start + anchor.lead);
  const end = Math.min(total, pieces.at(-1).end + anchor.lag);
  return end - start >= MIN_SECONDS ? { start: ms(start), end: ms(end) } : null;
}

const plain = ({ anchor: _a, ...cue }) => cue;

/**
 * The cues as the joined clip plays them. A cue without an anchor passes through as it is. An anchored cue is placed on its
 * words: `hidden` = [{ id, text }] have no word left in their point (cut or left out), `notPlaced` = [{ id, text }] of anchored
 * cues the clip cannot place (it has no cut clip, or not their point): their saved times belong to another picture, so they are not drawn. The list is in time order, and where two overlap the
 * earlier one ends where the next begins (only his lead / lag can cause it).
 */
export function projectCues(cues, clip) {
  if (!cues.some((c) => c.anchor)) return { cues: cues.map(plain), hidden: [], notPlaced: [] };
  const usable = canPlace(clip);
  const map = usable ? timelineMap(clip) : null;
  const hidden = [];
  const notPlaced = [];
  const placed = cues.flatMap((cue, order) => {
    if (!cue.anchor) return [{ ...plain(cue), order }];
    if (!usable) { notPlaced.push({ id: cue.id, text: cue.text }); return []; }
    const at = placeAnchor(cue.anchor, clip, map);
    if (!at) { (clip.lines.some((l) => l.sceneId === cue.anchor.sceneId) ? hidden : notPlaced).push({ id: cue.id, text: cue.text }); return []; }
    return [{ ...plain(cue), ...at, order }];
  });
  placed.sort((a, b) => a.start - b.start || a.order - b.order);
  const out = placed.map(({ order: _o, ...cue }, i) => (i + 1 < placed.length && cue.end > placed[i + 1].start ? { ...cue, end: ms(placed[i + 1].start) } : cue));
  return { cues: out, hidden, notPlaced };
}
