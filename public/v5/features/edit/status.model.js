// UI3 step 8 S1: what the status chip says, from what is true now. Pure. -> { key, retry }; the words live in strings/en.js (edit.status*).
//   failed   his last change was not saved and is not kept (Retry sends it again)
//   unsure   the answer to his last change never came: it may have been saved, so it is not called failed and has no Retry
//   saving   a change is on its way
//   stale   the draft is on an older version of the video (only Reset works)
//   draft    changes are saved in the draft; they are not in his video until Next: Post
//   video    the draft is the same as his video
export function chipOf({ saving = false, failed = false, unsure = false, dirty = false, stale = false } = {}) {
  if (failed) return { key: 'failed', retry: true };
  if (unsure) return { key: 'unsure', retry: false };
  if (saving) return { key: 'saving', retry: false };
  if (stale) return { key: 'stale', retry: false };
  return { key: dirty ? 'draft' : 'video', retry: false };
}
