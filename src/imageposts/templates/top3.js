// Top 3 Countdown: a new colour on every slide. A navy cover (TOP 3, the question, three tilted tiles with the picks'
// logos, #1 a mystery); then #3, #2, #1 each on its own colour with a giant faint rank number, a logo tile, the name,
// a price/plan pill and why; a white closing list with a navy call-to-action bar.
import { KIND, brandsIn, brandSvg, iconFor } from '../visuals.js';
import {
  W, H, M, CW, FOOT, MARKER, iconSvg, label, richText, plainText, pill, cutout, ctaBar, photoPanel, footNote, aiPhotoTag, fitLine,
} from './frame.js';

const NAVY = '#0D1028';
const RANK_COLOR = { 3: '#FF6B1A', 2: '#2F5BFF', 1: '#10B981' };
const MARK = { kind: 'marker', bg: MARKER, color: NAVY };

export function theme(slide) {
  if (slide.type === 'cover') {
    return {
      ink: '#FFFFFF', muted: '#C7C9D6', ring: '#FFFFFF', pillBg: '#FFD60A', pillInk: NAVY, teaser: '#FFD60A', chipInk: '#FFFFFF', chipBorder: '#9A9DB0',
      defs: '<radialGradient id="navyA" cx="0.85" cy="0.12" r="0.62"><stop offset="0" stop-color="#7C5CFF" stop-opacity="0.45"/><stop offset="1" stop-color="#7C5CFF" stop-opacity="0"/></radialGradient>' +
        '<radialGradient id="navyB" cx="0.1" cy="0.95" r="0.55"><stop offset="0" stop-color="#22D3EE" stop-opacity="0.22"/><stop offset="1" stop-color="#22D3EE" stop-opacity="0"/></radialGradient>',
      background: `<rect width="${W}" height="${H}" fill="${NAVY}"/><rect width="${W}" height="${H}" fill="url(#navyA)"/><rect width="${W}" height="${H}" fill="url(#navyB)"/>`,
    };
  }
  if (slide.type === 'rank') {
    const c = RANK_COLOR[slide.rank];
    return { ink: '#FFFFFF', muted: '#FFFFFF', ring: '#FFFFFF', pillBg: '#FFFFFF', pillInk: c, teaser: '#FFFFFF', chipInk: '#FFFFFF', chipBorder: '#FFFFFF', defs: '', background: `<rect width="${W}" height="${H}" fill="${c}"/>` };
  }
  return { ink: NAVY, muted: '#667085', ring: NAVY, pillBg: NAVY, pillInk: '#FFFFFF', teaser: NAVY, chipInk: NAVY, chipBorder: '#98A2B3', defs: '', background: `<rect width="${W}" height="${H}" fill="#FFFFFF"/>` };
}

/** The pick's logo when its name is a known product, else a bot (GPT) or a fitting icon, in the pick's colour. */
function markOf(name, { x, y, size, color }) {
  const logo = brandsIn(name, 1)[0];
  if (logo) return brandSvg(logo, { x, y, size });
  if (/\b(gpt|chatgpt|openai)\b/i.test(name)) return iconSvg('bot', { x, y, size, color, stroke: 1.8 });
  return iconSvg(iconFor(name, 'sparkles'), { x, y, size, color, stroke: 1.8 });
}

function tile({ x, y, size, rot, inner, badge, badgeColor }) {
  const cx = x + size / 2;
  const cy = y + size / 2;
  return `<g transform="rotate(${rot} ${cx} ${cy})"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.26)}" fill="#FFFFFF" filter="url(#tplPerson)"/>${inner}` +
    `<circle cx="${x + size + 14}" cy="${y - 14}" r="32" fill="${badgeColor}" stroke="${NAVY}" stroke-width="5"/>` +
    label(String(badge), { x: x + size + 14, y: y - 2, size: 34, color: '#FFFFFF', anchor: 'middle' }) + '</g>';
}

function cover(slide, ctx) {
  const { post, creator, total } = ctx;
  const parts = [];
  const overflow = [];
  let x = M;
  for (const c of [
    { t: String(slide.badge).toUpperCase(), bg: '#FFD60A', fg: NAVY, ls: 4, size: 32 },
    { t: KIND[post.kind]?.label ?? 'AI', bg: 'none', fg: '#FFFFFF', ls: 3, size: 30, border: true },
    { t: `${total} slide`, bg: 'none', fg: '#FFFFFF', ls: 0, size: 30, border: true, weight: 700 },
  ]) {
    const p = pill(c.t, { x, y: 170, size: c.size, bg: c.bg, fg: c.fg, ls: c.ls, weight: c.weight ?? 800, padX: 28, height: 64, border: c.border ? { color: '#9A9DB0', width: 3 } : null });
    parts.push(p.svg);
    x += p.width + 18;
  }
  const hook = richText({ text: slide.hook, x: M, y: 270, maxWidth: CW, maxSize: 120, minSize: 70, lsEm: -0.033, lh: 1.0, maxLines: 3, color: '#FFFFFF', accent: MARK });
  parts.push(hook.svg);
  if (hook.overflow) overflow.push('hook');
  let bottom = 270 + hook.height;
  if (slide.sub) {
    const sub = richText({ text: slide.sub, x: M, y: bottom + 40, maxWidth: 560, maxSize: 42, minSize: 30, weight: 600, lh: 1.3, maxLines: 3, color: '#E3E4EC', accent: { kind: 'color', color: '#FFFFFF' } });
    parts.push(sub.svg);
    bottom += 40 + sub.height;
    if (sub.overflow) overflow.push('subtitle');
  }
  // the three tiles: #3 and #2 show their logos, #1 stays a mystery
  const ranks = post.slides.filter((s) => s.type === 'rank');
  const named = (r) => ranks.find((s) => s.rank === r)?.name ?? '';
  const ty = Math.max(bottom + 60, 800);
  parts.push(
    tile({ x: 70, y: ty, size: 180, rot: -8, badge: 3, badgeColor: RANK_COLOR[3], inner: markOf(named(3), { x: 70 + 35, y: ty + 35, size: 110, color: RANK_COLOR[3] }) }),
    tile({ x: 300, y: ty + 60, size: 180, rot: 6, badge: 2, badgeColor: RANK_COLOR[2], inner: markOf(named(2), { x: 300 + 35, y: ty + 95, size: 110, color: RANK_COLOR[2] }) }),
    tile({ x: 160, y: ty + 260, size: 150, rot: -3, badge: 1, badgeColor: RANK_COLOR[1], inner: label('?', { x: 160 + 75, y: ty + 260 + 122, size: 130, color: RANK_COLOR[1], anchor: 'middle' }) }),
  );
  if (ty + 260 + 150 > FOOT - 70) overflow.push('tiles run into the swipe cue');
  if (creator?.onCover) parts.push(cutout(creator, { cx: 880, cy: 1090, fh: 240, id: 'coverCut' }).svg, aiPhotoTag(creator, ctx.settings, { right: W - M, bottom: FOOT - 6 }));
  parts.push(label('Countdown shuru →', { x: M, y: FOOT - 14, size: 36, color: '#FFD60A' }));
  return { svg: parts.join(''), overflow, footer: false };
}

function rank(slide, ctx) {
  const c = RANK_COLOR[slide.rank];
  const parts = [label(String(slide.rank), { x: W + 40, y: 1010, size: 980, color: '#FFFFFF', opacity: 0.16, anchor: 'end', ls: -40 })];
  const overflow = [];
  parts.push(plainText({ text: `#${slide.rank} · ${slide.kicker.toUpperCase()}`, x: M, y: 180, maxWidth: CW, maxSize: 36, minSize: 26, maxLines: 1, color: '#FFFFFF', lsEm: 0.08 }).svg);
  parts.push(`<rect x="${M}" y="260" width="250" height="250" rx="64" fill="#FFFFFF" filter="url(#tplShadow)"/>`, markOf(slide.name, { x: M + 45, y: 305, size: 160, color: c }));
  const name = plainText({ text: slide.name, x: M, y: 560, maxWidth: CW, maxSize: 108, minSize: 60, lh: 1.0, maxLines: 2, color: '#FFFFFF', lsEm: -0.037 });
  parts.push(name.svg);
  if (name.overflow) overflow.push('name');
  // as in the preview: the name high, the price pill and the reason lower down (they move down only for a long name)
  let y = Math.max(560 + name.height + 40, 800);
  if (slide.tag) {
    const tag = pill(slide.tag, { x: M, y, size: 36, bg: '#FFFFFF', fg: c, padX: 30, height: 72 });
    if (tag.width > CW) overflow.push('tag');
    parts.push(tag.svg);
    y += 72 + 30;
  }
  y = Math.max(y, 900);
  const why = richText({ text: slide.why, x: M, y, maxWidth: 900, maxSize: 52, minSize: 34, weight: 700, lh: 1.22, maxLines: 4, color: '#FFFFFF', accent: MARK });
  parts.push(why.svg);
  if (why.overflow) overflow.push('why');
  return { svg: parts.join(''), bottom: y + why.height, overflow };
}

/** The closing list on white: "Title: more" rows with the product's logo, like the free options. */
function list(slide, ctx) {
  const head = richText({ text: slide.heading, x: M, y: 170, maxWidth: CW, maxSize: 84, minSize: 50, lsEm: -0.036, lh: 1.04, maxLines: 3, color: NAVY, accent: MARK });
  const parts = [head.svg];
  const overflow = head.overflow ? ['heading'] : [];
  let y = 170 + head.height + 60;
  const gap = 28;
  const room = Math.floor((ctx.floor - y - gap * (slide.items.length - 1)) / slide.items.length);
  for (const it of slide.items) {
    const i = it.indexOf(': ');
    const title = i > 0 ? it.slice(0, i) : it;
    const rest = i > 0 ? it.slice(i + 2) : null;
    const tx = M + 34 + 84 + 34;
    const maxW = W - M - 30 - tx;
    const t = richText({ text: title, x: tx, y: 0, maxWidth: maxW, maxSize: 52, minSize: 32, maxLines: 2, color: NAVY, accent: MARK });
    const s = rest ? richText({ text: rest, x: tx, y: 0, maxWidth: maxW, maxSize: 38, minSize: 26, weight: 600, lh: 1.25, maxLines: 2, color: '#475467', accent: MARK }) : null;
    const inner = t.height + (s ? 6 + s.height : 0);
    const h = Math.min(room, Math.max(84, inner) + 70);
    const ty = y + (h - inner) / 2;
    parts.push(`<rect x="${M}" y="${y}" width="${CW}" height="${h}" rx="28" fill="#FFFFFF" stroke="#E4E7EC" stroke-width="3"/>`, markOf(title, { x: M + 34, y: y + (h - 84) / 2, size: 84, color: NAVY }),
      richText({ text: title, x: tx, y: ty, maxWidth: maxW, maxSize: t.size, minSize: t.size, maxLines: 2, color: NAVY, accent: MARK }).svg);
    if (s) parts.push(richText({ text: rest, x: tx, y: ty + t.height + 6, maxWidth: maxW, maxSize: s.size, minSize: s.size, weight: 600, lh: 1.25, maxLines: 2, color: '#475467', accent: MARK }).svg);
    if (t.overflow || s?.overflow || inner + 70 > room) overflow.push('item');
    y += h + gap;
  }
  return { svg: parts.join(''), bottom: y - gap, overflow };
}

function point(slide, ctx) {
  const head = richText({ text: slide.heading, x: M, y: 190, maxWidth: CW, maxSize: 84, minSize: 50, lsEm: -0.036, lh: 1.04, maxLines: 3, color: NAVY, accent: MARK });
  const body = richText({ text: slide.body, x: M, y: 190 + head.height + 46, maxWidth: CW, maxSize: 54, minSize: 34, weight: 600, lh: 1.3, maxLines: 9, color: '#344054', accent: MARK });
  return { svg: head.svg + body.svg, bottom: 190 + head.height + 46 + body.height, overflow: [head.overflow && 'heading', body.overflow && 'text'].filter(Boolean) };
}

function shot(slide, ctx) {
  const img = ctx.shots?.[slide.assetId];
  if (!img) return { svg: '', bottom: 170, overflow: ['screenshot missing'] };
  const head = slide.heading ? richText({ text: slide.heading, x: M, y: 170, maxWidth: CW, maxSize: 64, minSize: 42, lh: 1.05, maxLines: 2, color: NAVY, accent: MARK }) : { svg: '', height: 0 };
  const top = 170 + (head.height ? head.height + 36 : 0);
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 48, minSize: 32, weight: 700, lh: 1.2, maxLines: 3, color: NAVY, accent: MARK }) : null;
  const h = Math.max(320, Math.min(780, ctx.floor - top - (cap ? cap.height + 46 : 0)));
  const parts = [head.svg, photoPanel(img, { x: M, y: top, w: CW, h, credit: slide.credit, id: 'slidePhoto', fit: img.photo ? 'slice' : 'meet' })];
  let bottom = top + h;
  const overflow = [];
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 46, maxWidth: CW, maxSize: cap.size, minSize: cap.size, weight: 700, lh: 1.2, maxLines: 3, color: NAVY, accent: MARK }).svg);
    bottom += 46 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

export const draw = { cover, rank, list, point, shot };

/** The navy bar: the comment question ("Aapka pick? 1, 2 ya 3"), and the sources line above it for news. */
export function cta(slide, ctx) {
  const bar = ctaBar(slide, { bg: NAVY, icon: 'message-circle' });
  const src = footNote(ctx.post, ctx.settings);
  const line = src ? fitLine(src, { x: M, y: bar.top - 58, maxWidth: CW, maxSize: 24, minSize: 18, color: '#667085' }) : null;
  return { svg: (line?.svg ?? '') + bar.svg, top: line ? bar.top - 58 : bar.top, overflow: [bar.overflow && 'call to action', line?.overflow && 'sources line'].filter(Boolean) };
}
