// HyperFrames audio finalize (29 Oct 2026).
// HyperFrames copies a mono voice into both stereo channels at full level, so BS.1770
// sums the channels and the -14 LUFS mono voice measures ~-11 LUFS in the HF render.
// Replace the render audio with the source mono voice panned at -3.01 dB per channel
// (0.70795 linear) so the stereo output measures the same LUFS as the mono source did.
// Identical logic to AI-PopUp-work/reels/breach-v3/hf/finalize.mjs (28 Oct 2026).
import path from 'node:path';
import { audioStats as realAudioStats, ffmpeg as realFfmpeg } from './ffmpeg.js';
import { AppError } from '../core/errors.js';

// 10^(-3.01/20) ≈ 0.70795 — compensates for BS.1770 stereo channel sum.
export const PAN_FACTOR = '0.70795';
const PAN_STEREO = `pan=stereo|c0=${PAN_FACTOR}*c0|c1=${PAN_FACTOR}*c0`;

// -14 LUFS is the platform target; ±0.5 LU tolerance (finalize.mjs uses the same bound).
export const DEFAULT_TARGET_LUFS = -14;
export const TOLERANCE_LU = 0.5;

/**
 * Replace the audio track of a HyperFrames render with the mastered mono voice, panned
 * to stereo at -3.01 dB per channel so BS.1770 measures the original mono LUFS.
 *
 * @param {string} rawMp4   - Path to the raw HF render MP4 (mono-in-both-channels audio).
 * @param {string} voiceWav - Path to the mono WAV voice file used for the render.
 * @param {string} outMp4   - Destination path for the finalized MP4.
 * @param {{ signal?: AbortSignal, premixed?: boolean, targetLufs?: number, _ffmpeg?: Function, _audioStats?: Function }} [opts]
 *   premixed: voiceWav is already a finished STEREO mix at the target loudness (C3 score + SFX mix),
 *             so it is not panned from its left channel again. Default false = unchanged behaviour.
 *   targetLufs: loudness the file must measure (default -14, tolerance +/-0.5 LU).
 *   engineMix: the premixed audio of the 3D reel engine (R3): only the words of the errors change.
 *   _ffmpeg / _audioStats: injectable for tests.
 * @returns {Promise<{ lufs: number }>} Integrated LUFS of the finished file.
 */
export async function finalizeHfAudio(rawMp4, voiceWav, outMp4, {
  signal, premixed = false, targetLufs = DEFAULT_TARGET_LUFS, engineMix = false, _ffmpeg = realFfmpeg, _audioStats = realAudioStats,
} = {}) {
  // Copy video from rawMp4, audio from voiceWav, pan -3.01 dB per channel, AAC 192 k.
  // apad/aresample: handle minor length differences between the two sources.
  // premixed: the stereo mix is used as it is (no pan).
  const channelPrefix = premixed ? '' : `${PAN_STEREO},`;
  await _ffmpeg([
    '-y', '-i', rawMp4, '-i', voiceWav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy',
    '-af', `${channelPrefix}aresample=48000,apad`,
    '-shortest',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    outMp4,
  ], { signal, timeoutMs: 5 * 60_000 });

  const { integratedLufs } = await _audioStats(outMp4);
  if (!Number.isFinite(integratedLufs)) {
    // Silent or unmeasurable audio: the voice file is likely empty or corrupt.
    throw new AppError(
      'hf_loudness',
      engineMix
        ? `${path.basename(outMp4)}: could not measure integrated LUFS — check the premixed audio of the 3D reel engine (audio.mix)`
        : `${path.basename(outMp4)}: could not measure integrated LUFS — check the voice file`,
      { retryable: false, hint: engineMix
        ? 'The premixed audio file may be silent or too short to measure.'
        : 'The voice WAV may be silent or too short for BS.1770 measurement.' }
    );
  }
  if (Math.abs(integratedLufs - targetLufs) > TOLERANCE_LU) {
    throw new AppError(
      'hf_loudness',
      `${path.basename(outMp4)}: ${integratedLufs} LUFS${engineMix ? ' (3D reel engine, premixed audio)' : ''} — want ${targetLufs} ±${TOLERANCE_LU} LU`,
      { retryable: false, hint: engineMix
        ? 'The finished video of the 3D reel engine missed the loudness target. Master the premixed audio (audio.mix) to -14 LUFS and render again.'
        : premixed
          ? 'The score + SFX mix did not reach the loudness target — check the music/SFX files.'
          : 'Re-master the voice WAV to -14 LUFS before rendering.' }
    );
  }
  return { lufs: integratedLufs };
}
