// mouth.mjs - Rhubarb cues -> a 3-state mouth schedule (policy: look/v2/MOUTH-POLICY-r7.md). Pure functions, no I/O.
//   closed (X)  pauses >= 0.15 s, M/B/P            small (B)  the default talking state (Rhubarb B E G H, short C/D)
//   wide   (D)  Rhubarb C/D on a stressed word or a number, never next to closed without a small frame between
//   oo     (F)  Rhubarb F that lasts >= 0.12 s     E, G, H are never drawn.
// Every state is held >= 4 frames (0.133 s at 30 fps) and no 1-second window holds more than 6 state changes.
import { BAR_V2 } from '../bar-v2.mjs';
export const SHAPE_INDEX = { X: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8 };
export const STATE_IDX = { closed: 0, small: 2, wide: 4, oo: 6 };
export const STATE_OF_IDX = { 0: 'closed', 2: 'small', 4: 'wide', 6: 'oo' };
export const MIN_HOLD_S = 0.12, PAUSE_S = 0.15, MAX_CHANGES_PER_S = 6;
export const minHoldFrames = (fps) => Math.max(4, Math.ceil(MIN_HOLD_S * fps - 1e-9));

function rawState(cue, stressed) {
  const dur = cue.end - cue.start;
  switch (cue.value) {
    case 'A': return 'closed';
    case 'X': return dur >= PAUSE_S ? 'closed' : 'small';
    case 'C': case 'D': return stressed((cue.start + cue.end) / 2) ? 'wide' : 'small';
    case 'F': return dur >= MIN_HOLD_S ? 'oo' : 'small';
    default: return 'small';
  }
}

const toRuns = (st) => {
  const runs = [];
  st.forEach((s, f) => { if (runs.length && runs[runs.length - 1].s === s) runs[runs.length - 1].n++; else runs.push({ s, n: 1 }); });
  return runs;
};
const mergeSame = (runs) => runs.reduce((o, r) => { if (o.length && o[o.length - 1].s === r.s) o[o.length - 1].n += r.n; else o.push({ ...r }); return o; }, []);

// absorb run i into its longer neighbour (ties: the previous one)
function absorb(runs, i) {
  const prev = runs[i - 1], next = runs[i + 1];
  const into = !next || (prev && prev.n >= next.n) ? i - 1 : i + 1;
  const out = runs.map((r) => ({ ...r }));
  out[into].n += out[i].n;
  out.splice(i, 1);
  return mergeSame(out);
}

function fuseShort(runs, minF) {
  let r = mergeSame(runs);
  for (let guard = 0; guard < 10000; guard++) {
    let k = -1, best = Infinity;
    r.forEach((x, i) => { if (x.n < minF && r.length > 1 && x.n < best) { best = x.n; k = i; } });
    if (k < 0) return r;
    r = absorb(r, k);
  }
  return r;
}

// wide <-> closed must pass through a small frame block (>= minF frames), else the wide becomes small
function separateWideClosed(runs, minF) {
  const out = [];
  runs.forEach((r, i) => {
    const prev = out[out.length - 1];
    if (prev && ((prev.s === 'closed' && r.s === 'wide') || (prev.s === 'wide' && r.s === 'closed'))) {
      const wide = prev.s === 'wide' ? prev : r;
      if (wide.n >= 2 * minF) { // give the small block the wide run's frames next to the closed run
        if (prev.s === 'wide') { prev.n -= minF; out.push({ s: 'small', n: minF }, { ...r }); } else { out.push({ s: 'small', n: minF }, { ...r, n: r.n - minF }); }
        return;
      }
      if (wide === prev) { prev.s = 'small'; out.push({ ...r }); } else out.push({ s: 'small', n: r.n });   // too short to split: it becomes small
      return;
    }
    out.push({ ...r });
  });
  return mergeSame(out);
}

function worstWindow(runs, fps) {
  const bounds = []; let f = 0;
  runs.forEach((r, i) => { if (i > 0) bounds.push(f); f += r.n; });
  let worst = { count: 0, at: 0 };
  for (let i = 0; i < bounds.length; i++) {
    const count = bounds.filter((b) => b >= bounds[i] && b < bounds[i] + fps).length;
    if (count > worst.count) worst = { count, at: bounds[i] };
  }
  return { ...worst, bounds };
}

function capRate(runs, fps, minF) {
  let r = runs;
  for (let guard = 0; guard < 2000; guard++) {
    const w = worstWindow(r, fps);
    if (w.count <= MAX_CHANGES_PER_S) return r;
    let f = 0, k = -1, best = Infinity;                       // shortest run that starts inside the busy window
    r.forEach((x, i) => { if (i > 0 && f >= w.at - 1 && f < w.at + fps && x.n < best) { best = x.n; k = i; } f += x.n; });
    r = separateWideClosed(fuseShort(absorb(r, k), minF), minF);
  }
  return r;
}

/** cues: [{start,end,value}], stressed: (t)=>bool. Returns [{s, n}] runs covering exactly nFrames frames. */
export function buildRuns(cues, { fps, nFrames, stressed = () => false }) {
  const st = []; let ci = 0;
  for (let f = 0; f < nFrames; f++) {
    const tc = (f + 0.5) / fps;
    while (ci < cues.length - 1 && cues[ci].end <= tc) ci++;
    const cue = cues[ci];
    st.push(cue && tc >= cue.start && tc < cue.end + 1e-6 ? rawState(cue, stressed) : 'closed');
  }
  const minF = minHoldFrames(fps);
  let r = toRuns(st);
  for (let pass = 0; pass < 6; pass++) {
    const before = JSON.stringify(r);
    r = capRate(separateWideClosed(fuseShort(r, minF), minF), fps, minF);
    if (JSON.stringify(r) === before) break;
  }
  return r;
}

export const runsToFrames = (runs) => runs.flatMap((r) => Array(r.n).fill(STATE_IDX[r.s]));

/**
 * v1.3 mouth guard (P1.4, opt-in): catches a mouth that does not follow the voice. frames: state indices per video frame; env: voice RMS per `hop` s
 * (lib/ff.mjs envelope); cues: the Rhubarb cues (null for a voice-built mouth). A frame is voiced when its level is within voicedDb of the loudest frame.
 * FAIL: silent voice (loudest frame < -60 dBFS), no voiced audio, fewer than cuesPerVoicedS non-rest cues per voiced second (Rhubarb mouths only),
 * open share of the voiced frames < voicedOpenMin. WARN: correlation of mouth opening and voice level at lag 0 < corrWarn.
 */
export function mouthGuard(frames, { fps, env, cues = null, hop = 0.01, bar = BAR_V2.mouthGuard }) {
  const errors = [], warnings = [];
  if (!env || !env.length) return { ok: false, errors: ['no voice level (empty or unreadable voice file)'], warnings };
  const per = 1 / fps / hop, n = Math.min(frames.length, Math.floor(env.length / per));
  const lvl = new Float64Array(n);
  for (let f = 0; f < n; f++) { const a = Math.floor(f * per), b = Math.max(a + 1, Math.floor((f + 1) * per)); let s = 0; for (let k = a; k < b; k++) s += env[k] * env[k]; lvl[f] = Math.sqrt(s / (b - a)); }
  const db = Array.from(lvl, (v) => 20 * Math.log10(v + 1e-9)), top = Math.max(...db, -Infinity);
  if (!(top >= -60)) return { ok: false, errors: [`silent voice: loudest frame ${Number.isFinite(top) ? top.toFixed(1) : '-inf'} dBFS (< -60)`], warnings, voicedS: 0 };
  const voiced = db.map((v) => v - top >= bar.voicedDb), nv = voiced.filter(Boolean).length, voicedS = nv / fps;
  if (!nv) errors.push('no voiced frames');
  const open = voiced.reduce((a, v, f) => a + (v && frames[f] > 0 ? 1 : 0), 0) / Math.max(1, nv);
  if (nv && open < bar.voicedOpenMin) errors.push(`only ${(100 * open).toFixed(1)}% of voiced frames have an open mouth (< ${100 * bar.voicedOpenMin}%)`);
  let cueRate = null;
  if (cues) {
    const talk = cues.filter((c) => c.value !== 'X').length;
    cueRate = voicedS > 0 ? talk / voicedS : 0;
    if (cueRate < bar.cuesPerVoicedS) errors.push(`${talk} mouth cue(s) for ${voicedS.toFixed(1)} s of voiced audio (< 1 per ${(1 / bar.cuesPerVoicedS).toFixed(0)} s): wrong or empty cue file`);
  }
  const x = frames.slice(0, n), mx = x.reduce((a, v) => a + v, 0) / Math.max(1, n), my = lvl.reduce((a, v) => a + v, 0) / Math.max(1, n);
  let sxy = 0, sxx = 0, syy = 0; for (let f = 0; f < n; f++) { const dx = x[f] - mx, dy = lvl[f] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  const corr = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  if (corr < bar.corrWarn) warnings.push(`mouth opening and voice level correlate ${corr.toFixed(2)} at lag 0 (< ${bar.corrWarn})`);
  return { ok: errors.length === 0, errors, warnings, voicedS: +voicedS.toFixed(2), voicedOpen: +open.toFixed(3), cuesPerVoicedS: cueRate === null ? null : +cueRate.toFixed(2), corr: +corr.toFixed(3) };
}

/** Measured gate on a frame-index array (0 closed, 2 small, 4 wide, 6 oo). Returns numbers + a list of errors. opts.guard = {env, bar?} adds the v1.3 mouth guard (field `guard`). */
export function gateFrames(frames, { fps, cues = null, guard = null }) {
  const errors = [];
  const runs = toRuns(frames.map((v) => STATE_OF_IDX[v] || `bad${v}`));
  const bad = runs.filter((r) => r.s.startsWith('bad'));
  if (bad.length) errors.push(`state outside {closed,small,wide,oo}: ${bad[0].s}`);
  const minRunS = Math.min(...runs.map((r) => r.n / fps));
  if (minRunS < MIN_HOLD_S - 1e-9) errors.push(`a state is held ${minRunS.toFixed(3)} s (< ${MIN_HOLD_S} s)`);
  const w = worstWindow(runs, fps);
  if (w.count > MAX_CHANGES_PER_S) errors.push(`${w.count} state changes within 1 s at ${(w.at / fps).toFixed(2)} s (> ${MAX_CHANGES_PER_S})`);
  let wideClosed = 0, f = 0;
  runs.forEach((r, i) => { const p = runs[i - 1]; if (p && ((p.s === 'wide' && r.s === 'closed') || (p.s === 'closed' && r.s === 'wide'))) wideClosed++; f += r.n; });
  if (wideClosed) errors.push(`${wideClosed} direct wide<->closed jump(s)`);
  const res = { frames: frames.length, runs: runs.length, minRunS: +minRunS.toFixed(3), maxChangesPerS: w.count, wideClosedJumps: wideClosed,
    stateFrames: Object.fromEntries(['closed', 'small', 'wide', 'oo'].map((s) => [s, runs.filter((r) => r.s === s).reduce((a, r) => a + r.n, 0)])) };
  if (cues) {                                    // F count only on real oo cues, pauses closed
    const oo = cues.filter((c) => c.value === 'F' && c.end - c.start >= MIN_HOLD_S);
    let ooBad = 0, ooFrames = 0, pauseFrames = 0, pauseClosed = 0, fr = 0;
    runs.forEach((r) => { if (r.s === 'oo') { const t0 = fr / fps, t1 = (fr + r.n) / fps; ooFrames += r.n; if (!oo.some((c) => c.start < t1 && c.end > t0)) ooBad++; } fr += r.n; });
    cues.filter((c) => c.value === 'X' && c.end - c.start >= PAUSE_S).forEach((c) => {
      for (let k = Math.ceil((c.start + 0.1) * fps); k < Math.floor((c.end - 0.1) * fps); k++) { pauseFrames++; if (frames[k] === STATE_IDX.closed) pauseClosed++; }
    });
    res.ooRuns = runs.filter((r) => r.s === 'oo').length; res.ooOnNonOoCue = ooBad;
    res.pauseClosedPct = pauseFrames ? +(100 * pauseClosed / pauseFrames).toFixed(1) : 100;
    if (ooBad) errors.push(`${ooBad} oo run(s) without a Rhubarb F cue >= ${MIN_HOLD_S} s`);
    if (res.pauseClosedPct < 90) errors.push(`only ${res.pauseClosedPct}% of pause frames (>= ${PAUSE_S} s) are closed`);
  }
  if (guard) {                                   // v1.3 opt-in: absent = the gate above, unchanged
    const g = mouthGuard(frames, { fps, env: guard.env, cues, ...(guard.bar ? { bar: guard.bar } : {}) });
    res.guard = g;
    g.errors.forEach((e) => errors.push(`guard: ${e}`));
  }
  return { ok: errors.length === 0, errors, ...res };
}

/** words -> stress test. caps: timeline caps; env: rms per 10 ms. A word is stressed when it holds a digit or its peak is >= 1.25x its unit's median. */
export function makeStressed(caps, env, hop = 0.01) {
  const spans = [];
  for (const c of caps || []) {
    const ws = c.words || [];
    const peaks = ws.map((w, i) => {
      const a = Math.floor(w.t / hop), b = Math.max(a + 1, Math.floor((i + 1 < ws.length ? ws[i + 1].t : c.b) / hop));
      const seg = Array.from(env.slice(a, b)).sort((x, y) => x - y);
      return seg.length ? seg[Math.floor(0.9 * (seg.length - 1))] : 0;
    });
    const med = [...peaks].sort((x, y) => x - y)[Math.floor(peaks.length / 2)] || 0;
    ws.forEach((w, i) => spans.push({ a: w.t, b: i + 1 < ws.length ? ws[i + 1].t : c.b, st: /\d/.test(w.w) || (med > 0 && peaks[i] >= 1.25 * med) }));
  }
  spans.sort((x, y) => x.a - y.a);
  return (t) => {
    let lo = 0, hi = spans.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (spans[m].b <= t) lo = m + 1; else if (spans[m].a > t) hi = m - 1; else return spans[m].st; }
    return false;
  };
}

export const runsToJson = (runs) => { let f = 0; return runs.map((r) => { const o = [f, r.n, STATE_IDX[r.s]]; f += r.n; return o; }); };
export function framesFromJson(j) {
  const out = new Array(j.frames).fill(0);
  for (const [f0, n, idx] of j.runs) for (let k = 0; k < n && f0 + k < out.length; k++) out[f0 + k] = idx;
  return out;
}
