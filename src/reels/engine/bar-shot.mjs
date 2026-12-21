// bar-shot.mjs - the numbers of the SHOT profile: the app's one-beat hero3d / repair3d b-roll (recognised by lib/shot-profile.mjs, linted by lib/lint-shot.mjs,
// gated by lib/gate.mjs with profile 'shot'). They live HERE and never inside BAR (bar.mjs): any change to BAR changes barHash() and every cached reel window would have
// to be gated again. barHash('shot') (lib/gate.mjs) adds these numbers, so only shot windows are re-gated when they change.
// FROZEN 21 Dec 2026 from the first measured hero3d render (9 s, window 0-8 s, swiftshader; test/browser.shot.test.mjs prints the gate numbers; probe scripts kept in the lead's scratch):
//   motion mean 0.77/255 in window 0-8 s (lowest 2 s 0.66, frame steps 0.45-1.10) and 0.82 in the 8-9 s tail window, longest still run 0.5 s / 0 s, luma 0.893 (paper).
//   The film grain redraws 10 times a second (page/motion.js), so a scene frozen with a live grain still reads ~0.5 (paper bands 0.47-0.64): a frame-wide floor cannot tell
//   "grain only" from "slow camera" with any margin. A clip with no change at all (time not advancing: the real dead render) reads 0.000 (ffmpeg loop of one frame, 8 s).
//   So the floors below only fail a DEAD render, never a living shot: 0.3 sits between 0.000 and the grain-only 0.45, far under the measured 0.77. The app runs shots with --gate on,
//   so a floor that fails a good preview costs more than a frozen-scene-with-grain that slips through (the app's own lane gates and the eye check cover that).
//   A window shorter than motionMinWindowS (the tail of a shot of 8.03-8.15 s is 1-4 frames, which have no 10 fps motion step at all: the mean reads 0) is not judged on the motion mean.
//   The lowest-2-s motion window is recorded in the gate metrics only: it has no floor for a shot. One hero3d sample: the in-app repair3d render (S5b) re-checks the numbers.
export const SHOT_BAR = Object.freeze({
  size: Object.freeze([1080, 1920]),   // the hero band constants of templates/hero3d.js:10 assume it; the app writes it (A/src/reels/spec-from-line.js:55)
  fps: 30,                             // the app's constant (A/src/reels/spec-from-line.js:8); the engine also runs 60 (lib/spec.mjs:53), a shot does not: SHOT-FPS rejects it
  minDurS: 1, maxDurS: 15,             // the app's SHOT_SECONDS (A/src/reels/spec-from-line.js:16): up to two engine windows (8 s + 7 s)
  heroLetters: 8,                      // templates/hero3d.js:17 cuts the word to 8 letters; the app's validator (A/src/reels/spec-from-line.js:40) allows the same
  motionMean: 0.3,                     // FROZEN, measured (reel floor BAR.motionMean = 6): dead render 0.000, grain only >= 0.45, hero3d 0.77 / 0.82
  motionMinWindowS: 1,                 // a window shorter than this is not judged on the motion mean (too few 10 fps steps; 4 frames or fewer have none)
  stillRunMaxS: 1.5,                   // FROZEN, measured (reel limit BAR.stillRunMaxS = 1.0): hero3d longest still run 0.5 s (steps under BAR.stillDiff 0.5); a dead render is still for the whole clip
  hide: 'pres,head,trk,strip',         // keys of HIDE_CSS in page/engine.js: presenter, headline, tracker, chapter strip (the grain overlay stays: part of the look). Here, so barHash('shot') covers it
});
