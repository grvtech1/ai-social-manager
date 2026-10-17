// Guess Karo (quiz): a game show. Yellow and black, thick borders with hard shadows ("neo" cards). The cover asks
// the question with 2-4 answer cards (A, B...); the dark slide after it reveals the answer in huge letters; info cards
// follow; the dark ending asks "Aapne sahi guess kiya?" and for the letter in the comments.
import { KIND, brandsIn, brandSvg, handleOf, iconFor } from '../visuals.js';
import {
  W, H, M, CW, FOOT, iconSvg, label, richText, plainText, pill, textWidth, cutout, photoPanel, footNote, aiPhotoTag, fitLine,
} from './frame.js';

const YELLOW = '#FFD60A';
const BLACK = '#0A0A0A';
const LETTERS = ['A', 'B', 'C', 'D'];
const NEGATIVE = /^(nahi|nahin|no|na|galat|false|jhooth|kabhi nahi)$/i;

const light = { ink: BLACK, muted: '#5C4B00', ring: BLACK, pillBg: BLACK, pillInk: YELLOW, teaser: BLACK, chipInk: BLACK, chipBorder: BLACK, bg: YELLOW };
const dark = { ink: '#FFFFFF', muted: '#A3A3A3', ring: YELLOW, pillBg: YELLOW, pillInk: BLACK, teaser: YELLOW, chipInk: '#E5E5E5', chipBorder: '#525252', bg: BLACK };

export function theme(slide) {
  const t = slide.type === 'answer' || slide.type === 'cta' ? dark : light;
  return { ...t, defs: '', background: `<rect width="${W}" height="${H}" fill="${t.bg}"/>` };
}

/** A white card with a thick black border and a hard black shadow down-right. */
function neo(x, y, w, h, rx = 30) {
  return `<rect x="${x + 12}" y="${y + 12}" width="${w}" height="${h}" rx="${rx}" fill="${BLACK}"/>` +
    `<rect x="${x + 3}" y="${y + 3}" width="${w - 6}" height="${h - 6}" rx="${rx - 2}" fill="#FFFFFF" stroke="${BLACK}" stroke-width="6"/>`;
}

/** A logo when the text names a product, else a fitting icon. */
function mark(text, { x, y, size }) {
  const logo = brandsIn(text, 1)[0];
  if (logo) return brandSvg(logo, { x, y, size });
  if (/\b(gpt|chatgpt|openai)\b/i.test(text)) return iconSvg('bot', { x, y, size, color: BLACK, stroke: 1.8 });
  return iconSvg(iconFor(text, 'sparkles'), { x, y, size, color: BLACK, stroke: 1.8 });
}

function cover(slide, ctx) {
  const { post, creator, total } = ctx;
  const parts = [];
  const overflow = [];
  let x = M;
  for (const c of [
    { t: String(slide.badge).toUpperCase(), bg: BLACK, fg: YELLOW, ls: 4, size: 32 },
    { t: KIND[post.kind]?.label ?? 'AI', bg: 'none', fg: BLACK, ls: 3, size: 30, border: true },
    { t: `${total} slide · 30 sec`, bg: 'none', fg: BLACK, ls: 0, size: 30, border: true, weight: 700 },
  ]) {
    const p = pill(c.t, { x, y: 170, size: c.size, bg: c.bg, fg: c.fg, ls: c.ls, weight: c.weight ?? 800, padX: 28, height: 64, border: c.border ? { color: BLACK, width: 4 } : null });
    parts.push(p.svg);
    x += p.width + 18;
  }
  const q = richText({ text: slide.hook, x: M, y: 270, maxWidth: CW, maxSize: 112, minSize: 66, lsEm: -0.035, lh: 1.02, maxLines: 4, color: BLACK, accent: { kind: 'underline', line: BLACK } });
  parts.push(q.svg);
  if (q.overflow) overflow.push('question');
  const options = slide.options ?? [];
  const two = options.length <= 2;
  const cardW = 440;
  const cardH = two ? 168 : 132;
  const top = Math.max(270 + q.height + 70, two ? 690 : 640);
  options.forEach((o, i) => {
    const cx = M + (i % 2) * (cardW + 40);
    const cy = top + Math.floor(i / 2) * (cardH + 36);
    const d = two ? 92 : 76;
    const t = plainText({ text: o.toUpperCase(), x: cx + 34 + d + 28, y: cy + (cardH - (two ? 66 : 54) * 1.05) / 2, maxWidth: cardW - 34 - d - 28 - 30, maxSize: two ? 66 : 54, minSize: 34, maxLines: 1, color: BLACK });
    parts.push(neo(cx, cy, cardW, cardH), `<circle cx="${cx + 34 + d / 2}" cy="${cy + cardH / 2}" r="${d / 2}" fill="${BLACK}"/>`,
      label(LETTERS[i], { x: cx + 34 + d / 2, y: cy + cardH / 2 + (two ? 17 : 14), size: two ? 48 : 40, color: YELLOW, anchor: 'middle' }), t.svg);
    if (t.overflow) overflow.push('option');
  });
  const optBottom = top + Math.ceil(options.length / 2) * (cardH + 36) - 36;
  if (creator?.onCover) parts.push(cutout(creator, { cx: 870, cy: Math.max(1095, optBottom + 200), fh: 250, id: 'coverCut' }).svg, aiPhotoTag(creator, ctx.settings, { right: W - M, bottom: FOOT - 6 }));
  parts.push(label('Socho... phir swipe karo →', { x: M, y: FOOT - 14, size: 42, color: BLACK }));
  if (optBottom > FOOT - 100) overflow.push('options run into the swipe cue');
  return { svg: parts.join(''), overflow, footer: false };
}

function answer(slide, ctx) {
  const parts = [pill('JAWAB', { x: M, y: 170, size: 32, bg: YELLOW, fg: BLACK, ls: 4, padX: 28, height: 64 }).svg];
  const overflow = [];
  const word = slide.word.toUpperCase();
  const iconSize = 170;
  const w = plainText({ text: word, x: 50, y: 250, maxWidth: CW - iconSize - 36, maxSize: 300, minSize: 140, lh: 0.95, maxLines: 1, color: YELLOW, lsEm: -0.04 });
  parts.push(w.svg);
  const wordW = textWidth(word, w.size, 800, w.size * -0.04);
  const neg = NEGATIVE.test(slide.word.trim());
  parts.push(iconSvg(neg ? 'circle-x' : 'circle-check', { x: 50 + wordW + 36, y: 250 + (w.size * 0.95 - iconSize) / 2 + w.size * 0.05, size: iconSize, color: neg ? '#EF4444' : '#22C55E', stroke: 2.2 }));
  if (w.overflow) overflow.push('answer word');
  const sy = 250 + w.height + 30;
  parts.push(label('Sahi jawab:', { x: M, y: sy + 34, size: 42, weight: 700, color: '#A3A3A3' }) + label(slide.answer, { x: M + textWidth('Sahi jawab: ', 42, 700), y: sy + 34, size: 42, color: '#FFFFFF' }));
  const body = richText({ text: slide.body, x: M, y: sy + 100, maxWidth: CW, maxSize: 64, minSize: 40, lh: 1.16, maxLines: 6, color: '#FFFFFF', accent: { kind: 'marker', bg: YELLOW, color: BLACK } });
  parts.push(body.svg);
  if (body.overflow) overflow.push('text');
  return { svg: parts.join(''), bottom: sy + 100 + body.height, overflow };
}

/** Info cards: "Title: more" items as neo cards with a logo (or icon) tile; a point or stat as one big card. */
function list(slide, ctx) {
  const head = richText({ text: slide.heading, x: M, y: 170, maxWidth: CW, maxSize: 90, minSize: 56, lsEm: -0.03, lh: 1.02, maxLines: 2, color: BLACK, accent: { kind: 'underline', line: BLACK } });
  const parts = [head.svg];
  const overflow = head.overflow ? ['heading'] : [];
  const items = slide.items;
  let y = 170 + head.height + 60;
  const gap = 40;
  const room = Math.floor((ctx.floor - y - gap * (items.length - 1)) / items.length);
  for (const it of items) {
    const i = it.indexOf(': ');
    const title = i > 0 ? it.slice(0, i) : it;
    const rest = i > 0 ? it.slice(i + 2) : null;
    const tx = M + 34 + 132 + 34;
    const maxW = W - M - 12 - tx - 30;
    const t = richText({ text: title, x: tx, y: 0, maxWidth: maxW, maxSize: 50, minSize: 32, maxLines: 2, color: BLACK, accent: { kind: 'underline', line: BLACK } });
    const s = rest ? richText({ text: rest, x: tx, y: 0, maxWidth: maxW, maxSize: 38, minSize: 28, weight: 600, lh: 1.25, maxLines: 2, color: '#3D3D3D', accent: { kind: 'underline', line: BLACK } }) : null;
    const inner = t.height + (s ? 8 + s.height : 0);
    const h = Math.min(room, Math.max(132, inner) + 60);
    parts.push(neo(M, y, CW - 12, h), `<rect x="${M + 34}" y="${y + (h - 132) / 2}" width="132" height="132" rx="30" fill="#FFF7CC"/>`, mark(it, { x: M + 34 + 24, y: y + (h - 132) / 2 + 24, size: 84 }));
    const ty = y + (h - inner) / 2;
    parts.push(richText({ text: title, x: tx, y: ty, maxWidth: maxW, maxSize: t.size, minSize: t.size, maxLines: 2, color: BLACK, accent: { kind: 'underline', line: BLACK } }).svg);
    if (s) parts.push(richText({ text: rest, x: tx, y: ty + t.height + 8, maxWidth: maxW, maxSize: s.size, minSize: s.size, weight: 600, lh: 1.25, maxLines: 2, color: '#3D3D3D', accent: { kind: 'underline', line: BLACK } }).svg);
    if (t.overflow || s?.overflow || inner + 60 > room) overflow.push('card');
    y += h + gap;
  }
  return { svg: parts.join(''), bottom: y - gap, overflow };
}

function bigCard(slide, ctx) {
  const heading = slide.type === 'stat' ? slide.value : slide.heading;
  const body = slide.type === 'stat' ? slide.label : slide.body;
  const h1 = richText({ text: heading, x: M + 44, y: 250, maxWidth: CW - 100, maxSize: slide.type === 'stat' ? 170 : 72, minSize: 44, lsEm: -0.03, lh: 1.04, maxLines: 2, color: BLACK, accent: { kind: 'underline', line: BLACK } });
  const b = richText({ text: body, x: M + 44, y: 250 + h1.height + 36, maxWidth: CW - 100, maxSize: 52, minSize: 32, weight: 600, lh: 1.3, maxLines: 8, color: '#262626', accent: { kind: 'underline', line: BLACK } });
  const h = h1.height + 36 + b.height + 120;
  return { svg: neo(M, 190, CW - 12, h) + h1.svg + b.svg, bottom: 190 + h + 12, overflow: [h1.overflow && 'heading', b.overflow && 'text'].filter(Boolean) };
}

function shot(slide, ctx) {
  const img = ctx.shots?.[slide.assetId];
  if (!img) return { svg: '', bottom: 170, overflow: ['screenshot missing'] };
  const head = slide.heading ? richText({ text: slide.heading, x: M, y: 170, maxWidth: CW, maxSize: 64, minSize: 42, lh: 1.05, maxLines: 2, color: BLACK }) : { svg: '', height: 0 };
  const top = 170 + (head.height ? head.height + 36 : 0);
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 48, minSize: 32, weight: 700, lh: 1.2, maxLines: 3, color: BLACK }) : null;
  const h = Math.max(320, Math.min(780, ctx.floor - top - (cap ? cap.height + 46 : 0)));
  const parts = [head.svg, neo(M, top, CW - 12, h), photoPanel(img, { x: M + 6, y: top + 6, w: CW - 24, h: h - 12, rx: 26, credit: slide.credit, id: 'slidePhoto', shadow: false, fit: img.photo ? 'slice' : 'meet' })];
  let bottom = top + h;
  const overflow = [];
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 46, maxWidth: CW, maxSize: cap.size, minSize: cap.size, weight: 700, lh: 1.2, maxLines: 3, color: BLACK }).svg);
    bottom += 46 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

/** The dark ending: "Aapne sahi guess kiya?", the letters to comment, follow, the sources. */
function ctaSlide(slide, ctx) {
  const { post, settings } = ctx;
  const n = Math.max(2, post.slides[0]?.options?.length ?? 2);
  const letters = LETTERS.slice(0, n);
  const ask = `${letters.slice(0, -1).join(', ')} ya ${letters.at(-1)}`;
  const head = richText({ text: slide.headline, x: M, y: 240, maxWidth: CW, maxSize: 110, minSize: 64, lsEm: -0.027, lh: 1.02, maxLines: 3, color: '#FFFFFF', accent: { kind: 'marker', bg: YELLOW, color: BLACK } });
  let y = 240 + head.height + 70;
  const boxH = 240;
  const text = richText({ text: `Comment mein likho: ${ask}`, x: 0, y: 0, maxWidth: CW - 96 - 140 - 34, maxSize: 66, minSize: 40, lh: 1.15, maxLines: 2, color: '#FFFFFF' });
  const words = `Comment mein likho: ${ask}`.split(' ').map((w) => ({ w, accent: letters.includes(w.replace(/[,]/g, '')) }));
  const box = `<rect x="${M}" y="${y}" width="${CW}" height="${boxH}" rx="40" fill="#1C1C1C"/>` +
    iconSvg('message-circle', { x: M + 48, y: y + (boxH - 140) / 2, size: 140, color: YELLOW, stroke: 2 }) +
    richText({ tokens: words, x: M + 48 + 140 + 34, y: y + (boxH - text.height) / 2, maxWidth: CW - 96 - 140 - 34, maxSize: text.size, minSize: text.size, lh: 1.15, maxLines: 2, color: '#FFFFFF', accent: { kind: 'color', color: YELLOW } }).svg;
  y += boxH + 60;
  // "Follow @aipop_up: roz 1 AI update" in one pill when the sub line is a short follow reason, else the sub below it
  const reason = String(slide.sub ?? '').replace(/^\s*follow( karo| kijiye| karein)?\s*[:,-]?\s*/i, '').trim();
  const inPill = reason && textWidth(`Follow ${handleOf(settings)}: ${reason}`, 40, 800) + 140 <= CW;
  const follow = pill(inPill ? `Follow ${handleOf(settings)}: ${reason}` : `Follow ${handleOf(settings)}`, { x: M, y, size: 40, bg: '#FFFFFF', fg: BLACK, icon: 'user-plus', padX: 38, height: 92 });
  y += 92;
  const parts = [head.svg, box, follow.svg];
  if (slide.sub && !inPill) {
    parts.push(plainText({ text: slide.sub, x: M, y: y + 30, maxWidth: CW, maxSize: 36, minSize: 28, weight: 600, maxLines: 2, color: '#A3A3A3' }).svg);
    y += 30 + 44;
  }
  const src = footNote(post, settings);
  if (src) parts.push(fitLine(src, { x: M, y: FOOT - 30, maxWidth: CW, maxSize: 25, minSize: 18, color: '#A3A3A3' }).svg);
  return { svg: parts.join(''), bottom: y, overflow: [head.overflow && 'headline', text.overflow && 'comment ask'].filter(Boolean) };
}

export const draw = { cover, answer, list, point: bigCard, stat: bigCard, shot };
export { ctaSlide };
