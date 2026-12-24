// What a video waits for after a hand edit of a line when no render is queued (src/content/line-edit-save.js): the words after "Waiting for".
// A pure module: the next step, Home's "ready to record" list and the voice kinds all read the same two sentences.
export const HOLD = Object.freeze({ stored: 'a new AI voice', animated: 'a new animated video' });

/** The state reasons that mean "made again once a new voice is made", not "waiting for his recording". */
export const HOLD_REASONS = Object.freeze(Object.values(HOLD).map((what) => `Waiting for ${what}`));

/** 'stored' | 'animated' when `reason` is one of them, else null. */
export const holdKindOf = (reason) => Object.keys(HOLD).find((kind) => reason === `Waiting for ${HOLD[kind]}`) ?? null;
