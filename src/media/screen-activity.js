// Activity detection, time-map computation and setpts expression for screen tutorial mode.
// Identifies idle/busy/active regions in a screen recording and builds a time map that
// compresses the quiet stretches while keeping the action at 1×.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, probe } from './ffmpeg.js';

// ── sampling (same 4-fps / 160-px / gray / tblend pattern as autozoom.js) ───
const SAMPLE_FPS = 4;
const SAMPLE_W = 160;
const CHANGED = 24;         // pixel difference at or above this counts as a changed pixel

// ── activity classification ──────────────────────────────────────────────────
const IDLE_FRAC = 0.0015;   // below this share of pixels changed → nothing meaningful moving
const BUSY_BOX = 0.03;      // changed-area box covers less than this fraction of the frame
const BUSY_MOVE = 0.03;     // box centre moved less than this fraction → still stationary
const MIN_RUN = 0.5;        // runs shorter than this (seconds) merge into a neighbour

// ── time-map compression ─────────────────────────────────────────────────────
const MIN_COMPRESS = 1.2;   // a compressible run must be at least this long
const LEAD = 0.35;          // 1× lead before each compressed middle
const TAIL = 0.15;          // 1× tail after each compressed middle

// ---------------------------------------------------------------------------
// activityOf
// ---------------------------------------------------------------------------

/**
 * Scan a clip at 4 fps, 160 px wide, greyscale, tblend=difference.
 * Returns { fps: 4, samples: [{ t, frac, box }] } where:
 *   t    – seconds from `start`
 *   frac – share of pixels that changed by CHANGED or more
 *   box  – bounding box of changed pixels (0–1 coords) or null
 */
export async function activityOf(file, { start = 0, seconds, signal, dir = os.tmpdir() } = {}) {
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const rot = Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const [vw, vh] = Math.abs(rot) % 180 === 90 ? [v.height, v.width] : [v.width, v.height];
  const w = SAMPLE_W;
  const h = Math.max(2, Math.round((SAMPLE_W * vh) / vw / 2) * 2);
  const raw = path.join(dir, `asm-act-${process.pid}-${Date.now()}.gray`);
  const args = ['-ss', (start ?? 0).toFixed(3)];
  if (seconds != null) args.push('-t', seconds.toFixed(3));
  args.push(
    '-i', file, '-an',
    '-vf', `fps=${SAMPLE_FPS},scale=${w}:${h}:flags=area,format=gray,tblend=all_mode=difference`,
    '-f', 'rawvideo', raw,
  );
  try {
    await ffmpeg(args, { timeoutMs: 5 * 60_000, signal });
    const data = fs.readFileSync(raw);
    const samples = [];
    // Frame k is the difference between sampled frames k and k+1.
    // It shows at t = (k+1)/fps (the later of the two frames).
    for (let k = 0, f = 0; f + w * h <= data.length; k += 1, f += w * h) {
      const frame = data.subarray(f, f + w * h);
      let changed = 0;
      let minX = w; let maxX = -1; let minY = h; let maxY = -1;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          if (frame[y * w + x] >= CHANGED) {
            changed += 1;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      const frac = changed / (w * h);
      const box = changed >= 3
        ? { x1: minX / w, x2: (maxX + 1) / w, y1: minY / h, y2: (maxY + 1) / h }
        : null;
      samples.push({ t: (k + 1) / SAMPLE_FPS, frac, box });
    }
    return { fps: SAMPLE_FPS, samples };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

// ---------------------------------------------------------------------------
// activitySegments
// ---------------------------------------------------------------------------

/**
 * Classify the samples from activityOf into contiguous segments:
 *   idle  – frac below IDLE_FRAC (nothing is moving)
 *   busy  – a small, stationary change (spinner, progress bar, clock)
 *   active – everything else
 *
 * Runs shorter than MIN_RUN merge into their neighbour (active wins over
 * busy/idle; busy wins over idle). Result covers [0, duration] with no gaps.
 */
export function activitySegments(samples, { duration }) {
  if (samples.length === 0) return [[0, duration, 'idle']];

  // Classify each sample; also track the last known box to detect movement.
  const classified = [];
  let lastBox = null;
  for (const { t, frac, box } of samples) {
    let kind;
    if (frac < IDLE_FRAC) {
      kind = 'idle';
    } else if (box) {
      const area = (box.x2 - box.x1) * (box.y2 - box.y1);
      const cx = (box.x1 + box.x2) / 2;
      const cy = (box.y1 + box.y2) / 2;
      const moved = lastBox
        ? Math.hypot(cx - (lastBox.x1 + lastBox.x2) / 2, cy - (lastBox.y1 + lastBox.y2) / 2)
        : 0; // no prior box → assume stationary (a spinner from frame 1 is still a spinner)
      kind = area < BUSY_BOX && moved < BUSY_MOVE ? 'busy' : 'active';
    } else {
      // frac is above the idle threshold but no box was detected — treat as active
      kind = 'active';
    }
    if (box) lastBox = box;
    classified.push({ t, kind });
  }

  // Build raw runs.  Sample i covers [samples[i-1].t, samples[i].t] (first covers [0, t]).
  const runs = []; // { a, b, kind }
  for (let i = 0; i < classified.length; i += 1) {
    const a = i === 0 ? 0 : classified[i - 1].t;
    const { t: b, kind } = classified[i];
    if (runs.length > 0 && runs.at(-1).kind === kind) {
      runs.at(-1).b = b;
    } else {
      runs.push({ a, b, kind });
    }
  }
  // The last run extends to duration.
  if (runs.length > 0) runs.at(-1).b = duration;

  // Merge runs that are shorter than MIN_RUN into a neighbour.
  // Keep iterating until nothing changes (a merge can create a new short run).
  // Priority: active > busy > idle.
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < runs.length; i += 1) {
      if (runs[i].b - runs[i].a < MIN_RUN && runs.length > 1) {
        const prev = i > 0 ? runs[i - 1] : null;
        const next = i < runs.length - 1 ? runs[i + 1] : null;
        // Merge into the longer neighbour; if tied, prefer the previous one.
        const target = !prev ? i + 1 : !next ? i - 1
          : (next.b - next.a) > (prev.b - prev.a) ? i + 1 : i - 1;
        const lo = Math.min(i, target);
        const merged = {
          a: Math.min(runs[i].a, runs[target].a),
          b: Math.max(runs[i].b, runs[target].b),
          kind: dominantKind(runs[i].kind, runs[target].kind),
        };
        runs.splice(lo, 2, merged);
        changed = true;
        break;
      }
    }
  }

  return runs.map(({ a, b, kind }) => [a, b, kind]);
}

/** Priority: active > busy > idle. */
function dominantKind(a, b) {
  if (a === 'active' || b === 'active') return 'active';
  if (a === 'busy' || b === 'busy') return 'busy';
  return 'idle';
}

// ---------------------------------------------------------------------------
// timeMapFor
// ---------------------------------------------------------------------------

/**
 * Build a time map that compresses idle/busy stretches.
 *
 * Returns null when available ≤ duration (nothing to compress) or when no
 * idle/busy run is at least MIN_COMPRESS (1.2 s) long.
 *
 * Otherwise returns:
 *   { segments: [{ a, b, s, o }], sourceSpan, cut, idleSaved, speedUp }
 *
 * where a/b are seconds from clipStart, o is output start, s is playback
 * speed.  The segments are contiguous over [0, sourceSpan].  The total output
 * duration equals `duration` to within 1 ms.
 *
 * `fileSegments` are on the file's clock (the scan covers the whole file): the
 * part the scene shows starts at clipStart and lasts `available`, so they are
 * moved and cut to that part first.
 */
export function timeMapFor(fileSegments, {
  clipStart = 0,
  available,
  duration,
  idleMax = 6,
  activeMax = 2,
} = {}) {
  if (available <= duration) return null;
  const segments = fileSegments
    .map(([a, b, k]) => [Math.max(0, a - clipStart), Math.min(available, b - clipStart), k])
    .filter(([a, b]) => b > a);

  // Compressible = idle or busy, long enough that splitting out a lead+tail makes sense.
  const compressibleIdx = new Set();
  for (let i = 0; i < segments.length; i += 1) {
    const [a, b, k] = segments[i];
    if ((k === 'idle' || k === 'busy') && b - a >= MIN_COMPRESS) compressibleIdx.add(i);
  }
  if (compressibleIdx.size === 0) return null;

  // Each compressible run [a, b] splits into:
  //   lead   [a, a+LEAD]       at 1×
  //   middle [a+LEAD, b-TAIL]  at idleSpeed
  //   tail   [b-TAIL, b]       at 1×
  const totalMiddle = segments
    .filter((_, i) => compressibleIdx.has(i))
    .reduce((s, [a, b]) => s + (b - a - LEAD - TAIL), 0);

  // Active time = total source minus all compressible runs.
  const compressibleSpan = segments
    .filter((_, i) => compressibleIdx.has(i))
    .reduce((s, [a, b]) => s + (b - a), 0);
  const activeTime = available - compressibleSpan;

  // Everything that always plays at 1×: active segments + leads + tails.
  const leadsAndTails = compressibleIdx.size * (LEAD + TAIL);
  const timeAt1x = activeTime + leadsAndTails;

  // ── Step 1: solve for idle speed ──────────────────────────────────────────
  // Output = timeAt1x + totalMiddle / s = duration
  // s = totalMiddle / (duration - timeAt1x)
  const neededSlot = duration - timeAt1x;
  let idleSpeed = neededSlot > 1e-9 ? totalMiddle / neededSlot : Infinity;
  let activeSpeed = 1;
  let cut = false;

  if (idleSpeed > idleMax) {
    // ── Step 2: compress active as well ──────────────────────────────────────
    idleSpeed = idleMax;
    // Idle output at idleMax (active still at 1×):
    const idleOut = leadsAndTails + totalMiddle / idleMax;
    const activeSlot = duration - idleOut;
    if (activeTime > 0 && activeSlot > 1e-9) {
      activeSpeed = activeTime / activeSlot;
      if (activeSpeed > activeMax) {
        activeSpeed = activeMax;
        cut = true;
      }
    } else {
      // Idle-only output already exceeds duration → cut immediately.
      activeSpeed = activeMax;
      cut = true;
    }
  }

  // ── Build output segments ─────────────────────────────────────────────────
  // Iterate through source segments, expand compressible ones into three parts,
  // stop if a cut is needed (when the cumulative output would exceed duration).
  const rawSegs = [];
  let oTime = 0;

  for (let i = 0; i < segments.length; i += 1) {
    const [a, b] = segments[i];
    if (compressibleIdx.has(i)) {
      const midA = a + LEAD;
      const midB = b - TAIL;
      rawSegs.push({ a, b: midA, s: 1, o: oTime });
      oTime += LEAD;
      rawSegs.push({ a: midA, b: midB, s: idleSpeed, o: oTime });
      oTime += (midB - midA) / idleSpeed;
      rawSegs.push({ a: midB, b, s: 1, o: oTime });
      oTime += TAIL;
    } else {
      rawSegs.push({ a, b, s: activeSpeed, o: oTime });
      oTime += (b - a) / activeSpeed;
    }
  }

  if (!cut) {
    const idleSaved = totalMiddle * (1 - 1 / idleSpeed);
    return { segments: rawSegs, sourceSpan: available, cut: false, idleSaved, speedUp: activeSpeed };
  }

  // ── Truncate to fit exactly duration ─────────────────────────────────────
  const finalSegs = [];
  let elapsed = 0;
  let sourceSpan = 0;

  for (const seg of rawSegs) {
    const segDur = (seg.b - seg.a) / seg.s;
    if (elapsed + segDur <= duration + 1e-9) {
      finalSegs.push(seg);
      elapsed += segDur;
      sourceSpan = seg.b;
    } else {
      // The cut falls inside this segment; take only what fits.
      const remaining = duration - elapsed;
      const srcLen = remaining * seg.s;
      finalSegs.push({ ...seg, b: seg.a + srcLen });
      sourceSpan = seg.a + srcLen;
      break;
    }
  }

  // idleSaved counts source-seconds saved from compressed middles that were included.
  const idleSaved = finalSegs
    .filter((s) => s.s === idleSpeed && idleSpeed > 1)
    .reduce((sum, s) => sum + (s.b - s.a) * (1 - 1 / idleSpeed), 0);

  return { segments: finalSegs, sourceSpan, cut: true, idleSaved, speedUp: activeSpeed };
}

// ---------------------------------------------------------------------------
// setptsExpr
// ---------------------------------------------------------------------------

/**
 * An ffmpeg setpts expression for the time map.
 * Used as   setpts='<expr>/TB'   after   trim=start=clipStart:duration=sourceSpan,setpts=PTS-STARTPTS
 *
 * T is the input time in seconds (after the PTS-STARTPTS reset).
 * The expression returns the output time in seconds.
 */
export function setptsExpr(map) {
  const segs = map.segments;
  if (segs.length === 0) return 'T';

  // Build from the last segment backwards so nested if()s resolve left-to-right.
  const last = segs.at(-1);
  let expr = `${last.o.toFixed(6)}+(T-${last.a.toFixed(6)})/${last.s.toFixed(6)}`;

  for (let i = segs.length - 2; i >= 0; i -= 1) {
    const seg = segs[i];
    const inner = `${seg.o.toFixed(6)}+(T-${seg.a.toFixed(6)})/${seg.s.toFixed(6)}`;
    expr = `if(lt(T,${seg.b.toFixed(6)}),${inner},${expr})`;
  }

  return expr;
}

// ---------------------------------------------------------------------------
// toOutputTime / toSourceTime
// ---------------------------------------------------------------------------

/**
 * Convert a source-space time (seconds from clipStart) to output-space time.
 * Clamped to [0, map total output duration].
 */
export function toOutputTime(map, t) {
  const tClamped = Math.max(0, Math.min(t, map.sourceSpan));
  for (const seg of map.segments) {
    // The segment covers source [a, b].  Pick the last segment whose end exceeds t.
    if (tClamped <= seg.b + 1e-9) {
      return seg.o + (tClamped - seg.a) / seg.s;
    }
  }
  // Beyond the last segment: clamp to its end.
  const last = map.segments.at(-1);
  return last.o + (last.b - last.a) / last.s;
}

/**
 * Convert an output-space time to source-space time (the inverse of toOutputTime).
 * Clamped to [0, sourceSpan].  Monotonic when toOutputTime is.
 */
export function toSourceTime(map, t) {
  if (t <= 0) return 0;
  for (const seg of map.segments) {
    const segOutDur = (seg.b - seg.a) / seg.s;
    const oEnd = seg.o + segOutDur;
    if (t <= oEnd + 1e-9) {
      // Clamp within this segment's output range.
      const clamped = Math.max(seg.o, Math.min(t, oEnd));
      return seg.a + (clamped - seg.o) * seg.s;
    }
  }
  return map.sourceSpan;
}
