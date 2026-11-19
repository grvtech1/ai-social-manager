// rigpatch.mjs - the shared presenter rig (presenter/rig/muse-rig.js, used by other tools too) dissolves a pose change over 2 frames, new pose OVER the old
// one. With two different torsos that is a double exposure for 1-2 frames (jury, the approved 81 s reel: about 40 swaps, e.g. 19.23 s: a second torso, a see-through
// arm, two logos). The engine therefore serves the rig with the dissolve length taken from the spec (`presenter.fade`, seconds, default 0 = hard swap on
// one frame; the rig's squash-pop still plays, so the change reads as a deliberate pop). The shared file is never edited.
// v1.3b: the breathing and sway amplitudes are scaled by window.__idle (spec presenter.idle, 0..1; set by page/engine.js only when the spec has it). Unset = 1, and
// x * 1 is exact in floating point, so the default picture is byte-identical to the unpatched lines.
const U_LINE = 'const u = Math.min(1, Math.max(0, (t - t0) / FADE));';
const U_NEW = 'const FD = window.__poseFade != null ? window.__poseFade : 0; const u = FD > 0 ? Math.min(1, Math.max(0, (t - t0) / FD)) : 1;';
const B_LINE = 'const breath = 1 + 0.006 * Math.sin((2 * Math.PI * t) / 3.3);';
const B_NEW = 'const IA = window.__idle != null ? window.__idle : 1; const breath = 1 + 0.006 * IA * Math.sin((2 * Math.PI * t) / 3.3);';
const S_LINE = 'const sway = 0.5 * Math.sin((2 * Math.PI * t) / 5.3);';
const S_NEW = 'const sway = 0.5 * IA * Math.sin((2 * Math.PI * t) / 5.3);';

/** returns the patched source, or null when the rig changed shape and the patch no longer applies (the caller serves the original and warns) */
export function patchRig(src) {
  if (![U_LINE, B_LINE, S_LINE].every((l) => src.includes(l))) return null;
  return src.replace(U_LINE, U_NEW).replace(B_LINE, B_NEW).replace(S_LINE, S_NEW);
}
