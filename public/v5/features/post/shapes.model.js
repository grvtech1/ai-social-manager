// A square or a wide copy of the finished video: what the app has for each shape. Pure.
import { ownFile } from '../../core/own-path.js';

export const SHAPES = Object.freeze(['1:1', '16:9']);
const WAITING = Object.freeze(['queued', 'paused']); // paused: waits for free space, then starts by itself
const FILES = Object.freeze([['video', 'videoUrl', 'mp4'], ['srt', 'srtUrl', 'srt'], ['vtt', 'vttUrl', 'vtt']]);
const NAME_MAX = 60;

/** "My video" -> "My video square": the name of a downloaded file, without the signs a folder does not take. */
export function fileName(title, word) {
  const clean = [...String(title ?? '').replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/ +/g, ' ').trim()].slice(0, NAME_MAX).join('').trim();
  return [clean, word].filter(Boolean).join(' ');
}

/** { shape, state: 'none' | 'waiting' | 'working' | 'ready' | 'failed', files: [{ key, url, name }] } of one shape. Only a copy of the video as it is now counts. */
function rowOf(shape, answer, { title, words }) {
  const list = (value) => (Array.isArray(value) ? value : []);
  const ready = list(answer?.outputs).find((o) => o?.aspectRatio === shape && o.current === true && ownFile(o.videoUrl));
  if (ready) {
    const name = fileName(title, words[shape].toLowerCase());
    return { shape, state: 'ready', files: Object.freeze(FILES.filter(([, from]) => ownFile(ready[from])).map(([key, from, end]) => Object.freeze({ key, url: ready[from], name: `${name}.${end}` }))) };
  }
  const status = list(answer?.jobs).find((j) => j?.aspectRatio === shape)?.status; // newest first
  const state = WAITING.includes(status) ? 'waiting' : status === 'running' ? 'working' : status === 'failed' ? 'failed' : 'none';
  return { shape, state, files: Object.freeze([]) };
}

/** answer = GET …/editor/delivery. words = { [shape]: its name, in lower case a part of the file's name }. canMake: there is a finished video to copy. */
export function shapesModel(answer, { title = '', words }) {
  const rows = SHAPES.map((shape) => Object.freeze(rowOf(shape, answer, { title, words })));
  return Object.freeze({
    canMake: Boolean(answer?.versionId && answer?.render?.id),
    busy: rows.some((r) => r.state === 'waiting' || r.state === 'working'),
    rows: Object.freeze(rows),
  });
}

/** The exact body the laptop takes: the video as the page read it, so a video that was made again meanwhile is refused. */
export const makeBody = (answer, shape) => Object.freeze({ versionId: answer.versionId, renderId: answer.render.id, aspectRatio: shape });
