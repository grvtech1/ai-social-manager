// P10 E2: pure helper of the pacing panel. A hint's times are on the edited video's clock (after cuts); the player works in the
// take's own time, so "Show me where" asks which take time plays at a hint's start.

/** The take time (seconds) of the first kept word at or after output time `t`; null when `t` is past the end or nothing is kept. */
export function takeTimeAt(doc, clock, t) {
  const kept = doc.words.filter((w) => typeof clock.starts[w.i] === 'number');
  if (!kept.length || !(t <= clock.end)) return null;
  return (kept.find((w) => clock.starts[w.i] >= t) ?? kept.at(-1)).start;
}
