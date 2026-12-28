// The part of the frame above him when his picture is moved down: his own wall goes on. The rows that are free above his hair are mirrored upwards, back and
// forth where the gap is taller than they are, and get softer towards the top, so that what was mirrored is not read as a second shelf. His own picture below
// is not touched, and nothing here moves by itself: the wall is still while he is.
// The player draws the same wall from the same numbers (his.stage.js).
import { softAt, WALL_SOFTER, wallRows } from '../../public/v5/features/edit/place.rule.js';

/** One step of the softness: a blurred copy laid over the rows, more of it the higher they are. */
function soften({ w, shift, step: [px, begins, whole], from, to, k }) {
  const part = Math.min(8, px / 2); // blurred at a smaller size
  const low = 2 * Math.ceil(Math.max(48, shift / part) / 2); // gblur spoils the colours of a picture of a few rows (green stripes)
  const weight = `st(0,clip(((H-1-Y)/H-${begins})/${whole - begins},0,1));255*ld(0)*ld(0)*(3-2*ld(0))`;
  return [
    `${from}split=2[sharp${k}][copy${k}]`,
    `[copy${k}]scale=${w / part}:${low},gblur=sigma=${px / part}:sigmaV=${(px * low) / shift}:steps=2,scale=${w}:${shift}[soft${k}]`,
    `nullsrc=s=${w}x${shift}:r=1:d=1,format=gray,geq=lum='${weight}',split=3[y${k}][u${k}][v${k}]`,
    `[u${k}]scale=${w / 2}:${shift / 2}[uu${k}]`, `[v${k}]scale=${w / 2}:${shift / 2}[vv${k}]`,
    `[y${k}][uu${k}][vv${k}]mergeplanes=0x001020:yuv420p[mask${k}]`,
    `[sharp${k}][soft${k}][mask${k}]maskedmerge${to}`,
  ];
}

/**
 * ffmpeg: [from] (w x h, yuv420p) with its picture moved down by `shift` rows and his wall above it, as [to]. `hair`: the row of his hair in [from]. `empty`:
 * the rows above are 0 (his matte: he is not there).
 */
export function wallAbove({ w, h, shift, hair, from, to, empty = false }) {
  const body = `[wall_b]crop=${w}:${h - shift}:0:0[wall_body]`;
  const join = `[wall_top][wall_body]vstack${to}`;
  if (empty) return [`${from}split=2[wall_b][wall_t]`, body, `[wall_t]crop=${w}:${shift}:0:0,lut=c0=0[wall_top]`, join].join(';');
  const { rows, times } = wallRows(shift, hair);
  const strips = Array.from({ length: times }, (_, k) => k); // 0 is the lowest one
  return [
    `${from}split=2[wall_b][wall_t]`, body,
    `[wall_t]crop=${w}:${rows}:0:0,split=${times}${strips.map((k) => `[wall_r${k}]`).join('')}`,
    ...strips.map((k) => `[wall_r${k}]${k % 2 ? 'null' : 'vflip'}[wall_s${k}]`),
    `${[...strips].reverse().map((k) => `[wall_s${k}]`).join('')}${times > 1 ? `vstack=${times},` : ''}crop=${w}:${shift}:0:${times * rows - shift}[wall_0]`,
    ...WALL_SOFTER.flatMap((step, k) => soften({ w, shift, step, from: `[wall_${k}]`, to: k + 1 < WALL_SOFTER.length ? `[wall_${k + 1}]` : '[wall_top]', k })),
    join,
  ].join(';');
}

/** The same wall as SVG over the rows 0 to `shift`. `picture`: the id of his picture in the drawing, not moved yet; `hair`: the row of his hair in it. */
export function wallSvg({ w, shift, hair, picture }) {
  const { rows, times } = wallRows(shift, hair);
  const strip = (_, k) => `<g transform="translate(0 ${shift - (k % 2 ? k + 1 : k) * rows})${k % 2 ? '' : ' scale(1 -1)'}" clip-path="url(#wall_rows)"><use href="${picture}"/></g>`;
  const softer = WALL_SOFTER.map((step, k) => `<filter id="wall_f${k}" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="${step[0]}"/></filter>`
    + `<linearGradient id="wall_l${k}" x1="0" y1="0" x2="0" y2="1">${Array.from({ length: 9 }, (_, i) => `<stop offset="${i / 8}" stop-color="#fff" stop-opacity="${softAt(step, 1 - i / 8).toFixed(3)}"/>`).join('')}</linearGradient>`
    + `<mask id="wall_m${k}" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${shift}"><rect width="${w}" height="${shift}" fill="url(#wall_l${k})"/></mask>`).join('');
  return `<defs><clipPath id="wall_rows"><rect width="${w}" height="${rows}"/></clipPath><clipPath id="wall_gap"><rect width="${w}" height="${shift}"/></clipPath>`
    + `<g id="wall">${Array.from({ length: times }, strip).join('')}</g>${softer}</defs>`
    + `<g clip-path="url(#wall_gap)"><use href="#wall"/>${WALL_SOFTER.map((_, k) => `<g mask="url(#wall_m${k})"><use href="#wall" filter="url(#wall_f${k})"/></g>`).join('')}</g>`;
}
