// P10 E2: pure helpers of the pacing panel. A hint's times are on the edited video's clock (after cuts); the player works in the
// take's own time, so "Show me where" asks which take time plays at a hint's start.
import { STRINGS } from '../../strings/en.js';

/** The take time (seconds) of the first kept word at or after output time `t`; null when `t` is past the end or nothing is kept. */
export function takeTimeAt(doc, clock, t) {
  const kept = doc.words.filter((w) => typeof clock.starts[w.i] === 'number');
  if (!kept.length || !(t <= clock.end)) return null;
  return (kept.find((w) => clock.starts[w.i] >= t) ?? kept.at(-1)).start;
}

/** What a failed "keep as it is" says: the server's own sentence for a 404 (switched off, hint gone; the list is then read again) and for the phone refusal, else "could not save". */
export function keepFailure(err) {
  const own = err?.status === 404 || err?.code === 'laptop_only';
  return { error: own && err.message ? err.message : STRINGS.pacing.saveFailed, reread: err?.status === 404 };
}
