// gate.mjs - measured gate for one rendered segment (ffmpeg decode + plain JS maths, no python). Numbers follow tools/qc/muse-eval.py:
// motion = mean abs luma difference between frames 0.1 s apart on a 90x160 picture; a "change" = a spike in that series.
// gateSegment() returns { ok, failures:[{check, t, msg}], metrics, series } - t is the first bad timecode in reel seconds (null = whole segment).
import { BAR } from '../bar.mjs';
import { SHOT_BAR } from '../bar-shot.mjs';
import { decodeRaw } from './ff.mjs';
import crypto from 'node:crypto';
import { lumaSeries, step, fromB64 } from './series.mjs';
import { presenterPlan } from '../page/presenter-plan.js';
import { poseTable } from './lint.mjs';
import { poseSchedule } from './spec.mjs';

const LW = 270, LH = 480;
export const POINTS = [[150, 1000], [900, 700], [540, 400], [100, 500], [980, 300]];       // muse-eval sample points (advice only)
const luma = (b, o) => (299 * b[o] + 587 * b[o + 1] + 114 * b[o + 2]) / 255000;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
// numpy's median (mean of the two middle values for an even count): the neighbourhood of a spike has 12 values, and muse-eval uses numpy; the upper-middle median above made the gate slightly stricter than the tool that measured the references
const medianNp = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

/** mean abs Y difference per 0.1 s step (muse-eval chain: fps=10, scale 90x160, yuv420p Y plane; identical to muse-eval's motion.txt, checked on v4) */
export const motionSeries = (file, opts = {}) => lumaSeries(file, opts).m;

/**
 * a "change" = a spike well above its own neighbourhood (works when the shot itself keeps moving), same rule as muse-eval's cuts.
 * With the content series mz (lib/series.mjs) a spike only counts when it changed CONTENT: a global dim / flash / grey dip moves every pixel
 * (m is large) but not the picture (mz stays ~0), so m / mz is > 900 there while genuine cuts on the approved 81 s reel stay <= 126 (median 53).
 */
export function changeSpikes(m, mz = null) {
  const out = []; let last = -9;
  for (let i = 0; i < m.length; i++) {
    const lo = Math.max(0, i - 6), hi = Math.min(m.length, i + 7), nb = [];
    for (let k = lo; k < hi; k++) if (k !== i) nb.push(m[k]);
    const t = i / 10 + 0.1;
    if (!(m[i] > Math.max(BAR.spikeFloor, BAR.spikeRatio * medianNp(nb)) && t - last > BAR.spikeGapS)) continue;
    if (mz && m[i] > BAR.contentRatioMax * Math.max(mz[i], 1e-3)) continue;      // brightness / contrast only: not a change
    out.push(+t.toFixed(1)); last = t;
  }
  return out;
}

/** previous segment's series + the step across the boundary + this segment's series (motion and content series, same length) */
export function joinSeries(pv, ser) {
  if (!pv) return { motion: ser.m, mz: ser.mz };
  const bridge = pv.last && ser.first ? step(pv.last, ser.first) : null;
  const unknown = new Float32Array(pv.motion.length).fill(1);                // legacy prev without a content series: its spikes count as before
  return {
    motion: Float32Array.from([...pv.motion, ...(bridge ? [bridge.m] : []), ...ser.m]),
    mz: Float32Array.from([...(pv.mz || unknown), ...(bridge ? [bridge.mz] : []), ...ser.mz]),
  };
}

function lumaFrames(file, ss, t) {
  const buf = decodeRaw(file, `fps=10,scale=${LW}:${LH}`, 'rgb24', ['-ss', String(ss), '-t', String(t)]);
  const fs = LW * LH * 3;
  return { buf, n: Math.floor(buf.length / fs), fs };
}

// background luma = median of the margin bands (left/right strips beside the hero, plus the empty strip above the chapter line)
function bandLuma(buf, base) {
  const v = [];
  const px = (x, y) => v.push(luma(buf, base + (y * LW + x) * 3));
  const sx = LW / 1080, sy = LH / 1920;
  for (let y = Math.floor(330 * sy); y < Math.floor(1250 * sy); y += 2) {
    for (let x = 0; x < Math.floor(20 * sx); x++) px(x, y);
    for (let x = Math.floor(1062 * sx); x < LW; x++) px(x, y);
  }
  for (let y = Math.floor(6 * sy); y < Math.floor(40 * sy); y++) for (let x = 0; x < LW; x += 3) px(x, y);
  return median(v);
}

function frameStats(buf, base) {
  let s = 0, s2 = 0; const n = LW * LH;
  for (let i = 0; i < n; i += 3) { const l = luma(buf, base + i * 3); s += l; s2 += l * l; }
  const c = Math.ceil(n / 3), mean = s / c;
  return { mean, std: Math.sqrt(Math.max(0, s2 / c - mean * mean)) };
}

function presenterRows(file, ss, t, fps) {
  const buf = decodeRaw(file, 'format=rgb24,crop=iw:1:0:ih-1', 'rgb24', ['-ss', String(ss), '-t', String(t)]);
  return { buf, n: Math.floor(buf.length / 3240), fps };
}

const shotReport = (r) => ({ ...r, headlineLines: [], presenter: null });         // a shot shows no headline and no presenter: only its text boxes are checked

export function checkBoxes(rep, add) {
  const t = rep.time;
  const hl = rep.headlineLines || [];
  if (hl.length > BAR.headline.maxLines) add('headline-lines', t, `headline wraps to ${hl.length} lines (max ${BAR.headline.maxLines})`);
  if (hl.length > 1 && hl.some((l) => l.length < 2)) add('headline-orphan', t, `headline has a one-word line: "${hl.find((l) => l.length < 2).join(' ')}"`);
  if (rep.presenter && rep.presenter.ok === false) add('presenter-scale', t, `pose ${rep.pose} draws the head too small (scale ${rep.presenter.s.toFixed(2)})`);
  for (const b of rep.boxes || []) {
    if (!b.vis) continue;
    if (b.ovf) add('text-overflow', t, `${b.name} overflows its box`);
    if (b.kind === 'text' && b.name !== 'headline' && b.font < BAR.minTextPx) add('text-size', t, `${b.name} is ${b.font}px (min ${BAR.minTextPx}px)`);
    if (b.name === 'headline') {
      if (b.font < BAR.headline.minWordPx) add('text-size', t, `headline words are ${b.font}px (min ${BAR.headline.minWordPx}px)`);
      if (b.y + b.h > BAR.heroBand[0]) add('safe-zone', t, `headline bottom ${Math.round(b.y + b.h)} reaches into the hero band (${BAR.heroBand[0]})`);
    }
    if (/^(strip|tracker|slot-|fact|headline)/.test(b.name) || b.kind === 'free') continue;
    const S = BAR.safe, right = b.x + b.w, bottom = b.y + b.h;
    if (b.x < S.x0 || right > S.x1 || b.y < S.y0) add('safe-zone', t, `${b.name} [${Math.round(b.x)},${Math.round(b.y)} -> ${Math.round(right)},${Math.round(bottom)}] leaves the safe zone`);
    if (b.kind === 'text' && bottom > S.textBottom) add('safe-zone', t, `text ${b.name} ends at y ${Math.round(bottom)} (> ${S.textBottom}: platform UI zone)`);
  }
}

/** the background luma range of a beat: its theme's, except a SHOT with params.bg "white" (a clip made to be multiplied over a desk's paper), which may be as bright as 1 */
export const lumaRange = (b, shot) => (shot && b.theme === 'paper' && b.params?.bg === 'white' ? [BAR.luma.paper[0], 1] : BAR.luma[b.theme]);

/**
 * file: segment mp4 (starts at reel time `from`). ps: pageSpec. reports: [{time, ...window.__report()}] sampled during render.
 * prev: the previous segment's series { motion, mz, last, stillIn } (rolling changes/min window; a shot's carried still run; a bare motion array still works). scale: 1 = full size,
 * 0.5 = a --preview render (crop boxes scaled, the full-width bottom-row check skipped). Returns the gate verdict + this segment's series.
 * profile: null = a reel; 'shot' = the app's one-beat b-roll (lib/shot-profile.mjs): shot floors for motion mean and still run (../bar-shot.mjs), the lowest-2-s motion only recorded,
 * no rolling changes/min, no presenter checks (frozen, bottom row, scale), no headline checks.
 */
export function gateSegment({ file, from, ps, reports = [], prev = null, fps = 30, dur, scale = 1, profile = null }) {
  const shot = profile === 'shot', lim = shot ? SHOT_BAR : BAR;
  const failures = [], add = (check, t, msg) => failures.push({ check, t: t === null ? null : +t.toFixed(2), msg });
  const ser = lumaSeries(file), m = ser.m;
  const pv = prev && !Array.isArray(prev) && !(prev instanceof Float32Array) ? prev : prev ? { motion: prev } : null;
  const span = dur ?? (m.length + 1) / 10;
  const metrics = { from, dur: +span.toFixed(2) };
  // the previous window + the step ACROSS the boundary (last sample of prev -> first sample of this one) + this window. The boundary step is part of every
  // rolling measure: without it a cut that lands on a boundary vanished from both neighbours (the approved 81 s reel: the engine read 38/min on 64-80 s, muse-eval 41).
  const { motion: joined, mz: joinedZ } = joinSeries(pv, ser);
  const offs = joined.length - m.length;                       // index in `joined` where this window's own steps start
  // motion
  const mean = m.reduce((a, b) => a + b, 0) / Math.max(1, m.length);
  metrics.motionMean = +mean.toFixed(2);
  // lowest 2 s and still runs are measured on the JOINED series: a 0.7 s freeze at the end of one window and 0.7 s at the start of the next is a 1.4 s freeze (review)
  let win = Infinity, winAt = 0;
  for (let i = Math.max(0, offs - 19); i + 20 <= joined.length; i++) { let s = 0; for (let k = i; k < i + 20; k++) s += joined[k]; if (s / 20 < win) { win = s / 20; winAt = (i - offs) / 10 + 0.1; } }
  metrics.motionLow2s = Number.isFinite(win) ? +win.toFixed(2) : null;
  if (mean < lim.motionMean && (!shot || span >= SHOT_BAR.motionMinWindowS)) add('motion-mean', null, `motion mean ${mean.toFixed(2)}/255 < ${lim.motionMean}`);   // a shot's 1-4 frame tail has no steps: its mean is 0, not a dead render
  if (!shot && Number.isFinite(win) && win < BAR.motionLow2s) add('motion-low2s', Math.max(from, from + winAt), `lowest 2 s window ${win.toFixed(2)} < ${BAR.motionLow2s} (starts here)`);
  // a shot also carries the still run from window to window (pv.stillIn = the run just before the previous window's own steps): with short windows (--seg 0.5) a freeze that spans
  // more than two windows was never measured, so five frozen windows passed (P06 Codex review M1). stillIn = this window's value of the same number, for the next window.
  let run = shot ? (pv?.stillIn ?? 0) : 0, best = 0, bestAt = 0, stillIn = run;
  joined.forEach((x, i) => { if (i === offs) stillIn = run; run = x < BAR.stillDiff ? run + 1 : 0; if (i >= offs && run > best) { best = run; bestAt = (i - run + 1 - offs) / 10 + 0.1; } });
  if (offs >= joined.length) stillIn = run;                  // a window with no steps of its own (the 1-4 frame tail): everything before it is the carry
  metrics.longestStillS = +(best / 10).toFixed(1);
  if (best / 10 > lim.stillRunMaxS) add('still-run', Math.max(from, from + bestAt), `frozen for ${(best / 10).toFixed(1)} s (max ${lim.stillRunMaxS} s) from here`);
  // changes/min over a rolling window (this segment + the one before, 16 s); only enforced when the window is >= 14 s
  const winS = Math.min(BAR.rollingChangesWindowS, joined.length / 10);
  const take = Math.round(winS * 10), from0 = Math.max(0, joined.length - take);
  const spikes = changeSpikes(joined.slice(from0), joinedZ.slice(from0));
  metrics.changesPerMin = +(spikes.length * 60 / winS).toFixed(1); metrics.changeWindowS = +winS.toFixed(1);
  if (!shot && winS >= 14 && metrics.changesPerMin < BAR.changesPerMinMin) add('changes-per-min', from, `${metrics.changesPerMin} changes/min over the last ${winS.toFixed(0)} s (< ${BAR.changesPerMinMin})`);
  // presenter region must never freeze (bottom-right block, 10 fps)
  const pm = shot ? [] : motionSeries(file, { crop: { x: 400 * scale, y: 1300 * scale, w: 680 * scale, h: 620 * scale } });      // a shot has no presenter: nothing to measure
  const pmean = pm.reduce((a, b) => a + b, 0) / Math.max(1, pm.length);
  metrics.presenterMotion = shot ? null : +pmean.toFixed(2);
  let pw = Infinity, pAt = 0;
  for (let i = 0; i + 20 <= pm.length; i++) { let s = 0; for (let k = i; k < i + 20; k++) s += pm[k]; if (s / 20 < pw) { pw = s / 20; pAt = i / 10 + 0.1; } }
  if (Number.isFinite(pw) && pw < BAR.presenterMotionMin) add('presenter-frozen', from + pAt, `presenter area moves ${pw.toFixed(2)}/255 over 2 s (min ${BAR.presenterMotionMin})`);
  // luma per beat + blank / black frames
  const { buf, n, fs } = lumaFrames(file, 0, span);
  let blank = null;
  for (let k = 0; k < n && !blank; k++) { const st = frameStats(buf, k * fs); if (st.mean < BAR.blank.meanBelow || st.std < BAR.blank.stdBelow) blank = { t: from + k / 10, ...st }; }
  if (blank) add('blank-frame', blank.t, `${blank.mean < BAR.blank.meanBelow ? 'black' : 'blank'} frame (mean ${blank.mean.toFixed(3)}, std ${blank.std.toFixed(3)})`);
  metrics.beats = [];
  for (const b of ps.beats) {
    const a = Math.max(b.a, from), z = Math.min(b.b, from + span);
    if (z - a < 0.3) continue;
    const times = z - a >= 1 ? [a + 0.35, (a + z) / 2, z - 0.15] : [(a + z) / 2];
    const vals = times.map((tt) => { const k = Math.min(n - 1, Math.max(0, Math.round((tt - from) * 10))); return bandLuma(buf, k * fs); });
    const med = median(vals), [lo, hi] = lumaRange(b, shot);
    metrics.beats.push({ id: b.id, theme: b.theme, luma: +med.toFixed(3) });
    if (med < lo || med > hi) add('luma', a, `beat ${b.id} (${b.theme}) background luma ${med.toFixed(3)} outside ${lo}-${hi}`);
  }
  // presenter bottom row at y1919 (pose box from the pose schedule)
  const rows = scale === 1 && !shot ? presenterRows(file, 0, span, fps) : { n: 0 };       // preview: 540 px wide, the 1080 px row maths does not apply
  const poses = poseSchedule(ps.beats), table = poseTable();
  let rowFail = null, minPx = Infinity;
  for (let k = 0; k < rows.n && !rowFail; k++) {
    const t = from + k / fps, base = k * 3240;
    let pose = poses[0][1]; for (const [pt, pn] of poses) if (pt <= t + 1e-9) pose = pn;
    const box = presenterPlan(pose, table).box;
    const bg = [0, 1, 2].map((c) => median(Array.from({ length: 100 }, (_, x) => rows.buf[base + (x * 3) + c])));
    let cnt = 0;
    for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(1080, Math.ceil(box.x2)); x++) {
      const o = base + x * 3; if (Math.abs(rows.buf[o] - bg[0]) + Math.abs(rows.buf[o + 1] - bg[1]) + Math.abs(rows.buf[o + 2] - bg[2]) > 40) cnt++;
    }
    minPx = Math.min(minPx, cnt);
    if (cnt < BAR.presenterRowMinPx) rowFail = { t, cnt };
  }
  metrics.presenterRowMinPx = Number.isFinite(minPx) ? minPx : null;
  if (rowFail) add('presenter-row', rowFail.t, `presenter is not flush with the bottom: only ${rowFail.cnt} px differ from the background on row ${BAR.presenterBottomRow}`);
  // text boxes (reports sampled while rendering)
  reports.forEach((r) => checkBoxes(shot ? shotReport(r) : r, add));
  metrics.reports = reports.length;
  failures.sort((x, y) => (x.t ?? -1) - (y.t ?? -1));
  return { ok: failures.length === 0, failures, metrics, motion: m, mz: ser.mz, first: ser.first, last: ser.last, spikes, stillIn };
}

/** hash of the bar numbers: a window gated against an older bar is not reused (review: verdicts used to survive a BAR change). profile 'shot' adds the shot numbers (../bar-shot.mjs); without a profile the value is the same as before */
export function barHash(profile = null) {
  return crypto.createHash('sha1').update(JSON.stringify(BAR) + 'gate-v1.1.1' + (profile === 'shot' ? JSON.stringify(SHOT_BAR) : '')).digest('hex').slice(0, 10);
}

/**
 * the rolling changes/min verdict of a cached window from stored series only (no video): used when the window before it was re-rendered after its own gate ran.
 * man = the window's manifest (motion, mz, firstY), prevMan = the previous window's manifest (motion, mz, lastY) or null. -> { changesPerMin, winS, fail }
 */
export function rollingRecheck(man, prevMan) {
  const ser = { m: Float32Array.from(man.motion), mz: man.mz?.length ? Float32Array.from(man.mz) : new Float32Array(man.motion.length).fill(1), first: man.firstY ? fromB64(man.firstY) : null };
  const pv = prevMan?.motion?.length ? { motion: Float32Array.from(prevMan.motion), mz: prevMan.mz?.length ? Float32Array.from(prevMan.mz) : null, last: prevMan.lastY ? fromB64(prevMan.lastY) : null } : null;
  const { motion: joined, mz: joinedZ } = joinSeries(pv, ser);
  const winS = Math.min(BAR.rollingChangesWindowS, joined.length / 10), from0 = Math.max(0, joined.length - Math.round(winS * 10));
  const changesPerMin = +(changeSpikes(joined.slice(from0), joinedZ.slice(from0)).length * 60 / winS).toFixed(1);
  const fail = winS >= 14 && changesPerMin < BAR.changesPerMinMin ? { check: 'changes-per-min', t: man.a, msg: `${changesPerMin} changes/min over the last ${winS.toFixed(0)} s (< ${BAR.changesPerMinMin}) after its neighbour was re-rendered` } : null;
  return { changesPerMin, winS: +winS.toFixed(1), fail };
}
