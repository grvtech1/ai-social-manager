// Clean up your own recordings the way an audio engineer would, with classic processing only
// (no AI voice regeneration, which makes a voice sound synthetic):
//   rumble filter → noise reduction tuned to THIS recording's measured noise floor →
//   gentle EQ (less boxiness, a little presence) → de-esser → gentle compressor.
// Sample-exact: the length never changes, and the delay a filter adds (FFmpeg's FFT denoiser
// shifts audio by ~25 ms) is measured with a test click and removed, so a camera clip's lip
// sync is untouched.
import fs from 'node:fs';
import path from 'node:path';
import { audioStats, ffmpeg } from './ffmpeg.js';

const RATE = 48000;

/** Noise floor (dB RMS) from up to three of the longest pauses; null when none is long enough. */
export async function measureNoiseFloor(wav, pauses) {
  const longest = pauses
    .filter(([s, e]) => e - s >= 0.4)
    .map(([s, e]) => [s, e])
    .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
    .slice(0, 3);
  const levels = [];
  for (const [s, e] of longest) {
    // Measure inside the pause, away from the edges of words.
    const { stderr } = await ffmpeg(['-ss', (s + 0.1).toFixed(3), '-t', (e - s - 0.2).toFixed(3), '-i', wav, '-af', 'astats=measure_overall=RMS_level:measure_perchannel=none', '-f', 'null', '-'], { timeoutMs: 60_000 });
    const m = stderr.match(/RMS level dB:\s*(-?[\d.]+)/);
    if (m) levels.push(Number(m[1]));
  }
  if (!levels.length) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Noise reduction from the noise floor: more noise → more reduction, never so much it sounds
 * processed. The expander opens 10 dB above the floor, so it only lowers the gaps between words.
 */
export function denoiseAmount(floorDb) {
  if (!Number.isFinite(floorDb)) return { nr: 8, nf: -60, gateDb: -50 };
  const nf = Math.min(-25, Math.max(-80, Math.round(floorDb)));
  const nr = floorDb >= -45 ? 16 : floorDb >= -55 ? 12 : floorDb >= -65 ? 9 : 6;
  const gateDb = Math.min(-38, Math.max(-55, Math.round(floorDb + 10)));
  return { nr, nf, gateDb };
}

const linear = (db) => (10 ** (db / 20)).toFixed(5);

// The level the voice is brought to before the de-esser and compressor, whose thresholds are
// fixed: a quiet phone recording (-34 LUFS) never reached them, and its peaks then stopped the
// final loudness at -17 LUFS instead of -14.
export const WORKING_LUFS = -23;
/** Gain (dB) that brings a recording to the working level, within sane bounds. */
export const levelGain = (integratedLufs) => (Number.isFinite(integratedLufs) ? Math.max(-6, Math.min(20, Math.round((WORKING_LUFS - integratedLufs) * 10) / 10)) : 0);

export function cleanupFilters({ nr, nf, gateDb, gainDb = 0 }) {
  return [
    'highpass=f=80', // rumble, desk knocks, plosive thumps
    `afftdn=nr=${nr}:nf=${nf}:tn=1`, // steady background noise (fan, room), tracked as it changes
    // Gentle expander: the faint hiss between words drops by up to 12 dB; the voice is untouched.
    `agate=threshold=${linear(gateDb)}:ratio=2:range=0.25:attack=5:release=150`,
    'equalizer=f=250:t=q:w=1.2:g=-2', // a little less "boxy room"
    'equalizer=f=4000:t=q:w=1:g=2', // a little more clarity
    ...(gainDb ? [`volume=${gainDb}dB`] : []), // to the working level (noise settings above stay measured on the original)
    'deesser=i=0.3', // soften harsh "s" sounds
    'acompressor=threshold=0.063:ratio=2.5:attack=8:release=120', // even out loud and soft words (-24 dB); final loudness is set at the mix
  ].join(',');
}

const peakSample = (file) => {
  const b = fs.readFileSync(file);
  let best = 0;
  let at = 0;
  for (let i = 0; i + 1 < b.length; i += 2) {
    const v = Math.abs(b.readInt16LE(i));
    if (v > best) {
      best = v;
      at = i / 2;
    }
  }
  return at;
};

/** Samples of delay the chain adds, measured by passing a click through it. */
export async function chainDelay(dir, chain) {
  const click = path.join(dir, 'cleanup_click.raw');
  const out = path.join(dir, 'cleanup_click_out.raw');
  try {
    await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='if(between(t\\,1.000\\,1.0005)\\,0.9\\,0)':s=${RATE}:d=2`, '-f', 's16le', '-ac', '1', click], { cwd: dir });
    await ffmpeg(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', click, '-af', chain, '-f', 's16le', '-ac', '1', out], { cwd: dir });
    const delay = peakSample(out) - peakSample(click);
    return delay > 1 && delay < RATE / 4 ? delay : 0;
  } finally {
    for (const f of [click, out]) fs.rmSync(f, { force: true });
  }
}

/**
 * Clean a recording (48 kHz mono WAV). Returns { wav, floorDb, nr, nf, delaySamples }.
 * @param pauses measured pauses, used to read the noise floor
 */
export async function cleanVoice({ dir, wav, pauses }) {
  const [floorDb, { integratedLufs }] = await Promise.all([measureNoiseFloor(wav, pauses), audioStats(wav)]);
  const amount = denoiseAmount(floorDb);
  const gainDb = levelGain(integratedLufs);
  // The delay is measured without the gain (a volume change adds none, and the click would clip).
  const delay = await chainDelay(dir, cleanupFilters(amount));
  const chain = cleanupFilters({ ...amount, gainDb });
  // Remove the measured delay at the start and pad the same amount at the end: same length, same timing.
  const align = delay ? `,atrim=start_sample=${delay},asetpts=N/SR/TB,apad=pad_len=${delay}` : '';
  const out = path.join(dir, 'narration_clean.wav');
  await ffmpeg(['-i', wav, '-af', `${chain}${align}`, '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', out], { cwd: dir, timeoutMs: 10 * 60_000 });
  return { wav: out, floorDb: Number.isFinite(floorDb) ? Math.round(floorDb * 10) / 10 : null, ...amount, gainDb, delaySamples: delay };
}
