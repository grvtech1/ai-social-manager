// Raw frames in and out of FFmpeg for the effects render, one at a time (the pipes hold FFmpeg back), with the colour
// matrix said outright both ways, so a picture nothing touched comes back with the values it had.
import { spawn } from 'node:child_process';
import { behind } from '../core/priority.js';
import { locateFfmpeg, probe } from './ffmpeg.js';
import { FPS } from '../footage-fx/frames.js';

const EXACT = 'flags=lanczos+accurate_rnd+full_chroma_int';
const TO_RGB = `scale=in_color_matrix=bt709:in_range=tv:out_range=pc:${EXACT},format=rgba`;
const TO_VIDEO = `scale=out_color_matrix=bt709:out_range=tv:${EXACT},format=yuv420p`;
// Lossless, so the part lies on the video without a step: the only encode that costs quality stays the video's own.
const PART_CODEC = ['-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv420p',
  '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];

function start(args, stdio) {
  const child = behind(spawn(locateFfmpeg().ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '4', ...args], { stdio, windowsHide: true }));
  let said = '';
  child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
  const closed = new Promise((resolve) => {
    child.once('error', (error) => resolve(error.message));
    child.once('close', (code) => resolve(code === 0 ? null : said || `FFmpeg ended with ${code}`));
  });
  /** Ends FFmpeg if it still runs, and waits until it has let go of its files. */
  const stop = async () => {
    child.stdin?.destroy();
    child.stdout?.destroy(); // frames nobody will read would keep the process from ever closing
    child.kill('SIGKILL');
    await closed;
  };
  return { child, closed, stop };
}

/** Raw RGBA frames as FFmpeg makes them from `args`. next() -> one frame, or null when there is no more. */
function framesOf(args, size) {
  const { child, closed, stop } = start([...args, '-f', 'rawvideo', '-'], ['ignore', 'pipe', 'pipe']);
  async function* frames() {
    let frame = Buffer.allocUnsafe(size);
    let filled = 0;
    for await (const chunk of child.stdout) {
      for (let at = 0; at < chunk.length;) {
        const n = chunk.copy(frame, filled, at);
        at += n;
        filled += n;
        if (filled < size) continue;
        yield frame;
        frame = Buffer.allocUnsafe(size);
        filled = 0;
      }
    }
    const problem = await closed;
    if (problem) throw new Error(problem);
  }
  const each = frames();
  return { next: async () => (await each.next()).value ?? null, stop };
}

const framesFrom = (file, { first, count }) => [...(first > 0 ? ['-ss', ((first - 0.5) / FPS).toFixed(5)] : []),
  '-i', file, '-map', '0:v:0', '-frames:v', String(count), '-fps_mode', 'passthrough'];

/** Frames `first` .. `first + count - 1` of a 30 fps video as RGBA. */
export function frameReader(file, { first, count, width, height }) {
  return framesOf([...framesFrom(file, { first, count }), '-vf', TO_RGB], width * height * 4);
}

/** One sha256 of the same frames as they are in the video: two encodes with the same pictures in them have the same one. */
export async function framesHash(file, { first, count }) {
  const { child, closed } = start([...framesFrom(file, { first, count }), '-f', 'hash', '-hash', 'sha256', '-'], ['ignore', 'pipe', 'pipe']);
  let said = '';
  for await (const chunk of child.stdout) said += chunk;
  const problem = await closed;
  const [, hash] = /^SHA256=([0-9a-f]{64})/.exec(said) ?? [];
  if (problem || !hash) throw new Error(problem ?? 'FFmpeg gave no hash of the pictures.');
  return hash;
}

/** Frames of a recording spread over `seconds` from second `from`, as RGBA. `chain`: the filters that bring it to width x height. */
export function sampleReader(file, { from, seconds, perSecond, chain, width, height }) {
  return framesOf(['-ss', from.toFixed(3), '-t', seconds.toFixed(3), '-i', file, '-map', '0:v:0', '-vf', `fps=${perSecond.toFixed(5)},${chain},${TO_RGB}`], width * height * 4);
}

/** A still picture (a captured page) as RGBA, at its own size: { data, width, height }. */
export async function stillPicture(file) {
  const stream = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  const { child, closed } = start(['-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', 'format=rgba', '-f', 'rawvideo', '-'], ['ignore', 'pipe', 'pipe']);
  const chunks = [];
  for await (const chunk of child.stdout) chunks.push(chunk);
  const problem = await closed;
  if (problem) throw new Error(problem);
  return { data: Buffer.concat(chunks), width: stream.width, height: stream.height };
}

/** The part's file, written frame by frame. write() waits while FFmpeg is busy; end() throws what FFmpeg said. */
export function partWriter(file, { width, height }) {
  const { child, closed, stop } = start(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(FPS), '-i', '-',
    '-vf', TO_VIDEO, ...PART_CODEC, file], ['pipe', 'ignore', 'pipe']);
  child.stdin.on('error', () => {}); // an FFmpeg that ended says why on its exit
  return {
    async write(frame) {
      if (child.stdin.write(frame)) return;
      const problem = await Promise.race([new Promise((resolve) => { child.stdin.once('drain', () => resolve(null)); }), closed.then((said) => said ?? 'FFmpeg ended early')]);
      if (problem) throw new Error(problem);
    },
    async end() {
      child.stdin.end();
      const problem = await closed;
      if (problem) throw new Error(problem);
    },
    stop,
  };
}
