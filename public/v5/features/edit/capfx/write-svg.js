// Parts of a moving look at second t -> SVG on the 1080 x 1920 frame, as write-ass.js writes them into the video: the same places, times and
// moves. Every letter is set at its own x, as libass sets them, so no pair kerning can move one. Pure; attributes only, no style.
import { html } from '../../../core/html.js';
import { widthOf, emOf } from './layout.js';

const FONT = 'Caption, Inter, sans-serif';
const SHADOW_ALPHA = 0.61; // the file's &H64000000
const one = (v) => Math.round(v * 10) / 10;
const two = (v) => Math.round(v * 100) / 100;
const between = (v) => Math.max(0, Math.min(1, v));

function sizeAt(keys, ms) {
  const i = keys.findIndex(([at]) => at > ms);
  if (i < 0) return keys.at(-1)[1];
  if (i === 0) return keys[0][1];
  const [[a, from], [b, to]] = [keys[i - 1], keys[i]];
  return from + (to - from) * ((ms - a) / (b - a));
}

/** Where a part's own move is at second t: { dy, scale, reach (of its wipe) }. */
function moveAt(part, t) {
  const ms = Math.round((t - part.from) * 1000);
  return {
    dy: part.rise ? one(part.rise.dy * (1 - between(ms / part.rise.ms))) : 0,
    scale: part.spring ? two(sizeAt(part.spring, ms)) : 1,
    reach: part.wipe ? Math.round(part.wipe.x0 + 2 + (part.wipe.x1 - part.wipe.x0 - 2) * between(ms / part.wipe.ms)) : 0,
  };
}

/** The parts on screen at second t with where each is in its move; `key` changes exactly when the picture does. */
export function frameAt(parts, t) {
  const shown = parts.flatMap((part, i) => (t >= part.from && t < part.to ? [{ part, i, ...moveAt(part, t) }] : []));
  shown.sort((a, b) => a.part.layer - b.part.layer || a.i - b.i);
  return Object.freeze({ shown, key: shown.map((s) => `${s.i}:${s.dy}:${s.scale}:${s.reach}`).join(' ') });
}

const turn = (part) => (part.turn ? `rotate(${-part.turn} ${part.org[0]} ${part.org[1]}) ` : ''); // the file counts up to the left, SVG to the right
const points = (d) => `${d.map(([op, ...v]) => `${op}${v.join(' ')}`).join('')}Z`;

function path({ part, dy, reach }, clip) {
  const soft = part.blur ? html` stroke="${part.fill}" stroke-width="${part.blur}" stroke-opacity="${two(part.alpha * 0.35)}"` : '';
  const shape = html`<path d="${points(part.d)}" transform="${turn(part)}translate(${one(part.x)} ${one(part.y + dy)})" fill="${part.fill}" fill-opacity="${part.alpha}"${soft}/>`;
  if (!part.wipe) return shape;
  const { x0, y0, y1 } = part.wipe;
  return html`<clipPath id="${clip}"><rect x="${x0}" y="${y0}" width="${Math.max(0, reach - x0)}" height="${y1 - y0}"/></clipPath><g clip-path="url(#${clip})">${shape}</g>`;
}

function word({ part, dy, scale }) {
  const spacing = part.spacing ?? 0;
  const xs = [...part.text].reduce((out, ch) => ({ at: [...out.at, one(out.x)], x: out.x + widthOf(ch, part.size, spacing) }), { at: [], x: part.x }).at.join(' ');
  const [cx, cy] = [part.x + part.w / 2 - spacing / 2, part.base + (part.size * 660) / 2929 - part.size / 2];
  const grow = scale === 1 ? '' : ` translate(${one(cx)} ${one(cy)}) scale(${scale}) translate(${one(-cx)} ${one(-cy)})`;
  const letters = (attrs, x = 0) => html`<text x="${x ? xs.split(' ').map((v) => one(Number(v) + x)).join(' ') : xs}" y="${one(part.base + x)}" font-family="${FONT}" font-weight="800" font-size="${emOf(part.size).toFixed(2)}" ${attrs}>${part.text}</text>`;
  const edge = html`stroke="#000000" stroke-width="${part.outline * 2}" stroke-linejoin="round"`;
  const move = `${turn(part)}${dy ? `translate(0 ${dy})` : ''}${grow}`.trim();
  return html`<g${move ? html` transform="${move}"` : ''}>${part.shadow ? letters(html`fill="#000000" opacity="${SHADOW_ALPHA}" ${edge}`, part.shadow) : ''}${part.outline ? letters(html`fill="none" ${edge}`) : ''}${letters(html`fill="${part.fill}"`)}</g>`;
}

/** The picture of a frame (frameAt). id: its own on the page, for the wipes. */
export const fxSvg = (frame, id = 'capfx') => html`${frame.shown.map((s) => (s.part.kind === 'path' ? path(s, `${id}-${s.i}`) : word(s)))}`;
