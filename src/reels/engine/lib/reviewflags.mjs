// reviewflags.mjs - pure: what to look at in a rendered video, from its 10 fps series (lib/series.mjs). No browser, no pixels beyond the series.
//   flagsFromSeries({ m, mz, means }) -> [{ kind, t, dur?, msg }]  (t = seconds of the sample AFTER the step, same convention as muse-eval)
//   STILL     near-static run >= 1 s (diff < 0.5/255)           LOW2S    2 s window with mean motion < 3/255 (the bar's lowest-2 s)
//   FLASH     global dim / flash: a big step that changed brightness but not content (m / mz > 300), the metric-gaming "grey dip"
//   HARDFLIP  mean luma jumps by > 70/255 between two samples 0.1 s apart (a one-frame paper <-> dark flip)
import { BAR } from '../bar.mjs';

export function flagsFromSeries({ m, mz, means }) {
  const flags = [], T = (i) => +(i / 10 + 0.1).toFixed(1);
  // STILL runs
  let run = 0;
  for (let i = 0; i <= m.length; i++) {
    if (i < m.length && m[i] < BAR.stillDiff) { run++; continue; }
    if (run >= 10) flags.push({ kind: 'STILL', t: T(i - run), dur: run / 10, msg: `near-static for ${(run / 10).toFixed(1)} s from ${T(i - run)} s (bar: <= ${BAR.stillRunMaxS} s)` });
    run = 0;
  }
  // LOW2S: report each distinct stretch once (a window starts every 0.1 s: merge overlapping ones)
  let start = -1, last = -1;
  for (let i = 0; i + 20 <= m.length; i++) {
    let s = 0; for (let k = i; k < i + 20; k++) s += m[k];
    if (s / 20 < BAR.motionLow2s) { if (start < 0) start = i; last = i; } else if (start >= 0) { flags.push({ kind: 'LOW2S', t: T(start), dur: (last - start + 20) / 10, msg: `motion below ${BAR.motionLow2s}/255 over ${((last - start + 20) / 10).toFixed(1)} s from ${T(start)} s` }); start = -1; }
  }
  if (start >= 0) flags.push({ kind: 'LOW2S', t: T(start), dur: (last - start + 20) / 10, msg: `motion below ${BAR.motionLow2s}/255 over ${((last - start + 20) / 10).toFixed(1)} s from ${T(start)} s` });
  // FLASH and HARDFLIP
  for (let i = 0; i < m.length; i++) {
    if (m[i] > 20 && mz && m[i] > BAR.contentRatioMax * Math.max(mz[i], 1e-3)) flags.push({ kind: 'FLASH', t: T(i), msg: `global dim / flash at ${T(i)} s (pixels changed ${m[i].toFixed(0)}/255 but the picture did not): reads as a strobe` });
    if (means && Math.abs(means[i + 1] - means[i]) > 70) flags.push({ kind: 'HARDFLIP', t: T(i), msg: `one-frame luma jump ${means[i].toFixed(0)} -> ${means[i + 1].toFixed(0)} at ${T(i)} s (hard paper/dark flip): use a crossfade unless it is the point` });
  }
  return flags.sort((a, b) => a.t - b.t);
}
