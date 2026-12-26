// Which frame the photo print stops on: the sharpest one of the few just before the word. A frame caught in a movement
// of his head or hands prints as a smear. Only sharpness is measured; whether his eyes are open is not.
import { probe } from './ffmpeg.js';
import { frameReader } from './footage-render-frames.js';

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
export async function onSharpest(part, file, { stopIfAsked, log }) {
  const [from, to] = part.inputs.him?.among ?? [0, 0];
  if (!file || to <= from) return part;
  let reader = null;
  try {
    const { width, height } = (await probe(file)).streams.find((s) => s.codec_type === 'video');
    const head = headOf(part.scene.print.outline, { width, height });
    reader = frameReader(file, { first: from, count: to - from + 1, width, height });
    let best = { frame: to, score: -1 };
    for (let frame = from; frame <= to; frame += 1) {
      stopIfAsked();
      const picture = await reader.next();
      if (!picture) break;
      const score = sharpness(picture, width, head);
      if (score >= best.score) best = { frame, score }; // of equals, the one nearer the word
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
