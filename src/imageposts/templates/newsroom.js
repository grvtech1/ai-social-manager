// Newsroom (design v4): the dark, brand-coloured news look. A company logo on a white plate (post.brand, from the logo library), a big
// bold headline over a real photo, stat tiles, people cards with their initials, a Confirmed-vs-Not-stated fact-check, a source row.
// The colour of the whole post is its brand's accent (NVIDIA green, Gemini blue, OpenAI teal...). Real photos sit in rounded frames
// with their credit; the logo's trademark line is part of the last slide. Same slide types as Breaking News, so the AI writes both alike.
import { shortDate } from '../visuals.js';
import { accentOf, logoImage, trademarkLine } from '../logos.js';
import {
  W, H, M, CW, FOOT, iconSvg, label, richText, plainText, pill, photoPanel, ctaBar, footNote, fitLine,
} from './frame.js';

const BG = '#070A0F';
const CARD = '#0E1430';
const EDGE = '#2A3562';
const INK = '#FFFFFF';
const SOFT = '#E3E8FF';
const MUTED = '#9AA6CC';
const DARK = '#06091A';
const GOOD = '#3DDC84';
const BAD = '#FF5A64';

const accentFor = (post) => accentOf(post?.brand);
const mark = (post) => ({ kind: 'color', color: accentFor(post) });

export const theme = (slide, index, post) => {
  const a = accentFor(post);
  return {
    ink: INK, muted: MUTED, ring: a, pillBg: a, pillInk: DARK, teaser: a, chipInk: SOFT, chipBorder: EDGE,
    defs: `<radialGradient id="nrGlow" cx="82%" cy="-6%" r="85%"><stop offset="0" stop-color="${a}" stop-opacity="0.34"/><stop offset="1" stop-color="${a}" stop-opacity="0"/></radialGradient>` +
      `<pattern id="nrGrid" width="54" height="54" patternUnits="userSpaceOnUse"><path d="M54 0H0V54" fill="none" stroke="${a}" stroke-opacity="0.07" stroke-width="1"/></pattern>`,
    background: `<rect width="${W}" height="${H}" fill="${BG}"/><rect width="${W}" height="${H}" fill="url(#nrGlow)"/><rect width="${W}" height="${H}" fill="url(#nrGrid)"/>`,
  };
};

/** The company logo on a white plate at (x, y); `h` is the logo's height. Returns { svg, width, height } (empty when the post has no logo). */
function logoPlate(post, { x, y, h = 46 }) {
  const logo = logoImage(post?.brand);
  if (!logo) return { svg: '', width: 0, height: 0 };
  const maxW = 330;
  const ratio = logo.width / logo.height;
  const lh = Math.min(h, Math.round(maxW / ratio));
  const lw = Math.round(lh * ratio);
  const padX = 24;
  const padY = 14;
  const width = lw + 2 * padX;
  const height = lh + 2 * padY;
  return {
    svg: `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="18" fill="#FFFFFF" filter="url(#tplShadow)"/>` +
      `<image href="${logo.uri}" x="${x + padX}" y="${y + padY}" width="${lw}" height="${lh}" preserveAspectRatio="xMidYMid meet"/>`,
    width, height,
  };
}

/** The slide's big title (its heading, starred words in the brand colour). Returns { svg, bottom, overflow }. */
function title(text, post, { y = 180 } = {}) {
  const t = richText({ text, x: M, y, maxWidth: CW, maxSize: 96, minSize: 56, weight: 800, lsEm: -0.024, lh: 1.03, maxLines: 3, color: INK, accent: mark(post) });
  return { svg: `<rect x="${M}" y="${y - 24}" width="92" height="8" rx="4" fill="${accentFor(post)}"/>` + t.svg, bottom: y + t.height, overflow: t.overflow };
}

// First and last word: "Harvey C. Jones" -> HJ, "Colette Kress" -> CK
const initialsOf = (name) => {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words.at(-1) : null].filter(Boolean).map((w) => w[0].toUpperCase()).join('');
};
const isPersonName = (s) => /^[A-Z][\p{L}.'’-]*(\s+[A-Z][\p{L}.'’-]*){0,2}$/u.test(s) && s.length <= 28;

/** Rows in dark cards: "Name: role" gets the person's initials in a round badge, other rows a numbered or iconed badge. */
function rows(items, { y, post, iconFor = null, floor, gap = 26 }) {
  const a = accentFor(post);
  const parts = [];
  const overflow = [];
  const room = floor - y - gap * (items.length - 1);
  const rowMax = Math.floor(room / items.length);
  const compact = rowMax < 150; // little room (a long title, the sources and the trademark line): smaller text, same look
  items.forEach((item, i) => {
    const split = /:\s/.test(item) && !item.startsWith('http');
    const [head, rest] = split ? [item.slice(0, item.indexOf(':')), item.slice(item.indexOf(':') + 1).trim()] : [item, null];
    const person = rest && isPersonName(head);
    const icon = iconFor?.(item);
    const badge = Math.max(64, Math.min(96, rowMax - 36));
    const tx = M + 34 + badge + 28;
    const maxW = W - M - 34 - tx;
    const t = richText({ text: head, x: tx, y: 0, maxWidth: maxW, maxSize: person ? (compact ? 46 : 56) : (compact ? 38 : 46), minSize: 28, weight: person ? 800 : 700, maxLines: 2, color: INK, accent: mark(post) });
    const sub = rest ? plainText({ text: rest, x: tx, y: 0, maxWidth: maxW, maxSize: compact ? 30 : 36, minSize: 24, weight: 600, color: SOFT, lh: 1.22, maxLines: 2 }) : null;
    const innerH = t.height + (sub ? 8 + sub.height : 0);
    const pad = rowMax >= Math.max(badge, innerH) + 56 ? 56 : 36;
    const h = Math.min(rowMax, Math.max(badge, innerH) + pad);
    const cy = y + Math.round(h / 2);
    const ty = y + Math.round((h - innerH) / 2);
    parts.push(`<rect x="${M}" y="${y}" width="${CW}" height="${h}" rx="26" fill="${CARD}" stroke="${EDGE}" stroke-width="3"/><rect x="${M}" y="${y + 24}" width="10" height="${h - 48}" rx="5" fill="${a}"/>`);
    const bx = M + 34 + badge / 2;
    if (icon) {
      parts.push(iconSvg(icon.name, { x: bx - 32, y: cy - 32, size: 64, color: icon.color, stroke: 2.4 }));
    } else if (person) {
      parts.push(`<circle cx="${bx}" cy="${cy}" r="${badge / 2}" fill="${a}"/>` + label(initialsOf(head), { x: bx, y: cy + 17, size: 50, color: DARK, anchor: 'middle' }));
    } else {
      parts.push(`<circle cx="${bx}" cy="${cy}" r="${badge / 2 - 6}" fill="none" stroke="${a}" stroke-width="6"/>` + label(String(i + 1), { x: bx, y: cy + 17, size: 50, color: a, anchor: 'middle' }));
    }
    parts.push(richText({ text: head, x: tx, y: ty, maxWidth: maxW, maxSize: t.size, minSize: t.size, weight: person ? 800 : 700, maxLines: 2, color: INK, accent: mark(post) }).svg);
    if (sub) parts.push(plainText({ text: rest, x: tx, y: ty + t.height + 8, maxWidth: maxW, maxSize: sub.size, minSize: sub.size, weight: 600, color: SOFT, lh: 1.22, maxLines: 2 }).svg);
    if (t.overflow || sub?.overflow || innerH + pad > rowMax) overflow.push('item');
    y += h + gap;
  });
  return { svg: parts.join(''), bottom: y - gap, overflow };
}

function cover(slide, ctx) {
  const { post, shots } = ctx;
  const a = accentFor(post);
  const en = post.language === 'en';
  const date = post.sources?.[0]?.publishedAt ? shortDate(post.sources[0].publishedAt).toUpperCase() : null;
  const parts = [];
  const overflow = [];
  const plate = logoPlate(post, { x: M, y: 150, h: 46 });
  const badgeText = [String(slide.badge).toUpperCase(), date].filter(Boolean).join(' · ');
  const badge = pill(badgeText, { x: W - M, y: 150 + Math.round((plate.height || 74) / 2) - 37, size: 30, bg: a, fg: DARK, ls: 3, padX: 28, height: 74, anchor: 'end' });
  parts.push(plate.svg, badge.svg);
  const cue = pill(en ? `Full story · ${ctx.total} slides →` : `Poori kahani · ${ctx.total} slide →`, { x: M, y: FOOT - 70, size: 33, bg: a, fg: DARK, padX: 30, height: 70 });
  const photo = slide.photo ? shots?.[slide.photo.assetId] : null;
  const hookOpts = { text: slide.hook, x: M, maxWidth: CW, maxSize: 112, minSize: 64, weight: 800, lsEm: -0.034, lh: 1.0, maxLines: 3, color: INK, accent: mark(post) };
  const subOpts = slide.sub ? { text: slide.sub, x: M, maxWidth: CW, maxSize: 42, minSize: 30, weight: 600, lh: 1.26, maxLines: 3, color: SOFT, accent: mark(post) } : null;
  const hook0 = richText({ ...hookOpts, y: 0 });
  const sub0 = subOpts ? richText({ ...subOpts, y: 0 }) : null;
  const textH = hook0.height + (sub0 ? 26 + sub0.height : 0);
  const ceiling = FOOT - 70 - 34;
  let textTop;
  if (photo) {
    const top = 270;
    textTop = Math.max(top + 330, ceiling - textH);
    parts.push(photoPanel(photo, { x: M, y: top, w: CW, h: textTop - 34 - top, credit: slide.photo.credit, id: 'coverPhoto', align: 'xMidYMin' }));
  } else {
    textTop = Math.max(420, ceiling - textH - 40);
    const cx = Math.round(W / 2);
    const cy = Math.round((250 + textTop - 40) / 2);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="300" fill="${a}" fill-opacity="0.10"/><circle cx="${cx}" cy="${cy}" r="215" fill="none" stroke="${a}" stroke-opacity="0.45" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="140" fill="none" stroke="${a}" stroke-opacity="0.30" stroke-width="3"/>`);
    const big = logoPlate(post, { x: 0, y: 0, h: 96 });
    if (big.width) parts.push(`<g transform="translate(${cx - Math.round(big.width / 2)} ${cy - Math.round(big.height / 2)})">${big.svg}</g>`);
  }
  parts.push(richText({ ...hookOpts, y: textTop }).svg);
  let bottom = textTop + hook0.height;
  if (hook0.overflow) overflow.push('hook');
  if (subOpts) {
    parts.push(richText({ ...subOpts, y: bottom + 26 }).svg);
    bottom += 26 + sub0.height;
    if (sub0.overflow) overflow.push('subtitle');
  }
  parts.push(cue.svg);
  if (bottom > ceiling) overflow.push('cover text runs into the swipe cue');
  return { svg: parts.join(''), overflow, footer: false };
}

function point(slide, ctx) {
  const { post } = ctx;
  const t = title(slide.heading, post);
  const top = t.bottom + 56;
  const b = richText({ text: slide.body, x: M + 44, y: top + 40, maxWidth: CW - 88, maxSize: 58, minSize: 36, weight: 600, lh: 1.22, maxLines: 9, color: SOFT, accent: mark(post) });
  const h = b.height + 80;
  const card = `<rect x="${M}" y="${top}" width="${CW}" height="${h}" rx="30" fill="${CARD}" stroke="${EDGE}" stroke-width="3"/><rect x="${M}" y="${top + 30}" width="10" height="${h - 60}" rx="5" fill="${accentFor(post)}"/>`;
  return { svg: t.svg + card + b.svg, bottom: top + h, overflow: [t.overflow && 'heading', b.overflow && 'text'].filter(Boolean) };
}

function list(slide, ctx) {
  const t = title(slide.heading, ctx.post);
  const r = rows(slide.items, { y: t.bottom + 48, post: ctx.post, floor: ctx.floor });
  return { svg: t.svg + r.svg, bottom: r.bottom, overflow: [t.overflow && 'heading', ...r.overflow].filter(Boolean) };
}

const TONE_ICON = { dont: { name: 'circle-x', color: BAD }, do: { name: 'circle-check', color: GOOD }, info: { name: 'badge-check', color: null } };

function lesson(slide, ctx) {
  const { post } = ctx;
  const t = title(slide.heading, post);
  const st = richText({ text: slide.statement, x: M, y: t.bottom + 30, maxWidth: CW, maxSize: 66, minSize: 44, weight: 700, lsEm: -0.012, lh: 1.08, maxLines: 3, color: SOFT, accent: mark(post) });
  const tone = TONE_ICON[slide.tone ?? 'dont'];
  const toneIcon = { name: tone.name, color: tone.color ?? accentFor(post) };
  // a row that starts with what is known gets a green tick, one that starts with what is not gets an amber question mark
  const iconFor = (item) => (/^(confirmed|official|verified|announced)\b/i.test(item) ? { name: 'circle-check', color: GOOD }
    : /^(not stated|unknown|unverified|allegation|rumou?r|reported)\b/i.test(item) ? { name: 'circle-help', color: '#FFB020' } : toneIcon);
  const r = rows(slide.items, { y: t.bottom + 30 + st.height + 40, post, iconFor, floor: ctx.floor });
  return { svg: t.svg + st.svg + r.svg, bottom: r.bottom, overflow: [t.overflow && 'heading', st.overflow && 'statement', ...r.overflow].filter(Boolean) };
}

function stat(slide, ctx) {
  const { post } = ctx;
  const a = accentFor(post);
  const v = plainText({ text: slide.value, x: M, y: 330, maxWidth: CW, maxSize: 250, minSize: 110, weight: 800, lh: 1, maxLines: 1, color: a, lsEm: -0.03 });
  const l = richText({ text: slide.label, x: M, y: 330 + v.height + 44, maxWidth: CW, maxSize: 56, minSize: 36, weight: 700, lh: 1.18, maxLines: 5, color: INK, accent: mark(post) });
  const bar = `<rect x="${M}" y="262" width="${CW}" height="6" rx="3" fill="${a}"/><rect x="${M}" y="262" width="220" height="6" rx="3" fill="${INK}"/>`;
  return { svg: bar + v.svg + l.svg, bottom: 330 + v.height + 44 + l.height, overflow: [v.overflow && 'number', l.overflow && 'label'].filter(Boolean) };
}

function timeline(slide, ctx) {
  const { post } = ctx;
  const a = accentFor(post);
  const t = title(slide.heading, post);
  const n = slide.events.length;
  const gap = n === 3 ? 235 : 190;
  const top = t.bottom + 70;
  const parts = [t.svg, `<rect x="118" y="${top}" width="6" height="${(n - 1) * gap + 60}" rx="3" fill="${EDGE}"/>`];
  const overflow = t.overflow ? ['heading'] : [];
  let bottom = top;
  slide.events.forEach((e, i) => {
    const y = top + i * gap;
    const d = e.key ? 74 : 54;
    parts.push(`<circle cx="121" cy="${y + d / 2}" r="${d / 2 - 3}" fill="${e.key ? a : BG}" stroke="${e.key ? a : EDGE}" stroke-width="6"/>`);
    parts.push(label(String(e.when).toUpperCase(), { x: 200, y: y + 24, size: 30, color: e.key ? a : MUTED, ls: 4 }));
    const tx = richText({ text: e.text, x: 200, y: y + 42, maxWidth: W - M - 200, maxSize: 50, minSize: 34, weight: e.key ? 800 : 600, lh: 1.15, maxLines: 2, color: e.key ? INK : SOFT, accent: mark(post) });
    parts.push(tx.svg);
    if (tx.overflow) overflow.push('event');
    bottom = Math.max(bottom, y + 42 + tx.height);
  });
  return { svg: parts.join(''), bottom, overflow };
}

function quote(slide, ctx) {
  const { post } = ctx;
  const a = accentFor(post);
  const t = title(slide.heading, post);
  let y = t.bottom + 40;
  const parts = [t.svg, label('“', { x: M - 6, y: y + 250, size: 300, color: a })];
  const said = slide.quote.replace(/"([^"]+)"/g, '“$1”').replace(/'([^']+)'/g, '‘$1’');
  const q = richText({ text: said, x: M, y: y + 60, maxWidth: CW, maxSize: 60, minSize: 38, weight: 700, lh: 1.16, maxLines: 4, lsEm: -0.01, color: INK, accent: mark(post) });
  parts.push(q.svg);
  y += 60 + q.height + 40;
  parts.push(`<rect x="${M}" y="${y}" width="${CW}" height="3" fill="${EDGE}"/>`);
  y += 36;
  parts.push(label(String(slide.truthLabel || (post.language === 'en' ? 'FACT' : 'SACH')).toUpperCase(), { x: M, y: y + 28, size: 34, color: a, ls: 5 }));
  y += 34 + 24;
  const tr = richText({ text: slide.truth, x: M, y, maxWidth: CW, maxSize: 62, minSize: 40, weight: 700, lh: 1.1, maxLines: 4, lsEm: -0.01, color: SOFT, accent: mark(post) });
  parts.push(tr.svg);
  return { svg: parts.join(''), bottom: y + tr.height, overflow: [t.overflow && 'heading', q.overflow && 'quote', tr.overflow && 'truth'].filter(Boolean) };
}

function shot(slide, ctx) {
  const { post } = ctx;
  const img = ctx.shots?.[slide.assetId];
  const t = slide.heading ? title(slide.heading, post) : { svg: '', bottom: 170, overflow: false };
  const overflow = t.overflow ? ['heading'] : [];
  if (!img) return { svg: t.svg, bottom: t.bottom, overflow: [...overflow, 'screenshot missing'] };
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 54, minSize: 36, weight: 600, lh: 1.16, maxLines: 4, color: SOFT, accent: mark(post) }) : null;
  const top = t.bottom + 44;
  const h = Math.max(320, Math.min(img.photo ? 560 : 780, ctx.floor - top - (cap ? cap.height + 50 : 0)));
  const parts = [t.svg, photoPanel(img, { x: M, y: top, w: CW, h, credit: slide.credit, id: 'slidePhoto', fit: img.photo ? 'slice' : 'meet', align: 'xMidYMin' })];
  let bottom = top + h;
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 50, maxWidth: CW, maxSize: cap.size, minSize: cap.size, weight: 600, lh: 1.16, maxLines: 4, color: SOFT, accent: mark(post) }).svg);
    bottom += 50 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

export const draw = { cover, quote, timeline, lesson, list, point, stat, shot };

/** The call to action on the last slide: the sources line, the logo's trademark line, then the bar. */
export function cta(slide, ctx) {
  const { post } = ctx;
  const bar = ctaBar(slide, { bg: CARD, iconColor: accentFor(post), endIcon: 'send' });
  const src = footNote(post, ctx.settings);
  const tm = trademarkLine(post.brand);
  const parts = [`<rect x="0" y="${bar.top}" width="${W}" height="4" fill="${accentFor(post)}"/>`];
  const overflow = [bar.overflow && 'call to action'];
  let top = bar.top;
  if (tm) {
    const l = fitLine(tm, { x: M, y: top - 46, maxWidth: CW, maxSize: 22, minSize: 16, color: MUTED });
    parts.push(l.svg);
    top -= 46;
    overflow.push(l.overflow && 'trademark line');
  }
  if (src) {
    const l = fitLine(src, { x: M, y: top - 50, maxWidth: CW, maxSize: 25, minSize: 18, color: MUTED });
    parts.push(l.svg);
    top -= 50;
    overflow.push(l.overflow && 'sources line');
  }
  return { svg: parts.join('') + bar.svg, top, overflow: overflow.filter(Boolean) };
}
