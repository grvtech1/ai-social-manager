// qcv2.mjs - the measuring side of v1.3 (pace-check.mjs): pure maths on decoded frames + thin wrappers that run the tools.
//   hookFrames(frames, {fps, themes})  port of hook.py (vendor-stage/qc/hook.py, sha in vendor-stage/SNAPSHOT.txt) + a luma-spread test for dark frames
//   loopSeam(first, last)              port of loop.py (the band and the full-frame mean abs grey difference, last frame vs first)
//   runStagePace(video, opts)          tools/qc/stage-pace.py with the R3 boxes; ANY failure to measure (spawn error, crash, no/broken JSON) is status 'error' = a FAIL
//   igHits(S, reports)                 text boxes inside the Instagram UI zones: the engine's own chrome (tracker) + optional sampled scene boxes
//   headBox(poses, rig, table)         union of the head boxes of the poses used (info only: the gate uses the fixed BAR_V2 face box, plan 9.3 #7)
// Frames are Uint8Array/Int16Array of W x H grey pixels (270 x 480 = the 1080x1920 frame at 1/4, area-scaled), like the Python tools.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BAR_V2 } from '../bar-v2.mjs';
import { presenterPlan } from '../page/presenter-plan.js';
import { TRACKER } from '../page/tracker.js';

export const W = 270, H = 480;
const Q = 4;                                                         // 1080 / 270
const B = BAR_V2.band;
export const BAND = [Math.floor(B.y0 / Q), Math.floor(B.y1 / Q)], INK_X = [Math.floor(B.x0 / Q), Math.floor(B.x1 / Q)], PAPER_X = [0, Math.floor(48 / Q)];
const INK_DIFF = 40, MOVE_DIFF = 20, MOVE_SHARE = 0.003;
const r = (x, d) => +x.toFixed(d);

function median(vals) {
  const s = Float64Array.from(vals).sort(), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** hook.py ink: share of band pixels (x 96-984) that differ by > 40 grey levels from the paper colour sampled in the side margins */
export function ink(fr) {
  const margin = [];
  for (let y = BAND[0]; y < BAND[1]; y++) {
    for (let x = PAPER_X[0]; x < PAPER_X[1]; x++) margin.push(fr[y * W + x]);
    for (let x = W - PAPER_X[1]; x < W; x++) margin.push(fr[y * W + x]);
  }
  const paper = median(margin);
  let hit = 0, n = 0;
  for (let y = BAND[0]; y < BAND[1]; y++) for (let x = INK_X[0]; x < INK_X[1]; x++) { n++; if (Math.abs(fr[y * W + x] - paper) > INK_DIFF) hit++; }
  return hit / n;
}

/** luma spread (population std, grey levels) of the band: on a dark 3D beat "ink against paper" means nothing; a lit object makes the spread high */
export function bandStd(fr) {
  let s = 0, s2 = 0, n = 0;
  for (let y = BAND[0]; y < BAND[1]; y++) for (let x = INK_X[0]; x < INK_X[1]; x++) { const v = fr[y * W + x]; s += v; s2 += v * v; n++; }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m));
}

function moved(fr, f0) {
  let hit = 0, n = 0;
  for (let y = BAND[0]; y < BAND[1]; y++) for (let x = INK_X[0]; x < INK_X[1]; x++) { n++; if (Math.abs(fr[y * W + x] - f0[y * W + x]) > MOVE_DIFF) hit++; }
  return hit / n >= MOVE_SHARE;
}

/** frames: grey W x H frames of 0-3 s; themes[i] 'paper' | 'dark' (from the spec beat at that time). Returns the hook.py numbers + the dark-safe verdicts. */
export function hookFrames(frames, { fps, themes = [] }) {
  if (!Array.isArray(frames) || frames.length < 2) throw new Error('hookFrames: fewer than 2 frames decoded');
  if (!(fps > 0)) throw new Error('hookFrames: fps must be > 0');
  const F = BAR_V2.hook.frames;
  const inks = frames.map(ink), stds = frames.map(bandStd);
  let motionT = null;
  for (let i = 1; i < frames.length; i++) if (moved(frames[i], frames[0])) { motionT = r(i / fps, 3); break; }
  let k = 0; inks.forEach((v, i) => { if (v < inks[k]) k = i; });
  const theme = (i) => themes[i] || 'paper';
  const filled = (i) => (theme(i) === 'dark' ? stds[i] >= F.darkStdMin : inks[i] >= F.inkMinMin);
  const empty = frames.map((_, i) => i).filter((i) => !filled(i));
  const darkIdx = frames.map((_, i) => i).filter((i) => theme(i) === 'dark');
  const ok0 = theme(0) === 'dark' ? stds[0] >= F.darkStdMin : inks[0] >= F.ink0Min;
  return {
    fps, frames: frames.length, theme0: theme(0),
    ink0: r(inks[0], 4), ink_min: r(inks[k], 4), ink_min_t: r(k / fps, 3), motion_t: motionT,
    std0: r(stds[0], 2), dark_frames: darkIdx.length, dark_std_min: darkIdx.length ? r(Math.min(...darkIdx.map((i) => stds[i])), 2) : null,
    empty_frames: empty.length, first_empty_t: empty.length ? r(empty[0] / fps, 3) : null,
    ok: { frame0: ok0, motion: motionT !== null && motionT <= F.motionMaxS, never_empty: empty.length === 0 },
  };
}

/** loop.py: mean abs grey difference, last frame vs first frame, in the band and over the full frame */
export function loopSeam(first, last) {
  if (!first || !last || first.length !== W * H || last.length !== W * H) throw new Error(`loopSeam: two ${W}x${H} frames needed`);
  let band = 0, nb = 0, full = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.abs(last[y * W + x] - first[y * W + x]); full += d;
    if (y >= BAND[0] && y < BAND[1] && x >= INK_X[0] && x < INK_X[1]) { band += d; nb++; }
  }
  return { band: r(band / nb, 2), full: r(full / (W * H), 2), ok: band / nb <= BAR_V2.loop.seamBandMax };
}

/** raw grey bytes -> list of W*H frames (a short read = fewer frames, never a partial one) */
export function splitFrames(buf) {
  const n = Math.floor(buf.length / (W * H)), out = [];
  for (let i = 0; i < n; i++) out.push(buf.subarray(i * W * H, (i + 1) * W * H));
  return out;
}

export const boxArg = (b) => b.map((v) => Math.round(v)).join(',');

/**
 * stage-pace.py on a video. opts { py, script, face [x,y,w,h], stage [x,y,w,h], tmpDir, run (spawnSync stand-in for tests) } ->
 * { status: 'ok' | 'error', exit, json?, error? }. Exit 0 / 1 of the tool = it measured (pass / fail); anything else, or a missing / broken / incomplete JSON = 'error'.
 */
export function runStagePace(video, { py, script, face = BAR_V2.boxes.face, stage = BAR_V2.boxes.stage, tmpDir = os.tmpdir(), run = spawnSync } = {}) {
  const out = path.join(tmpDir, `stage-pace-${process.pid}-${Date.now() % 1e9}.json`);
  try {
    const p = run(py, ['-X', 'utf8', script, video, '--face', boxArg(face), '--stage', boxArg(stage), '--json', out],
      { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, maxBuffer: 1 << 26 });
    if (p.error) return { status: 'error', error: `stage-pace could not start: ${p.error.message}` };
    if (p.status !== 0 && p.status !== 1) return { status: 'error', exit: p.status, error: `stage-pace exit ${p.status}: ${String(p.stdout || '').trim().split('\n').pop()} ${String(p.stderr || '').trim().slice(-300)}`.trim() };
    let json;
    try { json = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { return { status: 'error', exit: p.status, error: `stage-pace wrote no readable JSON (${e.code || e.message})` }; }
    const need = ['max_stage_gap_s', 'dead_share', 'stage_active_share', 'face_moving_share'];
    const miss = need.filter((k) => typeof json[k] !== 'number' || !Number.isFinite(json[k]));
    if (miss.length) return { status: 'error', exit: p.status, error: `stage-pace JSON lacks ${miss.join(', ')}` };
    return { status: 'ok', exit: p.status, json };
  } finally { fs.rmSync(out, { force: true }); }
}

/** stage-pace numbers -> gate rows against BAR_V2.pace (a tool error gives four FAIL rows, never a pass) */
export function paceRows(sp) {
  const P = BAR_V2.pace;
  const defs = [['pace: stage gap', 'max_stage_gap_s', '<=', P.maxStageGapS, 's'], ['pace: dead frames', 'dead_share', '<=', P.deadMax, '%'],
    ['pace: stage active', 'stage_active_share', '>=', P.activeMin, '%'], ['pace: face moving', 'face_moving_share', '>=', P.faceMin, '%']];
  return defs.map(([name, key, op, lim, unit]) => {
    if (sp.status !== 'ok') return { name, ok: false, value: 'not measured', bar: `${op} ${lim}`, error: sp.error };
    const v = sp.json[key], ok = op === '<=' ? v <= lim : v >= lim;
    const shown = unit === 's' ? `${v.toFixed(2)} s` : `${(v * 100).toFixed(1)}%`;
    return { name, ok, value: key === 'max_stage_gap_s' && sp.json.max_stage_gap_at_s ? `${shown} @${sp.json.max_stage_gap_at_s.join('-')}` : shown, bar: `${op} ${unit === 's' ? `${lim} s` : `${lim * 100}%`}` };
  });
}

/** the head box of one pose in frame px, from the rig's face metadata (canvas.master_origin, canvas.scale, canvas.face) and the presenter plan */
export function poseHeadBox(pose, rig, table) {
  const pf = rig.poses?.[pose]?.face, cv = rig.canvas;
  if (!pf || !cv) return null;
  const plan = presenterPlan(pose, table);
  const cx = (pf.cx - cv.master_origin[0]) * cv.scale, cy = (pf.cy - cv.master_origin[1]) * cv.scale, gw = cv.face[2] * (pf.s || 1);
  const w = 1.25 * gw, h = 1.35 * gw;                                           // head = 1.25 x glasses wide, 1.35 x tall (hair to chin) [estimate]
  const x0 = cx - w / 2, y0 = cy - 0.6 * h;
  const toX = (x) => plan.left + x * plan.s, toY = (y) => 1920 + 14 - (808 - y) * plan.s;
  return [toX(x0), toY(y0), toX(x0 + w), toY(y0 + h)];
}

/** union of the head boxes of the given poses -> [x, y, w, h] (rounded), or null */
export function headBox(poses, rig, table) {
  const bs = [...new Set(poses)].map((p) => poseHeadBox(p, rig, table)).filter(Boolean);
  if (!bs.length) return null;
  const x0 = Math.min(...bs.map((b) => b[0])), y0 = Math.min(...bs.map((b) => b[1])), x1 = Math.max(...bs.map((b) => b[2])), y1 = Math.min(1920, Math.max(...bs.map((b) => b[3])));
  return [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)];
}

/** first IG zone a rect {x, y, w, h} overlaps, or null */
export function inZone(b, zones = BAR_V2.igZones) {
  for (const z of zones) if (b.x < z.x + z.w && b.x + b.w > z.x && b.y < z.y + z.h && b.y + b.h > z.y) return z.name;
  return null;
}

/**
 * text inside the Instagram UI zones. Engine chrome: the tracker card (page/tracker.js TRACKER) whenever the spec has a tracker that any beat shows.
 * reports (optional): sampled frame reports [{time, boxes: [{name, kind, x, y, w, h}]}] (window.__report() shape); only kind 'text' counts.
 * -> { chrome: [{name, zone}], scene: [{t, name, zone}] | null (null = not measured), hits }
 */
export function igHits(S, reports = null) {
  const chrome = [];
  if (S.raw.tracker && (S.raw.beats || []).some((b) => b.tracker !== false)) { const z = inZone(TRACKER); if (z) chrome.push({ name: 'tracker', zone: z }); }
  let scene = null;
  if (Array.isArray(reports)) {
    scene = [];
    for (const rep of reports) for (const b of rep.boxes || []) if (b.kind === 'text') { const z = inZone(b); if (z) scene.push({ t: rep.time ?? null, name: b.name, zone: z }); }
  }
  return { chrome, scene, hits: chrome.length + (scene ? scene.length : 0) };
}
