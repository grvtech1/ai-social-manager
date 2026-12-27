// The media of a picked clip or drawing (P08 C5): what a chosen file is, and the master the app makes of it. The file comes from outside, so it is
// recognised by its first bytes (never by its name), read as one picture (probeImage) or as MP4 (probeMp4: a link inside it is never followed) and only from a local file.
//   inspectSource(file, { kind, seconds, log? }) -> frozen { type: 'png' | 'jpeg' | 'mp4', picture: boolean, path, durationS }
//     `file` = the bytes he sent, stored without a useful name; a picture is renamed so FFmpeg can tell its format (the new `path` is the one to use and remove).
//     `durationS` = the seconds of the PICTURE of a video (its own frames: a longer sound track does not make it longer); a picture has the line's seconds.
//     409 pick_missing (nothing came), pick_type (not a picture or video the app can use; a clip of his reels must be a video), pick_shape (not 9:16),
//     pick_large (over 2160 x 3840: a picture is judged by the size its own header claims BEFORE any decoder is asked to read it), pick_short (the picture of a video shorter than the line, one frame allowed). `kind` = 'clip' (Stage: video only) or 'drawing' (Paper: picture or video).
//   dropFile(log, file)   removes a staged file; a reader that still holds it (EBUSY, EPERM) is one warning with the error code, never an error: it must not change an answer or keep a place taken
//   makeMaster(source, out, { seconds, signal?, kind?, run? }) -> writes the master to `out`: 1080x1920, 30 fps, H.264, no sound, exactly `seconds` long (a longer video is cut, a picture is
//     decoded once and held). The same input gives the same bytes. `signal` stops the encode (the call was dropped): the reason it was stopped for is thrown, not a refusal.
//     A timeout (media_timeout) and a lack of memory (media_out_of_memory) are their own plain sentences; any other failure is pick_type for `kind` ('clip': MP4). `run` = the FFmpeg call (a seam for tests).
import fs from 'node:fs';
import { AppError } from '../core/errors.js';
import { BT709 } from '../media/encoder.js';
import { ffmpeg, probeImage, probeMp4 } from '../media/ffmpeg.js';
import { sniffMedia } from '../web/http.js';

const FPS = 30;
const ONE_FRAME = 1 / FPS + 0.005; // one frame and the rounding of a length (the reader's tolerance)
const SHAPE = 9 / 16;
const MAX_WIDTH = 2160; // what a master is made of is never larger than a phone screen at twice its size: a bigger file is refused, not scaled down for minutes
const MAX_HEIGHT = 3840;
const refuse = (code, message, hint) => new AppError(code, message, { status: 409, hint });
const another = (kind) => (kind === 'clip' ? 'Choose another clip.' : 'Choose another drawing.');
/** The refusal for a file that is not what it must be; the same plain words whatever failed (no path, no tool message). */
const tooLarge = (picture) => refuse('pick_large', `This ${picture ? 'picture' : 'clip'} is too large.`, `Use one up to ${MAX_WIDTH} x ${MAX_HEIGHT} pixels.`);
export const wrongType = (kind) => refuse('pick_type', 'This is not a picture or a video the app can use.', kind === 'clip' ? 'Choose an MP4 file.' : 'Choose a PNG, JPEG or MP4 file.');

const rateOf = (text) => {
  const [a, b] = String(text ?? '').split('/').map(Number);
  return b ? a / b : a;
};
/** The seconds of the picture of a video: its frames over its frame rate, else the length of the picture stream (never the file's, which a longer sound track stretches). */
function pictureSeconds(video) {
  const frames = Number(video?.nb_frames);
  const rate = rateOf(video?.avg_frame_rate);
  return Number.isInteger(frames) && frames > 0 && rate > 0 ? frames / rate : Number(video?.duration);
}

/** Removes a staged file. A file that a reader still holds (a virus scan: EBUSY, EPERM) is one warning with the error code, never a throw: no answer is changed by it and no place stays taken. */
export function dropFile(log, file) {
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    log?.warn?.(`A temporary file could not be removed: ${err?.code ?? 'error'}`);
  }
}

const SOF = (marker) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc; // the frame header of a JPEG: it holds the size
/** The width and height a JPEG says it has: the segments before the picture (EXIF, a colour profile) are walked, never decoded. */
function jpegSize(fd) {
  const seg = Buffer.alloc(5);
  let at = 2; // after FF D8
  for (let n = 0; n < 200; n += 1) {
    if (fs.readSync(fd, seg, 0, 4, at) < 4 || seg[0] !== 0xff) return null;
    const marker = seg[1];
    if (marker === 0xff) { at += 1; continue; } // a fill byte
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; } // markers with no length
    if (marker === 0xd9 || marker === 0xda) return null; // the end, or the picture data with no frame header before it
    const length = seg.readUInt16BE(2);
    if (SOF(marker)) return fs.readSync(fd, seg, 0, 5, at + 4) < 5 ? null : { width: seg.readUInt16BE(3), height: seg.readUInt16BE(1) };
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** The size a PNG or JPEG claims in its first bytes (a few reads), or null when it cannot be told: the file is then probed as before. */
function claimedSize(file, type) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    if (type === 'jpeg') return jpegSize(fd);
    const head = Buffer.alloc(24);
    return fs.readSync(fd, head, 0, 24, 0) === 24 && head.toString('ascii', 12, 16) === 'IHDR' ? { width: head.readUInt32BE(16), height: head.readUInt32BE(20) } : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

async function factsOf(file, type) {
  try {
    const info = type === 'mp4' ? await probeMp4(file) : await probeImage(file);
    const video = (info.streams ?? []).find((s) => s?.codec_type === 'video');
    return { width: video?.width, height: video?.height, pictureS: pictureSeconds(video) };
  } catch {
    return null; // a file that cannot be read as what its first bytes say
  }
}

export async function inspectSource(file, { kind, seconds, log }) {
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
  const claimed = picture ? claimedSize(path, type) : null; // a file of ~1 MB can claim 40000 x 40000: it is refused here, before a decoder allocates it
  const huge = claimed && (claimed.width > MAX_WIDTH || claimed.height > MAX_HEIGHT);
  const facts = huge ? null : await factsOf(path, type);
  const problem = huge ? tooLarge(true) : judge(facts, { picture, kind, seconds });
  if (problem) {
    if (picture) dropFile(log, path); // a refused picture leaves nothing behind
    throw problem;
  }
  return Object.freeze({ type, picture, path, durationS: picture ? seconds : facts.pictureS });
}

/** The refusal for what the probe found, or null when the file is tall enough, not too large, readable and (a video) long enough. */
function judge(facts, { picture, kind, seconds }) {
  if (!facts || !Number.isInteger(facts.width) || !Number.isInteger(facts.height) || facts.height === 0) return wrongType(kind);
  if (Math.abs(facts.width / facts.height - SHAPE) > 0.01) return refuse('pick_shape', 'This must be tall, like a phone screen (9:16).', another(kind));
  if (facts.width > MAX_WIDTH || facts.height > MAX_HEIGHT) return tooLarge(picture);
  if (!picture && !(facts.pictureS >= seconds - ONE_FRAME)) return refuse('pick_short', 'This clip is shorter than the line.', 'Choose a longer clip.');
  return null;
}

// -fflags/-flags bitexact and no metadata: the same input is the same file, so the same pick again is the same shot
const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-map_metadata', '-1', '-movflags', '+faststart'];

/** What a failed encode is told as: the reason it was stopped for, its own plain sentence for a timeout or a lack of memory, else "not a picture or a video". Never FFmpeg's own text (it carries paths). */
function encodeFailure(err, { signal, kind }) {
  if (signal?.aborted) return err;
  if (err?.code === 'media_timeout') return new AppError('media_timeout', 'Saving this took too long and was stopped.', { status: 503, hint: 'Choose a smaller file, or try again.', retryable: true });
  if (err?.outOfMemory === true) return new AppError('media_out_of_memory', 'There is not enough memory to save this.', { status: 503, hint: 'Close other apps, then try again.', retryable: true });
  return wrongType(kind);
}

export async function makeMaster(source, out, { seconds, signal, kind = 'drawing', run = ffmpeg }) {
  const frames = Math.round(seconds * FPS);
  // A picture is decoded ONCE (one frame in, no looping input that reads the file again for every frame) and the frame is held for the length of the line.
  const input = source.picture
    ? ['-protocol_whitelist', 'file', '-f', 'image2', '-framerate', String(FPS), '-i', source.path]
    : ['-protocol_whitelist', 'file', '-f', 'mp4', '-i', source.path];
  const filter = source.picture
    ? `scale=1080:1920:flags=lanczos:out_range=tv:out_color_matrix=bt709,format=yuv420p,setsar=1,tpad=stop_mode=clone:stop=${frames - 1},fps=${FPS},${BT709}`
    : `scale=1080:1920:flags=lanczos,fps=${FPS},setsar=1`;
  try {
    await run([...input, '-map', '0:v:0', '-an', '-vf', filter, '-frames:v', String(frames), ...ENCODE, '-f', 'mp4', out], { timeoutMs: 5 * 60_000, signal });
  } catch (err) {
    throw encodeFailure(err, { signal, kind });
  }
}
