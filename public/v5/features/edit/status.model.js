// UI3 step 8 S1: what the status chip says, from what is true now. Pure. -> { key, retry } (failed also has n and what); the words live in strings/en.js (edit.status*).
//   failed      changes were not saved and are not kept (n of them); Retry sends them again when the server really refused them
//   stepFailed  a step that is not a change (Next: Post, cleanup, a change refused because his words changed) did not work; the draft is as it was; no Retry
//   unsure      the answer to his last change never came: it may have been saved, so it is not called failed and has no Retry
//   saving      a change is on its way
//   stale       the draft is on an older version of the video (only Reset works)
//   draft       changes are saved in the draft; they are not in his video until Next: Post
//   video       the draft is the same as his video
// The order of what shows: failed, saving, unsure, stepFailed, stale, then draft or video. Dismiss clears only the message that shows (afterDismiss).
// A failure stays until it is dealt with (Retry, Dismiss, a Reset, or the same thing saved later: lost.model.js): any other change that is saved never wipes it.
export function chipOf({ saving = false, failed = 0, what, retryable = true, stepFailed = false, unsure = false, dirty = false, stale = false } = {}) {
  const n = failed === true ? 1 : Number(failed) || 0;
  if (n > 0) return { key: 'failed', retry: retryable, n, ...(what ? { what } : {}) };
  if (saving) return { key: 'saving', retry: false };
  if (unsure) return { key: 'unsure', retry: false };
  if (stepFailed) return { key: 'stepFailed', retry: false };
  if (stale) return { key: 'stale', retry: false };
  return { key: dirty ? 'draft' : 'video', retry: false };
}

/** The chip's facts from the list of failures [{ task | null, step }]: how many changes, whether any can be sent again, whether a step failed. */
export const failureOf = (list) => ({
  failed: list.filter((f) => !f.step).length,
  retryable: list.some((f) => f.task),
  stepFailed: list.some((f) => f.step),
});

/** What is left after Dismiss on the message that is shown (`key`): only that message goes, the next one (if any) shows. */
export function afterDismiss(key, { fails, unsure }) {
  if (key === 'failed') return { fails: fails.filter((f) => f.step), unsure };
  if (key === 'stepFailed') return { fails: fails.filter((f) => !f.step), unsure };
  if (key === 'unsure') return { fails, unsure: false };
  return { fails, unsure };
}
