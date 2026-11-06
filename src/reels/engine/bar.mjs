// bar.mjs - the numbers the engine enforces (derived in BAR.md from references/_analysis/BAR-8-REFS-nov04.md). One place, used by
// lint-spec.mjs (before render), gate-segment.mjs (after every segment) and sheet.mjs (printed on the contact sheet).
export const BAR = {
  // pacing
  changesPerMinMin: 40,           // references: best 42-43, median 31; we start at 40
  maxBeatGapS: 3.2,               // no span between two visible changes (beat start, sub-event, pose change, slot landing) longer than this
  changeClusterS: 0.4,            // two changes closer than this count once
  minBeatS: 0.4,
  // theme mix
  lightShare: [0.55, 0.75],       // share of the duration on paper (light) beats
  luma: { paper: [0.82, 0.95], dark: [0.03, 0.12] },     // background luma (margin bands), PIL-L / 255
  // motion (muse-eval definitions: 10 fps, 90x160 luma, mean abs frame difference /255)
  motionMean: 6, motionLow2s: 3, stillDiff: 0.5, stillRunMaxS: 1.0, spikeFloor: 6.0, spikeRatio: 2.2, spikeGapS: 0.6,
  contentRatioMax: 300,           // a spike counts only if motion / content-change <= this (a global dim or flash is ~1000+; genuine cuts <= 126, the approved 81 s reel)
  blank: { meanBelow: 0.02, stdBelow: 0.012 },            // luma mean / std of a frame: black or blank
  presenterMotionMin: 0.15,       // mean abs difference (/255, 10 fps) inside the presenter box: it must never freeze
  // headline
  headline: { minWords: 2, maxWords: 7, maxKeys: 1, maxLines: 2, minWordPx: 64, minKeyPx: 80 },
  // text + zones (frame px)
  minTextPx: 22, safe: { x0: 24, x1: 1056, y0: 40, textBottom: 1632 }, heroBand: [330, 1200],
  // presenter
  presenterBottomRow: 1919, presenterRowMinPx: 120, distinctPosesMin: 8, poseChangeEveryBeats: 2,
  // mouth
  mouth: { maxChangesPerS: 6, minHoldS: 0.12 },
  // audio
  lufs: -14, lufsTol: 1, tpMax: -1.5,
  // changes detector window used by the per-segment gate (segment + the previous one, 16 s)
  rollingChangesWindowS: 16,
};
export const THEMES = ['paper', 'dark'];
export const TRANSITIONS = ['cut', 'wipe', 'crossfade'];
export const MOUTH_MODES = ['schedule', 'closed', 'small'];
export const BUILTIN_SCENES = ['_placeholder'];
