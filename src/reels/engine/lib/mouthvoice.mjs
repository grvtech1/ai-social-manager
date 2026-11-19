// mouthvoice.mjs - the voice-driven mouth (P1.9, opt-in: spec presenter.mouthSource "voice"). Pure functions, no I/O except readWav.
// The voice RMS per video frame -> Stage's syllable map (ported from vendor-stage/presenter/mouth-from-voice.mjs syllableShapes, snapshot 18 Nov 2026:
// boundaries = local level minima >= 1 dB deep, peak / relaxed shapes inside a syllable) -> MAPPED to R3's 4 states (0 closed, 2 small, 4 wide, 6 oo):
// Stage X0 B2 C3 D4 E5 F6 -> 0 2 2 4 4 6. Then the voice gate profile (BAR_V2.mouthVoice): every state held >= 2 frames, <= 10 changes in any 1 s (v1.3b; 8 in v1.3a),
// open share 30-85 %. A silent or empty voice is refused (throws), never turned into a closed mouth.
import fs from 'node:fs';
import { BAR_V2 } from '../bar-v2.mjs';

const MV = BAR_V2.mouthVoice;
export const SYLLABLE = Object.freeze({ voicedDb: -34, depth: 1.0, win: 3, levelWin: 4, minSyl: 3 });
const OPEN = [[4, 3], [3, 5], [4, 2], [5, 3]];                       // Stage: per syllable a peak shape and a relaxed shape (X0 B2 C3 D4 E5 F6)
export const STAGE_TO_R3 = Object.freeze({ 0: 0, 1: 0, 2: 2, 3: 2, 4: 4, 5: 4, 6: 6, 7: 2, 8: 2 });

/** minimal PCM WAV reader (8/16/24/32-bit int or 32-bit float, any channel count) -> { x: mono Float32Array, sr } (port of Stage readWav) */
export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: not a WAV file`);
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(off + 8), ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') data = { start: off + 8, size: Math.min(size, b.length - off - 8) };
    off += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error(`${file}: missing fmt or data chunk`);
  if (!fmt.ch || !fmt.bits) throw new Error(`${file}: bad fmt chunk`);
  const bps = fmt.bits / 8, n = Math.floor(data.size / (bps * fmt.ch)), x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < fmt.ch; c++) {
      const p = data.start + (i * fmt.ch + c) * bps;
      if (fmt.tag === 3 && bps === 4) s += b.readFloatLE(p);
      else if (bps === 2) s += b.readInt16LE(p) / 32768;
      else if (bps === 3) s += b.readIntLE(p, 3) / 8388608;
      else if (bps === 4) s += b.readInt32LE(p) / 2147483648;
      else s += (b.readUInt8(p) - 128) / 128;
    }
    x[i] = s / fmt.ch;
  }
  return { x, sr: fmt.sr };
}

/** dBFS per video frame; throws on an empty or silent voice */
export function frameLevels({ x, sr }, fps) {
  const hop = sr / fps, nf = Math.floor((x.length * fps) / sr + 1e-9);
  if (!(nf > 0)) throw new Error('no audio frames (zero-length voice or shorter than one video frame)');
  const db = new Float32Array(nf);
  let top = -Infinity;
  for (let f = 0; f < nf; f++) {
    let s = 0; const a = Math.floor(f * hop), z = Math.floor((f + 1) * hop);
    for (let i = a; i < z; i++) s += x[i] * x[i];
    db[f] = 10 * Math.log10(s / Math.max(1, z - a) + 1e-12);
    if (db[f] > top) top = db[f];
  }
  if (top < MV.floorDbfs) throw new Error(`silent voice: loudest frame ${top.toFixed(1)} dBFS (< ${MV.floorDbfs} dBFS)`);
  return { db, top };
}

/** Stage syllable map (indices X0..F6), unchanged maths */
export function syllableShapes(db, top, o = SYLLABLE) {
  const nf = db.length;
  const maxAround = (f, w) => { let m = -Infinity; for (let k = Math.max(0, f - w); k <= Math.min(nf - 1, f + w); k++) m = Math.max(m, db[k]); return m; };
  const voiced = Array.from(db, (v) => v - top >= o.voicedDb);
  const m = new Array(nf).fill(0);
  let syl = 0, since = 0;
  for (let f = 0; f < nf; f++) {
    if (!voiced[f]) { since = 0; continue; }
    const bound = f > 0 && f < nf - 1 && db[f] <= db[f - 1] && db[f] <= db[f + 1] && maxAround(f, o.win) - db[f] >= o.depth;
    if (bound && since >= o.minSyl) {
      syl++; since = 0;
      m[f] = syl % 3 === 0 ? 6 : 2;
      if (f + 1 < nf && voiced[f + 1]) { m[f + 1] = m[f]; f++; }
      continue;
    }
    const rr = db[f] - maxAround(f, o.levelWin);
    const [peak, relaxed] = OPEN[syl % OPEN.length];
    m[f] = rr > -3 ? peak : rr > -12 ? relaxed : 2;
    since++;
  }
  for (let f = 1; f < nf - 1; f++) if (m[f] !== m[f - 1] && m[f - 1] === m[f + 1]) m[f] = m[f - 1];
  return m;
}

const toRuns = (fr) => fr.reduce((o, v) => { if (o.length && o[o.length - 1].v === v) o[o.length - 1].n++; else o.push({ v, n: 1 }); return o; }, []);
const merge = (runs) => runs.reduce((o, r) => { if (o.length && o[o.length - 1].v === r.v) o[o.length - 1].n += r.n; else o.push({ ...r }); return o; }, []);
function absorb(runs, i) {
  const out = runs.map((r) => ({ ...r })), prev = out[i - 1], next = out[i + 1];
  const into = !next || (prev && prev.n >= next.n) ? i - 1 : i + 1;
  out[into].n += out[i].n; out.splice(i, 1);
  return merge(out);
}
/** change counts of the busiest 1 s window: { count, at (frame) } */
export function busiest(runs, fps) {
  const bounds = []; let f = 0;
  runs.forEach((r, i) => { if (i > 0) bounds.push(f); f += r.n; });
  let best = { count: 0, at: 0 };
  for (let i = 0, j = 0; i < bounds.length; i++) { while (j < bounds.length && bounds[j] < bounds[i] + fps) j++; if (j - i > best.count) best = { count: j - i, at: bounds[i] }; }
  return best;
}

/** hold >= minHold frames, then <= maxPerS changes in any 1 s (the shortest run inside the busiest second is absorbed until it fits) */
export function shapeRuns(frames, fps, { minHold = MV.minHoldFrames, maxPerS = MV.maxChangesPerS } = {}) {
  let r = merge(toRuns(frames));
  for (let g = 0; g < 100000; g++) {
    let k = -1, best = Infinity;
    r.forEach((x, i) => { if (r.length > 1 && x.n < minHold && x.n < best) { best = x.n; k = i; } });
    if (k < 0) break;
    r = absorb(r, k);
  }
  for (let g = 0; g < 100000; g++) {
    const w = busiest(r, fps);
    if (w.count <= maxPerS) break;
    let f = 0, k = -1, best = Infinity;
    r.forEach((x, i) => { if (i > 0 && f >= w.at && f < w.at + fps && x.n < best) { best = x.n; k = i; } f += x.n; });
    if (k < 0) break;
    r = absorb(r, k);
  }
  return r;
}

/** the voice gate: numbers + errors (hold, rate, open share, states) */
export function gateVoice(frames, fps) {
  const errors = [], runs = merge(toRuns(frames));
  const bad = runs.filter((x) => ![0, 2, 4, 6].includes(x.v));
  if (bad.length) errors.push(`state outside {0,2,4,6}: ${bad[0].v}`);
  if (!frames.length) errors.push('empty mouth track');
  const minRun = runs.length ? Math.min(...runs.map((x) => x.n)) : 0, w = busiest(runs, fps);
  const open = frames.length ? frames.filter((v) => v > 0).length / frames.length : 0;
  if (runs.length > 1 && minRun < MV.minHoldFrames) errors.push(`a state is held ${minRun} frame(s) (< ${MV.minHoldFrames})`);
  if (w.count > MV.maxChangesPerS) errors.push(`${w.count} changes within 1 s at ${(w.at / fps).toFixed(2)} s (> ${MV.maxChangesPerS})`);
  if (open < MV.openMin) errors.push(`only ${(open * 100).toFixed(0)}% open frames (< ${MV.openMin * 100}%): wrong file or near-silent voice`);
  if (open > MV.openMax) errors.push(`${(open * 100).toFixed(0)}% open frames (> ${MV.openMax * 100}%): the mouth would never close`);
  return { ok: errors.length === 0, errors, frames: frames.length, runs: runs.length, minRunFrames: minRun, maxChangesPerS: w.count, openShare: +open.toFixed(3),
    shapeChangeShare: frames.length ? +((runs.length - 1) / frames.length).toFixed(3) : 0 };
}

/** voice samples -> R3 frame states of exactly nFrames frames (padded closed after the voice) + gate */
export function voiceMouthFrames(wav, fps, nFrames) {
  const { db, top } = frameLevels(wav, fps);
  const stage = syllableShapes(db, top).map((v) => STAGE_TO_R3[v] ?? 0);
  const padded = Array.from({ length: nFrames }, (_, f) => (f < stage.length ? stage[f] : 0));
  const runs = shapeRuns(padded, fps);
  const frames = runs.flatMap((x) => Array(x.n).fill(x.v));
  return { frames, runs, gate: gateVoice(frames, fps) };
}

export const VOICE_POLICY = 'voice-v2: voice RMS syllable map -> closed/small/wide/oo; hold >= 2 frames; <= 10 changes/s; open 30-85 %';
export const runsToJson = (runs) => { let f = 0; return runs.map((x) => { const o = [f, x.n, x.v]; f += x.n; return o; }); };
