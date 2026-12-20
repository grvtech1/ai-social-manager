// P10 E2: pacing hints. Pure and rule-based (no AI, no database, no clock). A "still" is a stretch of a video where no new
// picture, cut, reveal or crop happens for longer than it needs: a hint says where, and one way to add variety. It never
// changes the video and never promises a result.
import { createHash } from 'node:crypto';
import { motionTexts } from '../content/package-schema.js';
import { ownFootage } from './storyboard.js';

// ONE table of numbers. They are provisional: the creator has not confirmed them yet, so a later change is one edit here.
export const PACING = Object.freeze({
  stallSeconds: 5, // about 13 spoken words at 2.6 words a second; scenes are at least 1.5 s
  readWordsPerSecond: 3, // silent reading of short on-screen text, about 180 words a minute (an assumption)
  readLeadSeconds: 1, // time to find the text
  readGraceSeconds: 2, // slack after the reading time
  maxShown: 3, // an upper bound on the list so it never nags, not a quota to reach
  notNowHours: 72, // how long "Not now" hides a hint (src/scripting/pacing-dismissals.js)
  auditWindowRows: 50000, // a dismissal older than the newest 50,000 audit rows is forgotten (the hint may show again)
});

// Scenes whose on-screen text we cannot count are left alone whole (the safe side).
const EXEMPT_WHEN_UNKNOWN = new Set(['page', 'quote', 'recording', 'popups']);
const KIND_OF = { face: 'cut', picture: 'new picture', page: 'reveal', quote: 'reveal', motion: 'reveal' };
const round1 = (n) => Math.round(n * 10) / 10;
const round3 = (n) => Math.round(n * 1000) / 1000;
const countWords = (texts) => texts.join(' ').split(/\s+/).filter(Boolean).length;

/** How long a picture may stay the same: the stall time, or the time to read what is on it, whichever is longer. */
export const holdLimit = (words, rules = PACING) => Math.max(rules.stallSeconds, rules.readLeadSeconds + words / rules.readWordsPerSecond + rules.readGraceSeconds);

const kindOf = (span) => (span.type === 'face' && span.layout === 'face' ? 'crop' : KIND_OF[span.type] ?? 'cut');
// The key is not made from times (a re-render of the same edit moves them, and would bring a hidden hint back): it is the scene,
// the kind, which stretch of the scene it is, and the held part as a share of the scene, to 0.1.
const keyOf = (span, kind) => createHash('sha1').update(`${span.sceneId}|${kind}|${span.part ?? 0}|${round1(span.share ?? 1)}`).digest('hex').slice(0, 16);

/**
 * The stills among `spans` ([{ sceneId, line, from, to, share, part, type, layout, words, silent }], seconds on the video's clock; share = the held part of its
 * scene, 0 to 1; part = which stretch of the scene, from 0; sceneFrom/sceneTo = the whole scene's start and end on the render, default the span's own), the longest
 * first: [{ key, sceneId, line, from, to, sceneFrom, sceneTo, seconds, kind, why }]; all times are on the same 0.1 s grid. A span is a hint only when it is LONGER than its limit.
 */
export function findStills(spans, rules = PACING) {
  return spans
    .filter((s) => !s.silent && !(s.words == null && EXEMPT_WHEN_UNKNOWN.has(s.type)))
    .filter((s) => round3(s.to - s.from) > holdLimit(s.words ?? 0, rules))
    .map((s) => {
      const kind = kindOf(s);
      return { key: keyOf(s, kind), sceneId: s.sceneId, line: s.line, from: round1(s.from), to: round1(s.to), sceneFrom: round1(s.sceneFrom ?? s.from), sceneTo: round1(s.sceneTo ?? s.to), seconds: round1(s.to - s.from), kind, why: s.words > 0 ? 'text_held' : 'still' };
    })
    .sort((a, b) => b.seconds - a.seconds || a.from - b.from);
}

/** The list the screen shows (at most maxShown) and how many more are left out. Dismissed hints are removed before this. */
export function capHints(hints, rules = PACING) {
  return { shown: hints.slice(0, rules.maxShown), hidden: Math.max(0, hints.length - rules.maxShown) };
}

/** What a scene puts on screen: its type and, where it can be counted, the words on it (null = unknown). */
function traits(scene) {
  if (ownFootage(scene)) return { type: 'recording', words: null };
  if (scene.beats?.length) return { type: 'popups', words: null }; // pop-ups come in on spoken words: the picture does change
  const broll = scene.broll;
  if (broll?.kind === 'page') return { type: 'page', words: null };
  if (broll?.kind === 'motion') return { type: broll.motion?.type === 'quote' ? 'quote' : 'motion', words: countWords(motionTexts(broll.motion)) };
  if (broll && broll.kind !== 'none') return { type: 'picture', words: 0 };
  return { type: 'face', layout: scene.layout ?? null, words: 0 };
}

/** Each scene's [from, to] from the render's own times; null unless the render has them for every scene (no guessing from the words). */
function timeline(scenes, timings) {
  const timed = new Map((Array.isArray(timings?.scenes) ? timings.scenes : []).filter((t) => Number.isFinite(t?.start) && Number.isFinite(t?.end) && t.end > t.start).map((t) => [t.sceneId, t]));
  if (!scenes.length || !scenes.every((s) => timed.has(s.id))) return null;
  return scenes.map((s) => ({ from: timed.get(s.id).start, to: timed.get(s.id).end }));
}

/**
 * The spans of a script: one per scene, split where the render cut inside it, or null when the render does not time every scene.
 * `line` is the scene's place in the script (1, 2, 3 ...). Times are on the current version's rendered video, which is what the Edit
 * player plays.
 */
export function spansOf(pkg, timings) {
  const scenes = pkg?.scenes ?? [];
  const times = timeline(scenes, timings);
  if (!times) return null;
  const cuts = (Array.isArray(timings?.cutTimes) ? timings.cutTimes : []).filter(Number.isFinite).sort((a, b) => a - b);
  return scenes.flatMap((scene, i) => {
    const { from, to } = times[i];
    const edges = [from, ...cuts.filter((t) => t > from && t < to), to];
    return edges.slice(1).map((end, k) => ({ sceneId: scene.id, line: i + 1, from: edges[k], to: end, part: k, share: (end - edges[k]) / (to - from), sceneFrom: from, sceneTo: to, silent: false, layout: null, ...traits(scene) }));
  });
}
