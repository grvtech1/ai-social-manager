// poseplan.mjs - pose by word meaning (P1.7), at AUTHORING time: the planner writes beats[].pose / beats[].poseEvents into the spec; page code does not change.
// Ported from Stage presenter/scheduler.js schedulePoses (snapshot vendor-stage/, 18 Nov 2026) with the R3 numbers of bar-v2 (a swap every 1.5-2.0 s):
// a dynamic programme picks the intent words (lib/intents.json) that the spacing can hit, least-recently-used fillers fill the rest, never the same pose twice
// in a row, never a pose that covers the mouth (facepalm, finger_lips), only poses with a bbox that fit the presenter zone (the R3 lint POSE rule), and a
// count_N pose only on a beat that says the digit N (the R3 lint POSECOUNT rule). Pure and deterministic: the same spec + words give the same plan.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAR_V2 } from '../bar-v2.mjs';
import { presenterPlan } from '../page/presenter-plan.js';
import { poseSchedule } from './spec.mjs';

const INT = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'intents.json'), 'utf8'));
export const INTENTS = INT.intents, PRIORITY = INT.priority, FILLERS = INT.fillers;
export const clean = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const WORD_TO_INTENT = (() => { const m = new Map(); for (const n of PRIORITY) for (const w of INTENTS[n].words) if (!m.has(w)) m.set(w, n); return m; })();
export const intentOf = (w) => WORD_TO_INTENT.get(clean(w)) || null;
const COUNT = /^count_([1-9])$/;

function fillable(g, lo, hi) { for (let k = 0; k <= 40; k++) if (g >= lo * (k + 1) - 1e-9 && g <= hi * (k + 1) + 1e-9) return true; return false; }
function fillers(a, b, lo, hi, starts) {
  let k = 0;
  while (k < 40 && !((b - a) >= lo * (k + 1) - 1e-9 && (b - a) <= hi * (k + 1) + 1e-9)) k++;
  const out = []; let prev = a;
  for (let j = 1; j <= k; j++) {
    const ideal = a + ((b - a) * j) / (k + 1);
    const snap = starts.filter((s) => Math.abs(s - ideal) <= 0.15 && s - prev >= lo && s - prev <= hi && fillable(b - s, lo, hi)).sort((x, y) => Math.abs(x - ideal) - Math.abs(y - ideal))[0];
    prev = snap ?? ideal; out.push(prev);
  }
  return out;
}

/** poses the planner may use: in the rig, with a bbox, fitting the presenter zone (plan.ok), not a silent pose */
export function allowedPoses(rigPoses, table, silent = BAR_V2.poses.silent) {
  return rigPoses.filter((p) => table[p] && !silent.includes(p) && presenterPlan(p, table).ok);
}

/**
 * words [{t, w}] (timeline caps), beats (spec beats), dur, rigPoses, table (pose bbox table) -> { schedule: [[t, pose, why]], beats: [{id, pose, poseEvents}], props: [[t, prop]] }
 * opts { minGap, maxGap, lead (s before the word), start (first pose) }
 */
// the DP plans 0.05 s inside the bar on both sides: toBeats() may move a swap by up to `edge` (0.05 s) onto a beat start
export function planPoses({ words, beats, dur, rigPoses, table }, { minGap = BAR_V2.poses.swapMinS + 0.05, maxGap = BAR_V2.poses.swapMaxS - 0.05, lead = 0.08, start = 'wave' } = {}) {
  const allowed = allowedPoses(rigPoses, table);
  if (allowed.length < 3) throw new Error(`only ${allowed.length} usable poses (need >= 3): build the pose bbox cache (lib/assets.mjs)`);
  const beatAt = (t) => beats.find((b) => t >= b.a - 1e-9 && t < b.b - 1e-9) || beats[beats.length - 1];
  const saysDigit = (b, n) => words.some((w) => w.t >= b.a - 0.02 && w.t < b.b && clean(w.w) === String(n));
  const usable = (p, t) => { const m = COUNT.exec(p); return allowed.includes(p) && (!m || saysDigit(beatAt(t), m[1])); };
  const end = dur - 0.5;
  const nodes = [{ t: 0, kind: 'start', pose: allowed.includes(start) ? start : allowed[0], w: 0 }];
  for (const w of words) {
    const it = intentOf(w.w), t = w.t - lead;
    if (it && t > minGap - 1e-9 && t < end && INTENTS[it].poses.some((p) => usable(p, t))) nodes.push({ t, kind: 'intent', it, word: w.w, w: 1 + (PRIORITY.length - PRIORITY.indexOf(it)) / 100 });
  }
  nodes.sort((a, b) => a.t - b.t);
  const best = nodes.map(() => -Infinity), from = nodes.map(() => -1); best[0] = 0;
  for (let i = 1; i < nodes.length; i++) for (let j = i - 1; j >= 0; j--) {
    if (nodes[i].t - nodes[j].t > maxGap * 41) break;
    if (best[j] > -Infinity && fillable(nodes[i].t - nodes[j].t, minGap, maxGap) && best[j] + nodes[i].w > best[i]) { best[i] = best[j] + nodes[i].w; from[i] = j; }
  }
  let last = 0, score = -Infinity;
  nodes.forEach((n, i) => { if (best[i] > score) { score = best[i]; last = i; } });
  const pathN = []; for (let i = last; i >= 0; i = from[i]) { pathN.unshift(nodes[i]); if (i === 0) break; }
  const starts = words.map((w) => w.t - lead), times = [];
  pathN.forEach((n, i) => { if (i > 0) fillers(pathN[i - 1].t, n.t, minGap, maxGap, starts).forEach((t) => times.push({ t, kind: 'filler' })); times.push(n); });
  for (let t = times[times.length - 1].t + minGap + 0.1; t < end; t += minGap + 0.1) times.push({ t, kind: 'filler' });

  const lastUse = new Map(allowed.map((p) => [p, -1e9])), schedule = [], props = [];
  let cur = null;
  const lru = (cands, t) => cands.filter((p) => p !== cur && usable(p, t)).sort((a, b) => lastUse.get(a) - lastUse.get(b) || allowed.indexOf(a) - allowed.indexOf(b))[0];
  for (const n of times) {
    let pose = null, why = n.kind;
    if (n.kind === 'start') pose = n.pose;
    else if (n.kind === 'intent') { pose = lru(INTENTS[n.it].poses, n.t); why = `${n.it}:${n.word}`; if (pose && INTENTS[n.it].prop) props.push([+n.t.toFixed(3), INTENTS[n.it].prop]); }
    if (!pose || pose === cur) { pose = lru(FILLERS, n.t) || lru(allowed, n.t); why = n.kind === 'intent' ? `filler(${n.word})` : 'filler'; }
    schedule.push([+n.t.toFixed(3), pose, why]); lastUse.set(pose, n.t); cur = pose;
  }
  return { schedule, beats: toBeats(schedule, beats), props };
}

/** a global schedule -> per beat {id, pose (in force at the beat start), poseEvents (strictly inside, >= edge from both ends)} */
export function toBeats(schedule, beats, edge = 0.05) {
  return beats.map((b) => {
    const before = schedule.filter((s) => s[0] <= b.a + edge);
    const pose = (before[before.length - 1] || schedule[0])[1];
    const ev = schedule.filter((s) => s[0] > b.a + edge && s[0] < b.b - edge).map((s) => [s[0], s[1]]);
    const out = []; let prev = pose;
    for (const e of ev) if (e[1] !== prev) { out.push(e); prev = e[1]; }
    return { id: b.id, pose, poseEvents: out };
  });
}

/** apply a plan to a raw spec (returns a NEW object; the input is not changed) */
export function applyPlan(raw, plan, { props = false } = {}) {
  const byId = new Map(plan.beats.map((b) => [b.id, b]));
  const beats = (raw.beats || []).map((b) => { const p = byId.get(b.id); return p ? { ...b, pose: p.pose, poseEvents: p.poseEvents } : { ...b }; });
  return { ...raw, beats, ...(props ? { presenter: { ...(raw.presenter || {}), propEvents: plan.props } } : {}) };
}

/** numbers of a planned spec: distinct poses, swaps, consecutive repeats, the gaps between pose changes */
export function planStats(raw) {
  const sched = poseSchedule(raw.beats || []);                       // consecutive repeats dropped (what the page shows)
  const gaps = sched.slice(1).map((s, i) => s[0] - sched[i][0]);
  // a poseEvent that repeats the pose already in force inside its beat
  const repeats = (raw.beats || []).reduce((n, b) => { let prev = b.pose; for (const e of b.poseEvents || []) { if (e[1] === prev) n++; prev = e[1]; } return n; }, 0);
  return { distinct: new Set(sched.map((s) => s[1])).size, swaps: sched.length, repeats, minGap: gaps.length ? +Math.min(...gaps).toFixed(3) : null, maxGap: gaps.length ? +Math.max(...gaps).toFixed(3) : null };
}
