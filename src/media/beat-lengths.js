// How long each line of one continuous narration is in the video. The render (render.js) cuts the pictures by this and
// the board, the 3D length check and the shot jobs (looks/line-seconds.js) size shots by it: one rule, so a shot made for
// a line is as long as the line. A line runs from its start (line 1 from 0) to the next line's start, pause included.

/** { start, end } of line `index` of `entries` ([{ start, end }] in line order); the last line ends at `total`. */
export const beatAt = (entries, index, total) => ({ start: index === 0 ? 0 : entries[index]?.start, end: entries[index + 1]?.start ?? total });

/**
 * The seconds of every line of `lineIds`, from the saved scene times `[{ id, start, end }]` and the voice's length
 * `total`; null when the times cannot be used (a line missing, times going back, or past the end of the voice).
 */
export function beatLengths(lineIds, sceneTiming, total) {
  const entries = lineIds.map((id) => sceneTiming.find((s) => s.id === id));
  const lengths = entries.map((entry, i) => {
    if (!Number.isFinite(entry?.start)) return null;
    const { start, end } = beatAt(entries, i, total);
    return entry.start < start - 0.001 || !Number.isFinite(end) || end <= start || end > total + 0.05 ? null : end - start;
  });
  return lengths.includes(null) ? null : lengths;
}
