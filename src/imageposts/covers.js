// The first slide of an image post, the one that has to stop the thumb. Two shapes:
//  - with his photo (his real cut-out, bottom right, like a creator's thumbnail) under a big full-width hook;
//  - without it: a big tilted logo (or icon) tile on the right and the hook below it.
// Both carry the kind badge, what is inside ("Ready prompt andar", the news date and source) and a swipe cue.
import { measure } from '../media/fonts.js';
import { accentWords } from './spec.js';
import {
  W, H, X, WIDTH, TOP, PAPER, FAMILY, esc, kindOf, iconSvg, brandTile, brandsIn, iconFor, block, richBlock, chip, shortDate,
} from './visuals.js';
import { dataUri } from './media.js';

const CUE_Y = H - 214;

/** A logo (or, without one, an icon) on a tilted tile with a glow: "what is this about" at a glance. */
export function heroTile({ logo, icon, x, y, size, angle }) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  const inner = logo
    ? brandTile(logo, { x, y, size })
    : `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.27)}" fill="#FFFFFF" fill-opacity="0.14" stroke="#FFFFFF" stroke-opacity="0.4" stroke-width="3"/>` +
      iconSvg(icon, { x: x + size * 0.22, y: y + size * 0.22, size: size * 0.56, color: '#FFFFFF', stroke: 1.8 });
  return `<g transform="rotate(${angle} ${cx} ${cy})">${inner}</g>`;
}

function swipeCue(anchor) {
  const w = Math.round(measure('Swipe karo', 30, 800) + 112);
  const x = anchor === 'left' ? X : W - X - w;
  return `<rect x="${x}" y="${CUE_Y}" width="${w}" height="68" rx="34" fill="#FFFFFF" filter="url(#glow)"/>` +
    `<text font-family="${FAMILY}" font-size="30" font-weight="800" fill="${PAPER.ink}" x="${x + 34}" y="${CUE_Y + 45}">Swipe karo</text>` +
    iconSvg('arrow-right', { x: x + w - 70, y: CUE_Y + 16, size: 36, color: '#5B3FE0', stroke: 2.8 });
}

/** What the reader gets inside, in two short lines: the news date and source, or "Ready prompt andar". */
export function insideLines(post) {
  const lines = [];
  if (post.kind === 'news') {
    const s = post.sources?.[0];
    const names = [...new Set((post.sources ?? []).map((x) => x.publisher.replace(/\s*\(.*\)$/, '').replace(/ (Help Center|AI for Developers)$/, '')))];
    if (names.length > 1) {
      lines.push({ icon: 'badge-check', text: `${post.sources.length} sources se check kiya` });
      lines.push({ icon: 'newspaper', text: names.slice(0, 3).join(', ') });
    } else {
      if (s?.publishedAt) lines.push({ icon: 'calendar', text: shortDate(s.publishedAt) });
      if (s?.publisher) lines.push({ icon: 'newspaper', text: `Source: ${s.publisher}` });
    }
  } else {
    const types = new Set((post.slides ?? []).map((s) => s.type));
    if (types.has('prompt')) lines.push({ icon: 'copy', text: 'Ready prompt andar hai' });
    if (types.has('steps')) lines.push({ icon: 'list-checks', text: 'Step by step' });
    else if (types.has('compare')) lines.push({ icon: 'zap', text: 'Pehle vs AI ke saath' });
  }
  return lines.slice(0, 2);
}

function infoRows(lines, { x, y }) {
  return lines.map((l, i) => iconSvg(l.icon, { x, y: y + i * 46, size: 32, color: '#FFFFFF', stroke: 2.2 }).replace('<g ', '<g opacity="0.9" ') +
    `<text font-family="${FAMILY}" font-size="29" font-weight="700" fill="#FFFFFF" fill-opacity="0.9" x="${x + 46}" y="${y + i * 46 + 26}">${esc(l.text)}</text>`).join('');
}

function hookOpts(slide, maxSize) {
  return { words: accentWords(slide.hook), maxSize, minSize: 60, weight: 800, color: '#FFFFFF', hlColor: PAPER.ink, hlBg: PAPER.marker, maxLines: 4, lh: 1.12 };
}

/** No photo: a big tilted logo (or icon) tile top right, badge and "what's inside" top left, the hook below. */
export function coverPlain(slide, { post }) {
  const k = kindOf(post);
  const logos = brandsIn([post.title, slide.hook, slide.sub].filter(Boolean).join(' '));
  const icon = slide.icon ?? iconFor(`${slide.hook} ${slide.sub ?? ''}`, k.icon);
  const T = 320;
  const hx = W - X - T + 14;
  const hy = TOP + 8;
  const hero = `<circle cx="${hx + T / 2}" cy="${hy + T / 2}" r="${T}" fill="url(#personGlow)"/>` +
    heroTile({ logo: logos[0], icon, x: hx, y: hy, size: T, angle: 7 }) +
    (logos[1] ? heroTile({ logo: logos[1], x: hx - 120, y: hy + T - 110, size: 170, angle: -9 }) : '');
  const badge = chip(String(slide.badge).toUpperCase(), { x: X, y: TOP + 40, size: 28, bg: '#FFFFFF', fg: k.base, icon: k.icon });
  const info = infoRows(insideLines(post), { x: X, y: TOP + 40 + badge.height + 34 });
  const hookY = hy + T + 70;
  const hook = richBlock({ ...hookOpts(slide, 112), y: hookY });
  const sub = slide.sub ? block({ text: slide.sub, maxSize: 40, minSize: 30, weight: 400, color: '#FFFFFF', opacity: 0.86, y: hookY + hook.height + 30, maxLines: 2, lh: 1.3 }) : null;
  const bottom = hookY + hook.height + (sub ? 30 + sub.height : 0);
  return {
    svg: hero + badge.svg + info + hook.svg + (sub?.svg ?? '') + swipeCue('right'),
    top: TOP, bottom,
    overflow: [hook.overflow && 'hook', sub?.overflow && 'subtitle', bottom > CUE_Y - 24 && 'cover text runs into the swipe cue'].filter(Boolean),
  };
}

/**
 * With his photo: badge, a big full-width hook and the sub on top; his real cut-out bottom right (his face at least
 * 210 px tall, the cut-out running off the bottom edge so no cut line shows), the product logo floating at his side.
 */
export function coverWithCreator(slide, { post, creator, settings }) {
  const k = kindOf(post);
  const logos = brandsIn([post.title, slide.hook, slide.sub].filter(Boolean).join(' '));
  const badge = chip(String(slide.badge).toUpperCase(), { x: X, y: TOP + 20, size: 28, bg: '#FFFFFF', fg: k.base, icon: k.icon });
  const hookY = TOP + 20 + badge.height + 30;
  const hook = richBlock({ ...hookOpts(slide, 104), y: hookY });
  const sub = slide.sub ? block({ text: slide.sub, maxSize: 38, minSize: 30, weight: 400, color: '#FFFFFF', opacity: 0.86, y: hookY + hook.height + 26, maxLines: 2, lh: 1.3 }) : null;
  const textBottom = hookY + hook.height + (sub ? 26 + sub.height : 0);
  const lines = insideLines(post);
  const infoY = textBottom + 40;
  const info = infoRows(lines, { x: X, y: infoY });
  const infoBottom = infoY + lines.length * 46;

  // His face: as big as the space under the text allows (210–320 px tall), its chin above the progress dots.
  const F = Math.round(Math.min(320, Math.max(210, (H - 175 - textBottom - 40) / 1.5)));
  const s = F / creator.face.h;
  const faceX = W - X - F * 0.9;
  let faceY = textBottom + 40 + 0.95 * F;
  const imgH = creator.height * s;
  const bottomGap = H + 8 - (faceY - creator.face.cy * s + imgH);
  if (bottomGap > 0) faceY += bottomGap;                 // the cut-out must run off the bottom edge
  const imgX = Math.round(faceX - creator.face.cx * s);
  const imgY = Math.round(faceY - creator.face.cy * s);
  const person = `<circle cx="${Math.round(faceX)}" cy="${Math.round(faceY + F * 0.9)}" r="${Math.round(F * 2.1)}" fill="url(#personGlow)"/>` +
    `<image href="${creator.uri ?? dataUri(creator.file, creator.mime)}" x="${imgX}" y="${imgY}" width="${Math.round(creator.width * s)}" height="${Math.round(imgH)}" filter="url(#person)"/>`;

  const icon = slide.icon ?? iconFor(`${slide.hook} ${slide.sub ?? ''}`, k.icon);
  const T = 168;
  const tx = X + 10;
  const ty = Math.max(infoBottom + 34, Math.round(faceY - T * 0.55));
  const tile = ty + T < CUE_Y - 20
    ? heroTile({ logo: logos[0], icon, x: tx, y: ty, size: T, angle: -8 }) +
      (logos[1] ? heroTile({ logo: logos[1], x: tx + T * 0.72, y: ty - T * 0.5, size: 118, angle: 8 }) : '')
    : '';
  // A photo made or edited by AI says so on the picture (as AI avatar covers do).
  const aiTag = creator.aiMade && settings?.imagePosts?.aiNote !== false
    ? `<rect x="${W - X - 196}" y="${CUE_Y + 6}" width="196" height="56" rx="28" fill="#000000" fill-opacity="0.72" stroke="#FFFFFF" stroke-width="2.5"/>` +
      `<text font-family="${FAMILY}" font-size="27" font-weight="800" fill="#FFFFFF" x="${W - X - 98}" y="${CUE_Y + 44}" text-anchor="middle">AI photo</text>`
    : '';
  return {
    svg: person + badge.svg + hook.svg + (sub?.svg ?? '') + info + tile + swipeCue('left') + aiTag,
    top: TOP, bottom: textBottom,
    overflow: [hook.overflow && 'hook', sub?.overflow && 'subtitle', faceY + F * 0.55 > H - 120 && 'no room for his face under the text'].filter(Boolean),
  };
}
