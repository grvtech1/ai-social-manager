// The media of a picked clip or drawing (P08 C5): what a chosen file is, and the master the app makes of it. The file comes from outside, so it is
// recognised by its first bytes (never by its name), read as MP4 only for a video (probeMp4: a link inside it is never followed) and only from a local file.
//   inspectSource(file, { kind, seconds }) -> frozen { type: 'png' | 'jpeg' | 'mp4', picture: boolean, path, durationS }
//     `file` = the bytes he sent, stored without a useful name; a picture is renamed so FFmpeg can tell its format (the new `path` is the one to use and remove).
//     409 pick_missing (nothing came), pick_type (not a picture or video the app can use; a clip of his reels must be a video), pick_shape (not 9:16),
//     pick_short (a video shorter than the line, one frame allowed). `kind` = 'clip' (Stage: video only) or 'drawing' (Paper: picture or video).
//   makeMaster(source, out, { seconds }) -> writes the master to `out`: 1080x1920, 30 fps, H.264, no sound, exactly `seconds` long (a longer video is cut, a picture is held)
import fs from 'node:fs';
import { AppError } from '../core/errors.js';
import { ffmpeg, probe, probeMp4 } from '../media/ffmpeg.js';
import { sniffMedia } from '../web/http.js';

const FPS = 30;
const ONE_FRAME = 1 / FPS + 0.005; // one frame and the rounding of a length (the reader's tolerance)
const SHAPE = 9 / 16;
const refuse = (code, message, hint) => new AppError(code, message, { status: 409, hint });
const another = (kind) => (kind === 'clip' ? 'Choose another clip.' : 'Choose another drawing.');
const wrongType = (kind) => refuse('pick_type', 'This is not a picture or a video the app can use.', kind === 'clip' ? 'Choose an MP4 file.' : 'Choose a PNG, JPEG or MP4 file.');

async function factsOf(file, type) {
  try {
    const info = type === 'mp4' ? await probeMp4(file) : await probe(file);
    const video = (info.streams ?? []).find((s) => s?.codec_type === 'video');
    return { width: video?.width, height: video?.height, durationS: Number(info.format?.duration) };
  } catch {
    return null; // a file that cannot be read as what its first bytes say
  }
}

export async function inspectSource(file, { kind, seconds }) {
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) throw refuse('pick_missing', 'This file is missing.', another(kind));
  let type = null;
  try {
    type = sniffMedia(file);
  } catch {
    type = null;
  }
  if (!['png', 'jpeg', 'mp4'].includes(type) || (kind === 'clip' && type !== 'mp4')) throw wrongType(kind);
  const picture = type !== 'mp4';
  const path = picture ? `${file}.${type === 'png' ? 'png' : 'jpg'}` : file;
  if (picture) fs.renameSync(file, path); // so the format is known to FFmpeg by its name; the caller removes `path`
  const facts = await factsOf(path, type);
  const problem = judge(facts, { picture, kind, seconds });
  if (problem) {
    if (picture) fs.rmSync(path, { force: true }); // a refused picture leaves nothing behind
    throw problem;
  }
  return Object.freeze({ type, picture, path, durationS: picture ? seconds : facts.durationS });
}

/** The refusal for what the probe found, or null when the file is tall enough, readable and (a video) long enough. */
function judge(facts, { picture, kind, seconds }) {
  if (!facts || !Number.isInteger(facts.width) || !Number.isInteger(facts.height) || facts.height === 0) return wrongType(kind);
  if (Math.abs(facts.width / facts.height - SHAPE) > 0.01) return refuse('pick_shape', 'This must be tall, like a phone screen (9:16).', another(kind));
  if (!picture && !(facts.durationS >= seconds - ONE_FRAME)) return refuse('pick_short', 'This clip is shorter than the line.', 'Choose a longer clip.');
  return null;
}

const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

export async function makeMaster(source, out, { seconds }) {
  const frames = String(Math.round(seconds * FPS));
  const input = source.picture
    ? ['-protocol_whitelist', 'file', '-loop', '1', '-framerate', String(FPS), '-f', 'image2', '-i', source.path]
    : ['-protocol_whitelist', 'file', '-f', 'mp4', '-i', source.path];
  const filter = source.picture ? 'scale=1080:1920:flags=lanczos,setsar=1' : `scale=1080:1920:flags=lanczos,fps=${FPS},setsar=1`;
  try {
    await ffmpeg([...input, '-map', '0:v:0', '-an', '-vf', filter, '-frames:v', frames, ...ENCODE, '-f', 'mp4', out], { timeoutMs: 5 * 60_000 });
  } catch {
    throw refuse('pick_type', 'This is not a picture or a video the app can use.', 'Choose a PNG, JPEG or MP4 file.');
  }
}
