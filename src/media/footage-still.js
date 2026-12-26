// Which frame the photo print stops on: the sharpest one of the few just before the word. A frame caught in a movement
// of his head or hands prints as a smear. A frame with his eyes shut is passed over where this PC can read his face
// (the covers' MediaPipe Python); without it only sharpness is measured.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FPS } from '../footage-fx/frames.js';
import { ffmpeg, probe } from './ffmpeg.js';
import { frameReader } from './footage-render-frames.js';
import { EYES_SHUT, facePython, scanTakeFace } from './take-face.js';

/** Which of the frames from..to of `file` show his eyes shut: none when this PC cannot tell. */
export async function shutEyes(file, from, to, { log = () => {}, scan = scanTakeFace, python = facePython() } = {}) {
  if (!python) return new Set();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-eyes-'));
  try {
    const clip = path.join(dir, 'near.mp4');
    await ffmpeg(['-v', 'error', '-ss', String(from / FPS), '-i', file, '-frames:v', String(to - from + 1), '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', clip]);
    const { rows } = (await scan(clip, { rate: FPS, timeoutMs: 60_000 })) ?? { rows: [] };
    return new Set(rows.filter((row) => row[3] < EYES_SHUT).map((row) => from + Math.round(row[0] * FPS)));
  } catch (error) {
    log(`his eyes could not be read for the print (${String(error.message).slice(0, 120)})`, null, 'warn');
    return new Set();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** How sharp a part of an RGBA picture is: the mean square of the change of brightness round every other pixel. */
export function sharpness(data, width, { x, y, w, h }) {
  const light = (column, row) => {
    const i = 4 * (row * width + column);
    return 2 * data[i] + 7 * data[i + 1] + data[i + 2];
  };
  let sum = 0;
  let count = 0;
  for (let row = y + 1; row < y + h - 1; row += 2) {
    for (let column = x + 1; column < x + w - 1; column += 2) {
      const bend = 4 * light(column, row) - light(column - 1, row) - light(column + 1, row) - light(column, row - 1) - light(column, row + 1);
      sum += bend * bend;
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

/** His head in a picture of this size, from the outline the plan was laid out with (px of 1080 x 1920). */
function headOf([head], { width, height }) {
  const scale = width / 1080;
  const x = Math.max(0, Math.round(head.x * scale));
  const y = Math.max(0, Math.round(head.y * scale));
  return { x, y, w: Math.min(width - x, Math.round(head.w * scale)), h: Math.min(height - y, Math.round(head.h * scale)) };
}

/**
 * The part with its stop on the sharpest frame of `inputs.him.among`, or the part as it was planned when the frames
 * cannot be read. Returns a new part; FFmpeg is gone when it returns.
 */
export async function onSharpest(part, file, { stopIfAsked, log, eyes = shutEyes }) {
  const [from, to] = part.inputs.him?.among ?? [0, 0];
  if (!file || to <= from) return part;
  let reader = null;
  try {
    const { width, height } = (await probe(file)).streams.find((s) => s.codec_type === 'video');
    const head = headOf(part.scene.print.outline, { width, height });
    const shut = await eyes(file, from, to, { log });
    stopIfAsked();
    reader = frameReader(file, { first: from, count: to - from + 1, width, height });
    let best = { frame: to, score: -1, open: false };
    for (let frame = from; frame <= to; frame += 1) {
      stopIfAsked();
      const picture = await reader.next();
      if (!picture) break;
      const [score, open] = [sharpness(picture, width, head), !shut.has(frame)];
      // open eyes before sharpness; of equals, the one nearer the word
      if ((open && !best.open) || (open === best.open && score >= best.score)) best = { frame, score, open };
    }
    return {
      ...part,
      inputs: { ...part.inputs, him: { ...part.inputs.him, frames: [best.frame] } },
      scene: { ...part.scene, print: { ...part.scene.print, still: best.frame - part.startFrame } },
    };
  } catch (error) {
    stopIfAsked();
    log(`effect ${part.id}: the sharpest frame could not be picked (${error.message})`, null, 'warn');
    return part;
  } finally {
    await reader?.stop();
  }
}
