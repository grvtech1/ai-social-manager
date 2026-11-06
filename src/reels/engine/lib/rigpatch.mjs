// rigpatch.mjs - the shared presenter rig (presenter/rig/muse-rig.js, used by other tools too) dissolves a pose change over 2 frames, new pose OVER the old
// one. With two different torsos that is a double exposure for 1-2 frames (jury, the approved 81 s reel: about 40 swaps, e.g. 19.23 s: a second torso, a see-through
// arm, two logos). The engine therefore serves the rig with the dissolve length taken from the spec (`presenter.fade`, seconds, default 0 = hard swap on
// one frame; the rig's squash-pop still plays, so the change reads as a deliberate pop). The shared file is never edited.
const U_LINE = 'const u = Math.min(1, Math.max(0, (t - t0) / FADE));';
const U_NEW = 'const FD = window.__poseFade != null ? window.__poseFade : 0; const u = FD > 0 ? Math.min(1, Math.max(0, (t - t0) / FD)) : 1;';

/** returns the patched source, or null when the rig changed shape and the patch no longer applies (the caller serves the original and warns) */
export function patchRig(src) {
  if (!src.includes(U_LINE)) return null;
  return src.replace(U_LINE, U_NEW);
}
