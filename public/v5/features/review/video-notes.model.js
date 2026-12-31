// Notes on a finished video: times, order and what counts as a note. Pure and immutable (the command line shares stamp()).
export const MAX_NOTE = 500;

/** 0:07, 2:05: whole seconds as the player counts them, never rounded up. */
export function stamp(second) {
  const whole = Math.max(0, Math.floor(second));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The player's time as a note keeps it: hundredths, cut not rounded (0:22 never becomes 0:23), never before the start or past `length`. */
export const secondAt = (time, length) => Math.min(Number.isFinite(time) ? Math.max(0, Math.floor(time * 100 + 1e-6) / 100) : 0, length);

export const textProblem = (text) => {
  const size = String(text).trim().length;
  if (!size) return 'empty';
  return size > MAX_NOTE ? 'long' : '';
};

/** The open notes as the screen lists them: those of the video on screen by time, the others (`older`) newest version first. */
export function notesModel(notes, versionId) {
  const byTime = (a, b) => a.second - b.second;
  return Object.freeze({
    here: Object.freeze(notes.filter((n) => n.versionId === versionId).sort(byTime)),
    older: Object.freeze(notes.filter((n) => n.versionId !== versionId).sort((a, b) => (b.versionNo ?? 0) - (a.versionNo ?? 0) || byTime(a, b))),
    open: notes.length,
  });
}
