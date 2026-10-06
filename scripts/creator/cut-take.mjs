// Cut a camera take down to its good parts: picture and sound together, frame-accurate, with
// 12 ms sound fades at each join (no clicks). Put each join inside a pause (≥0.4 s of quiet
// left on the two sides together): the app's jump-cut step then cuts there too and punches in,
// which hides the join.
//   node scripts/creator/cut-take.mjs --src take.mp4 --keep 4.0-25.14,29.9-37.12 --out cut.mp4
import { parseArgs } from 'node:util';
import { ffmpeg } from '../../src/media/ffmpeg.js';

const { values } = parseArgs({ options: { src: { type: 'string' }, keep: { type: 'string' }, out: { type: 'string' } } });
if (!values.src || !values.keep || !values.out) {
  console.error('Usage: node scripts/creator/cut-take.mjs --src <take> --keep <a-b,c-d,...> --out <file>');
  process.exit(2);
}

/** "4.0-25.14,29.9-37.12" → [[4, 25.14], [29.9, 37.12]], checked: increasing, non-overlapping. */
function parseKeep(text) {
  const parts = text.split(',').map((p) => p.trim().split('-').map(Number));
  parts.forEach(([a, b], i) => {
    if (!(Number.isFinite(a) && Number.isFinite(b) && b > a)) throw new Error(`Bad range "${text.split(',')[i]}"`);
    if (i && a < parts[i - 1][1]) throw new Error(`Range ${i + 1} starts before range ${i} ends`);
  });
  return parts;
}

const keep = parseKeep(values.keep);
const FADE = 0.012;
const parts = keep.map(([a, b], i) => `[0:v]trim=${a}:${b},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=${a}:${b},asetpts=PTS-STARTPTS,afade=t=in:d=${FADE},afade=t=out:st=${(b - a - FADE).toFixed(3)}:d=${FADE}[a${i}];`).join('');
const graph = `${parts}${keep.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${keep.length}:v=1:a=1[v][a]`;
await ffmpeg(['-y', '-i', values.src, '-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', values.out], { timeoutMs: 30 * 60_000 });
const total = keep.reduce((s, [a, b]) => s + (b - a), 0);
console.log(`${values.out}: ${keep.length} part(s), ${total.toFixed(2)} s`);
