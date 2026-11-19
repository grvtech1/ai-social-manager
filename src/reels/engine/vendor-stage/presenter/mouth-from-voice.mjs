// presenter/mouth-from-voice.mjs - build-time mouth track from the narration wav (node only): RMS per video frame ->
// mouth shape, so the lips ALWAYS follow the actual voice (the rebuild_mouth.mjs approach from 13 Nov; never parse
// `rhubarb --quiet`, which printed no cues and froze the mouth). Refuses a track with < 30% open frames.
//   node presenter/mouth-from-voice.mjs <voice.wav> <out mouth.json> [--fps 30]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// minimal PCM WAV reader (8/16/24/32-bit int or 32-bit float, any channel count) -> mono Float32Array
export function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: not a WAV file`);
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(off + 8), ch: b.readUInt16LE(off + 10), sr: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') data = { start: off + 8, size: Math.min(size, b.length - off - 8) };
    off += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error(`${file}: missing fmt or data chunk`);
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

// guards (code review 18 Nov): a silent file normalised to its own loudest frame read as "always open", and a zero-length
// file gave NaN that slipped past the guard. Now: absolute level floor, non-empty, open share inside a sane range.
export const MOUTH_GUARD = Object.freeze({ floorDbfs: -60, openMin: 0.3, openMax: 0.85 });

// RMS per frame -> X (closed) / B / C / D relative to the loudest frame, with a 2-frame minimum hold (no flicker).
// Throws (never returns a bad track) when the audio is empty or silent.
export function mouthFromVoice({ x, sr }, fps = 30) {
  const hop = sr / fps, nf = Math.floor((x.length * fps) / sr + 1e-9);   // (not x.length / hop: 119.999 dropped a frame)
  if (!(nf > 0)) throw new Error('no audio frames (zero-length or shorter than one video frame)');
  const db = new Float32Array(nf);
  let top = -Infinity;
  for (let f = 0; f < nf; f++) {
    let s = 0;
    const a = Math.floor(f * hop), z = Math.floor((f + 1) * hop);
    for (let i = a; i < z; i++) s += x[i] * x[i];
    db[f] = 10 * Math.log10(s / Math.max(1, z - a) + 1e-12);                     // dBFS (full scale = 1.0)
    if (db[f] > top) top = db[f];
  }
  if (top < MOUTH_GUARD.floorDbfs) throw new Error(`silent audio: loudest frame ${top.toFixed(1)} dBFS (< ${MOUTH_GUARD.floorDbfs} dBFS)`);
  return syllableShapes(db, top);
}

// R3-F (18 Nov, measured on a real 63.8 s narration): the old level-only map (X/B/C/D vs the loudest frame) held D on
// 71% of frames and changed shape on only 8.6% of frames: a mouth frozen open while he talks (face area moving 51%).
// Now: voiced = within 34 dB of the loudest frame (silence closes it, as before); each local level minimum >= 1 dB
// under its +-3-frame max is a syllable boundary -> a 2-frame near-closed shape (B, every 3rd one F); inside a
// syllable the shape follows the level against the +-4-frame max (peak -> D/C/E by syllable, relaxing -> C/B).
// Same wav, new map: shape changes on 34% of frames, ~3 syllables/s, open share 79.5% (inside the 30-85% guard).
export const SYLLABLE = Object.freeze({ voicedDb: -34, depth: 1.0, win: 3, levelWin: 4, minSyl: 3 });
const OPEN = [[4, 3], [3, 5], [4, 2], [5, 3]];                   // per syllable: peak shape, relaxed shape (X0 B2 C3 D4 E5 F6)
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
    const r = db[f] - maxAround(f, o.levelWin);
    const [peak, relaxed] = OPEN[syl % OPEN.length];
    m[f] = r > -3 ? peak : r > -12 ? relaxed : 2;
    since++;
  }
  for (let f = 1; f < nf - 1; f++) if (m[f] !== m[f - 1] && m[f - 1] === m[f + 1]) m[f] = m[f - 1];   // no 1-frame flicker
  return m;
}

// share of open frames must sit in [openMin, openMax]: a closed mouth and an always-open mouth are both wrong
export function checkMouth(m) {
  if (!m.length) throw new Error('empty mouth track');
  const open = m.filter((v) => v > 0).length / m.length;
  if (open < MOUTH_GUARD.openMin) throw new Error(`only ${(open * 100).toFixed(0)}% open frames (< ${MOUTH_GUARD.openMin * 100}%): wrong file or near-silent voice`);
  if (open > MOUTH_GUARD.openMax) throw new Error(`${(open * 100).toFixed(0)}% open frames (> ${MOUTH_GUARD.openMax * 100}%): mouth would never close (noise, music or no pauses)`);
  return open;
}

// file -> checked mouth track; every failure is an Error whose message starts with what went wrong
export function buildMouth(file, fps = 30) {
  if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
  const m = mouthFromVoice(readWav(file), fps);
  return { frames: m, open: checkMouth(m) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [wav, out] = process.argv.slice(2);
  const i = process.argv.indexOf('--fps');
  const fps = i > 0 ? Number(process.argv[i + 1]) : 30;
  if (!wav || !out) { console.error('usage: node presenter/mouth-from-voice.mjs <voice.wav> <mouth.json> [--fps 30]'); process.exit(1); }
  try {
    const { frames, open } = buildMouth(wav, fps);
    fs.writeFileSync(out, JSON.stringify({ fps, frames }));
    console.log(`mouth: ${frames.length} frames, ${(open * 100).toFixed(0)}% open -> ${out}`);
  } catch (e) {
    console.error(`STOP: ${e.message}`);
    process.exit(2);
  }
}
