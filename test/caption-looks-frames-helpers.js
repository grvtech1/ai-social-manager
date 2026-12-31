// What the player draws against what the video shows: the caption file is burned as the render burns it (FFmpeg, libass, the app's own font), and
// the player's SVG of the same moment is measured with the font's real outlines. Boxes of ink, by colour. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';

export const [W, H] = [1080, 1920];
const GROUND = '0x203040'; // made-up, and far from every colour a caption uses
const bytes = fs.readFileSync(path.join(paths.fonts, 'Inter_800ExtraBold.ttf'));
const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const boxOf = (points) => (points.length ? { left: Math.min(...points.map((p) => p[0])), right: Math.max(...points.map((p) => p[0])), top: Math.min(...points.map((p) => p[1])), bottom: Math.max(...points.map((p) => p[1])) } : null);
export const joined = (boxes) => boxOf(boxes.flatMap((b) => [[b.left, b.top], [b.right, b.bottom]]));
export const apart = (a, b) => Math.max(...['left', 'right', 'top', 'bottom'].map((k) => Math.abs(a[k] - b[k])));

/** The frames number `numbers` (30 a second) of the burned file, each as raw RGB bytes. dir: a scratch folder of the caller's. */
export async function burnedFrames(dir, ass, numbers) {
  fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(paths.fonts).filter((n) => n.endsWith('.ttf'))) fs.copyFileSync(path.join(paths.fonts, f), path.join(dir, 'fonts', f));
  fs.writeFileSync(path.join(dir, 'captions.ass'), ass, 'utf8');
  const wanted = [...new Set(numbers)].sort((a, b) => a - b);
  const seconds = (wanted.at(-1) + 2) / 30;
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${GROUND}:s=${W}x${H}:r=30:d=${seconds.toFixed(3)},format=yuv444p`, '-vf', `subtitles=filename=captions.ass:fontsdir=fonts,select='${wanted.map((n) => `eq(n\\,${n})`).join('+')}'`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-sws_flags', 'accurate_rnd+full_chroma_int', '-pix_fmt', 'rgb24', 'frames.rgb'], { cwd: dir });
  const all = fs.readFileSync(path.join(dir, 'frames.rgb'));
  if (all.length !== wanted.length * W * H * 3) throw new Error(`${all.length / (W * H * 3)} frames of ${wanted.length}`);
  return new Map(wanted.map((n, i) => [n, all.subarray(i * W * H * 3, (i + 1) * W * H * 3)]));
}

/** The box of the pixels of this colour inside `region` (the whole frame without one); null: none. */
export function inkBox(frame, hex, region = { left: 0, top: 0, right: W, bottom: H }, near = 40) {
  const [r, g, b] = rgb(hex);
  let box = null;
  for (let y = Math.max(0, Math.floor(region.top)); y < Math.min(H, Math.ceil(region.bottom)); y += 1) {
    for (let x = Math.max(0, Math.floor(region.left)); x < Math.min(W, Math.ceil(region.right)); x += 1) {
      const i = (y * W + x) * 3;
      if (Math.abs(frame[i] - r) + Math.abs(frame[i + 1] - g) + Math.abs(frame[i + 2] - b) > near) continue;
      box = box ? { left: Math.min(box.left, x), right: Math.max(box.right, x + 1), top: Math.min(box.top, y), bottom: Math.max(box.bottom, y + 1) } : { left: x, right: x + 1, top: y, bottom: y + 1 };
    }
  }
  return box;
}

// ---- the player's picture, read back from its SVG ----
const attr = (tag, name) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];
function moved(transform, [x, y]) {
  return [...String(transform ?? '').matchAll(/(rotate|translate|scale)\(([^)]*)\)/g)].reverse().reduce(([px, py], [, kind, args]) => {
    const [a, b = 0, c = 0] = args.split(/[ ,]+/).map(Number);
    if (kind === 'translate') return [px + a, py + b];
    if (kind === 'scale') return [px * a, py * (args.includes(' ') ? b : a)];
    const t = (a * Math.PI) / 180;
    return [b + (px - b) * Math.cos(t) - (py - c) * Math.sin(t), c + (px - b) * Math.sin(t) + (py - c) * Math.cos(t)];
  }, [x, y]);
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** Points along an outline of M, L, Q, C and Z commands ([op, x, y, ...]). */
function along(commands) {
  let at = [0, 0];
  return commands.flatMap(([op, ...v]) => {
    const ends = [];
    for (let i = 0; i < v.length; i += 2) ends.push([v[i], v[i + 1]]);
    if (!ends.length) return [];
    const run = [at, ...ends];
    const curve = (t) => { let p = run; while (p.length > 1) p = p.slice(1).map((q, i) => mix(p[i], q, t)); return p[0]; };
    const out = op === 'M' || op === 'L' ? ends : Array.from({ length: 12 }, (_, i) => curve((i + 1) / 12));
    at = ends.at(-1);
    return out;
  });
}

/** A closed outline cut to what is inside a rectangle (one side after another). */
function clipped(points, { x, y, width, height }) {
  const sides = [[0, x, 1], [0, x + width, -1], [1, y, 1], [1, y + height, -1]];
  return sides.reduce((shape, [axis, limit, sign]) => shape.flatMap((b, i) => {
    const a = shape.at(i - 1);
    const [inA, inB] = [(a[axis] - limit) * sign >= 0, (b[axis] - limit) * sign >= 0];
    const cross = () => mix(a, b, (limit - a[axis]) / (b[axis] - a[axis]));
    return inB ? (inA ? [b] : [cross(), b]) : inA ? [cross()] : [];
  }), points);
}

function pathBox(tag, clip) {
  const commands = [...attr(tag, 'd').matchAll(/([MLQC])([^MLQCZ]*)/g)].map(([, op, v]) => [op, ...v.trim().split(/[ ,]+/).map(Number)]);
  const points = along(commands).map((p) => moved(attr(tag, 'transform'), p));
  const box = boxOf(clip ? clipped(points, clip) : points);
  return box && box.right - box.left > 0.5 ? box : null;
}

const plain = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function wordBox(tag, transform) {
  const [, open, text] = tag.match(/^(<text [^>]*>)([^<]*)<\/text>$/);
  const [xs, y, size] = [attr(open, 'x').split(' ').map(Number), Number(attr(open, 'y')), Number(attr(open, 'font-size'))];
  const points = [...plain(text)].flatMap((ch, i) => along(font.charToGlyph(ch).getPath(xs[i] ?? xs.at(-1), y, size).commands.map((c) => {
    if (c.type === 'Z') return ['Z'];
    return [c.type, ...(c.type === 'C' ? [c.x1, c.y1, c.x2, c.y2] : c.type === 'Q' ? [c.x1, c.y1] : []), c.x, c.y];
  })));
  return { text: plain(text), fill: attr(open, 'fill'), box: boxOf(points.map((p) => moved(transform, p))) };
}

const PIECE = /<clipPath id="[^"]+"><rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"(?:\/>|><\/rect>)<\/clipPath><g clip-path="url\(#[^)]+\)">(<path [^>]*?\/?>(?:<\/path>)?)<\/g>|(<path [^>]*?\/?>(?:<\/path>)?)|<g(?: transform="([^"]*)")?>((?:<text [^>]*>[^<]*<\/text>)+)<\/g>/g;

/** What an SVG of fxSvg draws: { paths: [{ fill, box }], words: [{ text, fill, box }] }. The soft shadow of a strip is left out. */
export function drawnOf(svg) {
  const paths_ = [];
  const words = [];
  for (const [, x, y, width, height, clipped, alone, transform, texts] of svg.matchAll(PIECE)) {
    const tag = clipped ?? alone;
    if (tag) {
      const box = attr(tag, 'filter') ? null : pathBox(tag, clipped ? { x: Number(x), y: Number(y), width: Number(width), height: Number(height) } : null);
      if (box) paths_.push({ fill: attr(tag, 'fill'), box });
    } else words.push(wordBox(texts.match(/<text [^>]*>[^<]*<\/text>/g).at(-1), transform));
  }
  return { paths: paths_, words };
}
