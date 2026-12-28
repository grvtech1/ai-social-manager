// P10 E2: pure helpers of the pacing panel. A hint's times are on the edited video's clock (after cuts); the player works in the
// take's own time, so "Show me where" asks which take time plays at a hint's start.
import { STRINGS } from '../../strings/en.js';

/** The take time (seconds) of the first kept word at or after output time `t`; null when `t` is past the end or nothing is kept. */
export function takeTimeAt(doc, clock, t) {
  const kept = doc.words.filter((w) => typeof clock.starts[w.i] === 'number').sort((a, b) => clock.starts[a.i] - clock.starts[b.i]);
  if (!kept.length || !(t <= clock.end)) return null;
  return (kept.find((w) => clock.starts[w.i] >= t) ?? kept.at(-1)).start;
}

/**
 * Each scene's place on the Edit screen's own clock: { sceneId, from (its first kept word), last (its last kept word), to (where the next scene starts, or the end) }.
 * A scene is the part of a line id before the colon ("s2:1" is scene s2); a scene with no kept word is left out.
 */
function sceneSpans(doc, clock) {
  const kept = doc.lines.flatMap((l) => {
    const starts = l.words.filter((i) => typeof clock.starts[i] === 'number').map((i) => clock.starts[i]);
    return l.id && starts.length ? [{ sceneId: l.id.split(':')[0], from: starts[0], last: starts.at(-1) }] : [];
  });
  const scenes = kept.sort((a, b) => a.from - b.from).reduce((acc, k) => (acc.at(-1)?.sceneId === k.sceneId ? [...acc.slice(0, -1), { ...acc.at(-1), last: k.last }] : [...acc, k]), []);
  return scenes.map((s, n) => ({ ...s, to: scenes[n + 1]?.from ?? clock.end }));
}

/**
 * The take time "Show me where" seeks to. The hint's times are on the render's clock, which the Edit screen's clock only estimates, so the place is
 * taken INSIDE the hint's scene: its offset from the scene's start on the render (sceneFrom to sceneTo), scaled to the same scene on the Edit clock and
 * kept between that scene's first and last kept word. The first stretch of a scene is exactly its first kept word. Null: the scene has no kept word.
 */
export function seekTimeFor(doc, clock, hint) {
  const scene = sceneSpans(doc, clock).find((s) => s.sceneId === hint.sceneId);
  if (!scene) return null;
  const renderLength = hint.sceneTo - hint.sceneFrom;
  const scale = renderLength > 0 ? (scene.to - scene.from) / renderLength : 1;
  const at = scene.from + Math.max(0, hint.from - hint.sceneFrom) * scale;
  return takeTimeAt(doc, clock, Math.min(at, scene.last));
}

/** What a failed "keep as it is" says: the server's own sentence for a 404 (switched off, hint gone; the list is then read again) and for the phone refusal, else "could not save". */
export function keepFailure(err) {
  const own = err?.status === 404 || err?.code === 'laptop_only';
  return { error: own && err.message ? err.message : STRINGS.pacing.saveFailed, reread: err?.status === 404 };
}
