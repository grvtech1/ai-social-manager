// R3 fix (6 Nov 2026): the premixed audio of a full 3D engine render is checked BEFORE any window is rendered.
// The real-data acceptance run rendered all 11 Bijli windows for 13.6 minutes and only then refused the file: its mix.wav was
// -11.3 LUFS, and the final gate (hf-loudness.js) wants -14 +/-0.5. Now, before the render:
//   - inside the window: the file is used as it is (no re-encode, nothing extra said);
//   - outside: it is mastered into the job's own work folder (the snapshot, removed after the job) with the same two-pass
//     loudnorm as the C3 mix (reels-audio-mix.js: -14 LUFS, true peak -1.5 dBTP, linear). The reel folder is never written;
//   - linear mastering cannot reach the target (the peak would go over the ceiling), the file cannot be measured, or the result
//     is still outside: the job ends here, in plain words with the numbers, and nothing is rendered.
// The final gate on the filed video stays as the last safety net.
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { audioStats as realAudioStats, ffmpeg as realFfmpeg } from '../media/ffmpeg.js';
import { DEFAULT_TARGET_LUFS, TOLERANCE_LU } from '../media/hf-loudness.js';
import { LRA, TRUE_PEAK_DB, WAV_INPUT_FLAGS, parseLoudnorm } from '../jobs/reels-audio-mix.js';

export const MASTERED_NAME = 'mix-mastered.wav';
const PUBLISHED_TP_MAX = -1; // phones: true peak at most -1 dBTP on the file (render.js TP_CEILING, the acceptance script)
const MAX_LRA = 50; // loudnorm's own upper bound for the LRA target
const SAMPLE_RATE = 48000;
const PASS_TIMEOUT_MS = 5 * 60_000;
const HINT = 'Master the mix .wav named by audio.mix in the reel spec to -14 LUFS (true peak at most -1.5 dBTP) outside the app, or lower its loudest peaks, then render again.';

const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n) => String(Number(Number(n).toFixed(3)));
const fail = (message) => new AppError('engine_audio_loudness', `${message} Nothing was rendered.`, { status: 422, retryable: false, hint: HINT });
const level = (s) => `${r1(s.integratedLufs)} LUFS with a true peak of ${r1(s.truePeakDbfs)} dBTP`;

async function measure(file, audioStats, signal) {
  let s;
  try {
    s = await audioStats(file);
  } catch (err) {
    if (signal?.aborted) throw signal.reason ?? err;
    s = null;
  }
  if (!s || !Number.isFinite(s.integratedLufs) || !Number.isFinite(s.truePeakDbfs)) {
    throw fail('The premixed audio of the 3D reel (audio.mix) could not be measured: it may be silent, too short or not a sound file.');
  }
  return s;
}

/**
 * Check the premixed audio and, when needed, master a copy of it.
 * @param {{ wav: string, workDir: string, targetLufs?: number, signal?: AbortSignal, _audioStats?: Function, _ffmpeg?: Function }} o
 *   wav: the snapshot copy of the mix (read only). workDir: the job's own folder for the mastered copy.
 * @returns {Promise<{ file: string, mastered: null | { fromLufs: number, toLufs: number, fromTruePeak: number, toTruePeak: number } }>}
 */
export async function prepareEngineAudio({ wav, workDir, targetLufs = DEFAULT_TARGET_LUFS, signal, _audioStats = realAudioStats, _ffmpeg = realFfmpeg }) {
  const from = await measure(wav, _audioStats, signal);
  if (Math.abs(from.integratedLufs - targetLufs) <= TOLERANCE_LU) return Object.freeze({ file: wav, mastered: null });

  const out = path.join(workDir, MASTERED_NAME);
  const base = `loudnorm=I=${fmt(targetLufs)}:TP=${TRUE_PEAK_DB}`;
  const run = async (args) => {
    try {
      return await _ffmpeg(args, { signal, timeoutMs: PASS_TIMEOUT_MS });
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      throw fail(`Mastering the premixed audio of the 3D reel (${level(from)}) to ${targetLufs} LUFS failed.`);
    }
  };
  try {
    // Pass 1: measure (the same as the C3 mix).
    const { stderr } = await run(['-y', ...WAV_INPUT_FLAGS, '-i', wav, '-af', `${base}:LRA=${LRA}:print_format=json`, '-f', 'null', '-']);
    let m;
    try {
      m = parseLoudnorm(String(stderr ?? ''));
    } catch {
      throw fail('The premixed audio of the 3D reel (audio.mix) could not be measured: it may be silent, too short or not a sound file.');
    }
    // Linear only: a finished mix is turned up or down as a whole, never squashed. loudnorm itself keeps linear mode only when
    // the peak fits under the ceiling and the measured LRA is not above the LRA target, so the target is raised to the measured one.
    if (targetLufs - m.input_i > TRUE_PEAK_DB - m.input_tp) {
      throw fail(`The premixed audio of the 3D reel is ${level(from)}. Raising it to ${targetLufs} LUFS would push the peak over ${TRUE_PEAK_DB} dBTP, so it was not mastered.`);
    }
    const lra = Math.min(MAX_LRA, Math.max(LRA, Math.ceil(m.input_lra)));
    // Pass 2: apply the measured values linearly; the channel count of the mix is kept (a premixed file is not panned again).
    await run([
      '-y', ...WAV_INPUT_FLAGS, '-i', wav, '-af',
      `${base}:LRA=${lra}:measured_I=${fmt(m.input_i)}:measured_TP=${fmt(m.input_tp)}:measured_LRA=${fmt(m.input_lra)}`
        + `:measured_thresh=${fmt(m.input_thresh)}:offset=${fmt(m.target_offset)}:linear=true,aresample=${SAMPLE_RATE}`,
      '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_s16le', out,
    ]);
    const to = await measure(out, _audioStats, signal);
    if (Math.abs(to.integratedLufs - targetLufs) > TOLERANCE_LU || to.truePeakDbfs > PUBLISHED_TP_MAX) {
      throw fail(`The premixed audio of the 3D reel was ${level(from)}; after mastering in this job it measured ${level(to)}, not ${targetLufs} +/-${TOLERANCE_LU} LUFS with a true peak of at most ${PUBLISHED_TP_MAX} dBTP.`);
    }
    return Object.freeze({
      file: out,
      mastered: Object.freeze({ fromLufs: r1(from.integratedLufs), toLufs: r1(to.integratedLufs), fromTruePeak: r1(from.truePeakDbfs), toTruePeak: r1(to.truePeakDbfs) }),
    });
  } catch (err) {
    try { fs.rmSync(out, { force: true }); } catch { /* best effort: the snapshot folder is removed after the job anyway */ }
    throw err;
  }
}

/** The job text for a mastered mix, in plain words. */
export const masteredText = (m) => `Audio was ${m.fromLufs} LUFS, mastered to ${m.toLufs} LUFS in this job. Your original file is unchanged.`;
