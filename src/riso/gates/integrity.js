// Gate: video integrity check.
// Input: the parsed JSON output of `ffprobe -show_format -show_streams`.
// Checks:
//   - at least one video stream present
//   - nb_frames > 0 on the video stream
//   - format.duration > 0
// Returns a frozen { ok, message } object; never throws.
// Pure function: no I/O. The caller runs ffprobe and passes the parsed object.

/**
 * @param {{ streams: Array<object>, format: object }} probeResult
 * @returns {{ ok: boolean, message: string }}
 */
export function checkIntegrity({ streams = [], format = {} } = {}) {
  const videoStream = streams.find((s) => s.codec_type === 'video');
  if (!videoStream) {
    return Object.freeze({ ok: false, message: 'No video stream found in the file.' });
  }
  const nbFrames = Number(videoStream.nb_frames ?? 0);
  if (!Number.isFinite(nbFrames) || nbFrames < 1) {
    return Object.freeze({ ok: false, message: 'Video stream has 0 frames — the file may be truncated or empty.' });
  }
  const duration = Number(format.duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    return Object.freeze({ ok: false, message: 'Video duration is 0 or missing — the file may be corrupt or incomplete.' });
  }
  return Object.freeze({ ok: true, message: '' });
}
