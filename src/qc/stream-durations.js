// Audio and video should end together: a longer audio tail freezes or blacks out the last frame (ported from the
// outside import tool's guard 2). A warning here, not a fail: a fail blocks publishing.
const MAX_GAP_MS = 200;
const FIX = 'Re-render, or trim the longer stream';

/** Seconds as a number, or null when the probe gave none (missing, "N/A", empty). */
const secondsOf = (stream) => {
  if (stream?.duration == null || String(stream.duration).trim() === '') return null;
  const n = Number(stream.duration);
  return Number.isFinite(n) ? n : null;
};

/**
 * { status, detail, fix } for the audio/video end-time gap in ffprobe's JSON, or null when it cannot be
 * measured (a stream or a duration is missing): no verdict is invented.
 */
export function streamDurations(probe) {
  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  const video = secondsOf(streams.find((s) => s.codec_type === 'video'));
  const audio = secondsOf(streams.find((s) => s.codec_type === 'audio'));
  if (video === null || audio === null) return null;
  const gap = Math.abs(audio - video);
  // Compared in whole milliseconds so float noise (60.2 - 60.0) cannot tip an exact 0.2 s over the limit.
  if (Math.round(gap * 1000) > MAX_GAP_MS) {
    return { status: 'warn', detail: `Audio ends at ${audio.toFixed(2)} s but video ends at ${video.toFixed(2)} s: a difference of ${gap.toFixed(2)} s (limit ${MAX_GAP_MS / 1000} s).`, fix: FIX };
  }
  return { status: 'pass', detail: `Audio ${audio.toFixed(2)} s and video ${video.toFixed(2)} s end within ${MAX_GAP_MS / 1000} s of each other.`, fix: null };
}
