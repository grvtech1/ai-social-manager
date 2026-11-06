// probe.mjs - lint rules that need the page (opt-in: lint-spec.mjs --probe). One browser session through the render queue, NO screenshots: the engine
// is only seeked and its box report read (about 0.1 s per sample), so a whole reel takes about a minute.
//   HEROEMPTY  the hero band (y 330-1200) is less than 35 % covered 0.1 s or 0.3 s after a beat starts (an empty hero reads as a hole)
//   PROPREV    a marked prop reverses direction faster than 1.7 times a second for a sustained stretch (the beam that flipped every 0.2 s);
//              declare beat.punch = ["prop-name"] for a deliberate shake
// probeSpec(S, { range, strict, gpu }) -> { errors, warnings, samples }.  coverage(), reversals() and relativeTracks() are pure and unit-tested.
import { BAR } from '../bar.mjs';
import { withSession } from './session.mjs';
import { mouthPath } from './spec.mjs';
import { OUT_DIR } from './paths.mjs';
import path from 'node:path';

const SKIP = /^(strip|tracker|slot-|fact|headline)/;
const CELL = 12, W = 1080;

/** share of the hero band covered by visible boxes (grid raster; boxes are { name, vis, x, y, w, h }) */
export function coverage(boxes, band = BAR.heroBand) {
  const [y0, y1] = band, rows = Math.ceil((y1 - y0) / CELL), cols = Math.ceil(W / CELL), grid = new Uint8Array(rows * cols);
  for (const b of boxes) {
    if (!b.vis || SKIP.test(b.name) || !(b.w > 0 && b.h > 0)) continue;
    const ra = Math.max(0, Math.floor((b.y - y0) / CELL)), rb = Math.min(rows - 1, Math.floor((b.y + b.h - y0) / CELL));
    const ca = Math.max(0, Math.floor(b.x / CELL)), cb = Math.min(cols - 1, Math.floor((b.x + b.w) / CELL));
    for (let r = ra; r <= rb; r++) for (let c = ca; c <= cb; c++) grid[r * cols + c] = 1;
  }
  let n = 0; for (const v of grid) n += v;
  return n / grid.length;
}

/** direction reversals per second of a position series sampled at `dt` seconds; movements under `noise` px are ignored (the engine's own drift) */
export function reversals(series, dt, noise = 4) {
  let last = 0, count = 0;
  for (let i = 1; i < series.length; i++) {
    const d = series[i] - series[i - 1];
    if (Math.abs(d) < noise) continue;
    const s = Math.sign(d);
    if (last && s !== last) count++;
    last = s;
  }
  return count / Math.max(dt, (series.length - 1) * dt);
}

/**
 * tracks = Map name -> { x: [..], y: [..] } sampled at the same instants (NaN where a prop is absent). A camera punch or the motion floor moves EVERY prop
 * the same way and is not the prop's own flipping: with >= 5 props the per-step median movement is subtracted before reversals are counted.
 */
export function relativeTracks(tracks, minProps = 5) {
  const names = [...tracks.keys()], n = Math.max(0, ...names.map((k) => tracks.get(k).x.length));
  if (names.length < minProps) return tracks;
  const med = (a) => { const v = a.filter(Number.isFinite).sort((p, q) => p - q); return v.length ? v[v.length >> 1] : 0; };
  const out = new Map(names.map((k) => [k, { x: [0], y: [0] }]));
  for (let i = 1; i < n; i++) {
    const dx = {}, dy = {};
    for (const k of names) { const t = tracks.get(k); dx[k] = t.x[i] - t.x[i - 1]; dy[k] = t.y[i] - t.y[i - 1]; }
    const mx = med(Object.values(dx)), my = med(Object.values(dy));
    for (const k of names) { const o = out.get(k); o.x.push(o.x[o.x.length - 1] + (Number.isFinite(dx[k]) ? dx[k] - mx : 0)); o.y.push(o.y[o.y.length - 1] + (Number.isFinite(dy[k]) ? dy[k] - my : 0)); }
  }
  return out;
}

export async function probeSpec(S, { range = null, strict = false, gpu = 'auto', fps = 10 } = {}) {
  const res = { errors: [], warnings: [], samples: 0 };
  const sev = strict ? res.errors : res.warnings, [r0, r1] = range || [0, Infinity];
  const mouthFile = mouthPath(S, path.join(OUT_DIR, 'mouth.json')), beats = (S.raw.beats || []).filter((b) => b.b > r0 && b.a < r1);
  const dt = 1 / fps;
  await withSession(S, { gpu, mouthFile, owner: 'reel engine runner (probe)' }, async (sess) => {
    for (const b of beats) {
      if (b.b - b.a < 0.6) continue;
      const ok = (code) => (b.lintOk || []).includes(code);
      // HEROEMPTY at +0.1 s and +0.3 s
      const cov = [];
      for (const dtS of [0.1, 0.3]) { await sess.seek(b.a + dtS); cov.push(coverage((await sess.report()).boxes)); res.samples++; }
      if (!ok('HEROEMPTY') && Math.min(...cov) < 0.35) sev.push({ code: 'HEROEMPTY', beat: b.id, msg: `beat ${b.id}: the hero band is ${(100 * cov[0]).toFixed(0)} % covered at +0.1 s and ${(100 * cov[1]).toFixed(0)} % at +0.3 s (need >= 35 %): make something arrive before the beat starts` });
      // PROPREV: sample the whole beat, track every marked prop's centre
      const samples = [];
      for (let t = b.a + 0.1; t < b.b - 0.05; t += dt) {
        await sess.seek(t); res.samples++;
        const m = new Map();
        for (const x of (await sess.report()).boxes) if (x.vis && !SKIP.test(x.name) && x.kind !== 'text') m.set(x.name, [x.x + x.w / 2, x.y + x.h / 2]);
        samples.push(m);
      }
      const track = new Map();
      for (const name of new Set(samples.flatMap((m) => [...m.keys()]))) track.set(name, { x: samples.map((m) => (m.has(name) ? m.get(name)[0] : NaN)), y: samples.map((m) => (m.has(name) ? m.get(name)[1] : NaN)) });
      for (const [name, a] of relativeTracks(track)) {
        if ((b.punch || []).includes(name) || ok('PROPREV') || a.x.length < 8) continue;
        const hz = Math.max(reversals(a.x, dt), reversals(a.y, dt));
        if (hz > 1.7) sev.push({ code: 'PROPREV', beat: b.id, msg: `beat ${b.id}: "${name}" reverses direction ${hz.toFixed(1)} times a second (limit 1.7): it reads as frantic; slow it down or declare beat.punch = ["${name}"]` });
      }
    }
  });
  return res;
}
