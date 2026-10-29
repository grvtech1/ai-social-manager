// Port of AI-PopUp-work/presenter/lipsync/fuse.mjs (28 Oct 2026).
// Two exports:
//   fuseMouth({ align, rhubarb, levels, fps, nFrames, minScore }) → { shapes, stats }
//   getMouthCues({ voiceFile, rhubarbPath, align, levels, fps, nFrames, signal, log }) → { shapes, stats, source }
//
// Shape alphabet (Rhubarb): X=rest, A=closed(m/b/p), B=teeth(ee/consonants), C=open,
// D=wide(aa), E=rounded(o), F=pucker(oo/w), G=teeth-on-lip(f/v), H=tongue(l)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

// ---------------------------------------------------------------------------
// Phoneme → mouth shape tables (from fuse.mjs)
// ---------------------------------------------------------------------------

const CLOSED = new Set(['प', 'ब', 'भ', 'म', 'फ']);      // फ without nukta = "ph": lips close
const TEETH_LIP = new Set(['फ़', 'व']);                    // f, v/w
const VOWEL = {
  'आ': 'D', 'ा': 'D',
  'उ': 'F', 'ु': 'F', 'ऊ': 'F', 'ू': 'F',
  'ओ': 'E', 'ो': 'E', 'औ': 'E', 'ौ': 'E', 'ऑ': 'E', 'ॉ': 'E',
  'इ': 'B', 'ि': 'B', 'ई': 'B', 'ी': 'B',
  'अ': 'C', 'ए': 'C', 'े': 'C', 'ऐ': 'C', 'ै': 'C', 'ऋ': 'C', 'ृ': 'C', 'ॅ': 'C',
};
const MARK = new Set(['्', 'ं', 'ँ', 'ः', '़']);           // halant, nasal, visarga, nukta
const QUIET_STEP = { D: 'C', C: 'B', E: 'F' };
const GAP_REST = 0.12;

function isConsonant(ch) {
  const base = ch[0];
  return (base >= 'क' && base <= 'ह') || base === 'ड़' || base === 'ढ़';
}

function consonantShape(ch) {
  if (TEETH_LIP.has(ch)) return 'G';
  if (CLOSED.has(ch)) return 'A';
  if (ch[0] === 'ल') return 'H';
  return 'B';
}

/** Timed shape segments from one aligned unit. */
function unitSegments(unit) {
  const segs = [];
  const chars = unit.chars;
  chars.forEach((c, k) => {
    if (MARK.has(c.c)) return;
    const next = chars[k + 1];
    const sameWord = next && next.i === c.i + c.c.length;
    if (VOWEL[c.c]) {
      segs.push({ start: c.start, end: c.end, shape: VOWEL[c.c], score: c.score, vowel: true });
      return;
    }
    if (!isConsonant(c.c)) return;
    const shape = consonantShape(c.c);
    const carriesA = sameWord && !VOWEL[next.c] && next.c !== '्';
    if (carriesA) {
      const mid = c.start + (c.end - c.start) * 0.45;
      segs.push({ start: c.start, end: mid, shape, score: c.score });
      segs.push({ start: mid, end: c.end, shape: 'C', score: c.score, vowel: true });
    } else {
      segs.push({ start: c.start, end: c.end, shape, score: c.score });
    }
  });
  return segs;
}

function rhubarbAt(cues, t) {
  let lo = 0, hi = cues.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (t < cues[m].start) hi = m - 1;
    else if (t >= cues[m].end) lo = m + 1;
    else return cues[m].value;
  }
  return 'X';
}

/**
 * Fuse Hindi aligner + Rhubarb + loudness into one mouth shape per frame.
 * Pure function — no I/O, no randomness.
 */
export function fuseMouth({ align, rhubarb, levels, fps, nFrames, minScore = 0.05 }) {
  const shapes = new Array(nFrames).fill(null);
  const source = new Array(nFrames).fill('rhubarb');

  // Speech floor from the voice's own frames (compressed audio: fixed dB lies)
  const speech = levels.filter((l) => l > -45).sort((a, b) => a - b);
  const quiet = speech[Math.floor(speech.length * 0.3)] ?? -30;

  // 1. Aligner: places consonants, vowels, inherent vowels; lip contacts kept even at low score
  for (const unit of align.units) {
    const segs = unitSegments(unit).filter(
      (s) => s.score >= minScore || s.shape === 'A' || s.shape === 'G',
    );
    segs.forEach((s, k) => {
      const f0 = Math.max(0, Math.round(s.start * fps));
      const nextStart = segs[k + 1]?.start;
      const holdTo = nextStart !== undefined && nextStart - s.end < GAP_REST ? nextStart : s.end;
      const f1 = Math.min(nFrames, Math.max(f0 + 1, Math.round(holdTo * fps)));
      for (let f = f0; f < f1; f++) {
        let shape = s.shape;
        if (s.vowel && levels[f] !== undefined && levels[f] < quiet && QUIET_STEP[shape]) {
          shape = QUIET_STEP[shape];
        }
        shapes[f] = shape;
        source[f] = 'aligner';
      }
    });
  }

  // 2. Rhubarb fills gaps the aligner did not place
  for (let f = 0; f < nFrames; f++) {
    if (shapes[f] === null) shapes[f] = rhubarbAt(rhubarb, (f + 0.5) / fps);
  }

  // 3. Silence wins: no voice + Rhubarb at rest → mouth rests
  for (let f = 0; f < nFrames; f++) {
    if (
      levels[f] !== undefined &&
      levels[f] < -45 &&
      rhubarbAt(rhubarb, (f + 0.5) / fps) === 'X' &&
      shapes[f] !== 'A'
    ) {
      shapes[f] = 'X';
      source[f] = 'silence';
    }
  }

  // 4. Lip contacts (A/G) must last ≥ 2 frames so they are visible
  const CONTACT = new Set(['A', 'G']);
  for (let f = 0; f + 1 < nFrames; f++) {
    const s = shapes[f];
    if (CONTACT.has(s) && shapes[f + 1] !== s && (f === 0 || shapes[f - 1] !== s)) {
      shapes[f + 1] = s;
    }
  }

  // 5. H (tongue) at most 2 frames; longer runs become C
  for (let f = 0, run = 0; f < nFrames; f++) {
    run = shapes[f] === 'H' ? run + 1 : 0;
    if (run > 2) shapes[f] = 'C';
  }

  // 6. No single-frame flicker (never remove a contact)
  for (let f = 1; f + 1 < nFrames; f++) {
    if (!CONTACT.has(shapes[f]) && shapes[f] !== shapes[f - 1] && shapes[f] !== shapes[f + 1]) {
      shapes[f] = shapes[f - 1];
    }
  }

  const count = (arr) => arr.reduce((m, s) => { m[s] = (m[s] || 0) + 1; return m; }, {});
  return { shapes, stats: { bySource: count(source), byShape: count(shapes) } };
}

// ---------------------------------------------------------------------------
// Rhubarb spawning (no shell, with abort signal)
// ---------------------------------------------------------------------------

/**
 * Run Rhubarb on a WAV file and return the parsed mouthCues array.
 * Uses --recognizer phonetic. Rejects if Rhubarb returns non-zero or the output
 * is not valid JSON. Respects the abort signal if provided.
 */
export function runRhubarb({ voiceFile, rhubarbPath, signal = null }) {
  return new Promise((resolve, reject) => {
    const tmp = path.join(os.tmpdir(), `rhubarb-${process.pid}-${Date.now()}.json`);
    const args = [
      '--recognizer', 'phonetic',
      '-f', 'json',
      '-o', tmp,
      voiceFile,
    ];
    const child = spawn(rhubarbPath, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    if (signal) {
      signal.addEventListener('abort', () => { try { child.kill(); } catch { /* ignore */ } });
    }
    const stderr = [];
    child.stderr.on('data', (d) => stderr.push(d));
    child.on('close', (code) => {
      if (code !== 0) {
        const msg = Buffer.concat(stderr).toString('utf8').slice(0, 400);
        fs.rmSync(tmp, { force: true });
        return reject(new Error(`Rhubarb exited with ${code}: ${msg}`));
      }
      let data;
      try {
        data = JSON.parse(fs.readFileSync(tmp, 'utf8'));
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        return reject(new Error(`Rhubarb output was not valid JSON: ${err.message}`));
      }
      fs.rmSync(tmp, { force: true });
      resolve(data.mouthCues);
    });
    child.on('error', (err) => {
      fs.rmSync(tmp, { force: true });
      reject(err);
    });
  });
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * Derive the mouth shape timeline from a voice WAV.
 * Falls back to all-X (neutral) when Rhubarb is not configured or fails.
 * Deterministic: no Math.random, no Date.
 *
 * @param {object} opts
 * @param {string}   opts.voiceFile     Absolute path to the voice WAV
 * @param {string}   opts.rhubarbPath   Absolute path to rhubarb.exe ('' = feature off)
 * @param {object}   opts.align         Hindi aligner output { units } (may be { units: [] })
 * @param {number[]} opts.levels        dBFS level per frame (same fps as nFrames)
 * @param {number}   opts.fps           Frames per second
 * @param {number}   opts.nFrames       Total frame count
 * @param {AbortSignal} [opts.signal]   Abort signal forwarded to Rhubarb
 * @param {Function} [opts.log]         Logger for warnings (defaults to console.warn)
 * @returns {Promise<{shapes: string[], stats: object, source: string}>}
 */
export async function getMouthCues({
  voiceFile,
  rhubarbPath,
  align = { units: [] },
  levels,
  fps,
  nFrames,
  signal = null,
  log = (msg) => console.warn('[lipsync]', msg),
}) {
  const neutral = () => ({ shapes: new Array(nFrames).fill('X'), stats: {}, source: 'neutral' });

  if (!rhubarbPath) {
    log('Rhubarb is not configured (rhubarbPath is empty) — using neutral mouth. Set presenter.animated.rhubarbPath in local-tools.json to enable lip sync.');
    return neutral();
  }

  let cues;
  try {
    cues = await runRhubarb({ voiceFile, rhubarbPath, signal });
  } catch (err) {
    log(`Rhubarb failed (${err.message}) — using neutral mouth for this render.`);
    return neutral();
  }

  const { shapes, stats } = fuseMouth({ align, rhubarb: cues, levels, fps, nFrames });
  const hasAlign = align.units.length > 0;
  return { shapes, stats, source: hasAlign ? 'hybrid' : 'rhubarb' };
}
