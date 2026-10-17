// Galti vs Sahi: an email (or chat) app. The cover shows the tricky message the reader got; then the wrong reply with
// its mistakes underlined in red and numbered (1, 2, 3), each explained below; then the right reply with its good
// parts tinted green and ticked; then the prompt, with a dark call-to-action bar.
import { accentWords } from '../spec.js';
import {
  W, H, M, CW, FOOT, MARKER, iconSvg, label, richText, plainText, pill, cutout, promptWindow, tipLine, ctaBar, photoPanel, footNote, aiPhotoTag, fitLine,
} from './frame.js';

const INK = '#101828';
const MUTED = '#667085';
const RED = '#D92D20';
const RED_LINE = '#E5484D';
const GREEN = '#079455';
const GREEN_LINE = '#12B76A';
const PURPLE = '#5B3FE0';
const MARK = { kind: 'marker', bg: MARKER, color: INK };

export const theme = () => ({
  ink: INK, muted: MUTED, ring: INK, pillBg: INK, pillInk: '#FFFFFF', teaser: PURPLE, chipInk: INK, chipBorder: MUTED,
  defs: '', background: `<rect width="${W}" height="${H}" fill="#EEF1F5"/>`,
});

const initials = (name) => String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/** The message the reader got: an email card (sender, role · time, a red label, subject, text) or a chat bubble card. */
function messageCard(c, { y }) {
  const pad = 44;
  const parts = [];
  const overflow = [];
  let cy = y + 40;
  parts.push(`<circle cx="${M + pad + 44}" cy="${cy + 44}" r="44" fill="#2563EB"/>`, label(initials(c.from), { x: M + pad + 44, y: cy + 56, size: 34, color: '#FFFFFF', anchor: 'middle' }));
  parts.push(label(c.from, { x: M + pad + 110, y: cy + 38, size: 38, color: INK }));
  parts.push(label(`${c.role ? `${c.role} · ` : ''}${c.type === 'chat' ? '9:41 PM' : '10:12 AM'}`, { x: M + pad + 110, y: cy + 78, size: 27, weight: 600, color: MUTED }));
  if (c.label) parts.push(pill(c.label.toUpperCase(), { x: W - M - pad, y: cy + 20, size: 26, bg: '#FEE4E2', fg: RED, ls: 2, padX: 22, height: 50, anchor: 'end' }).svg);
  cy += 88 + 26;
  if (c.subject) {
    const s = plainText({ text: c.subject, x: M + pad, y: cy, maxWidth: CW - 2 * pad, maxSize: 46, minSize: 34, maxLines: 1, color: INK });
    parts.push(s.svg);
    if (s.overflow) overflow.push('subject');
    cy += s.height + 10;
  }
  const t = plainText({ text: c.text, x: M + pad, y: cy, maxWidth: CW - 2 * pad, maxSize: 38, minSize: 30, weight: 400, lh: 1.42, maxLines: 4, color: '#344054' });
  parts.push(t.svg);
  if (t.overflow) overflow.push('message');
  cy += t.height + 40;
  return { svg: `<rect x="${M}" y="${y}" width="${CW}" height="${cy - y}" rx="32" fill="#FFFFFF" filter="url(#tplShadow)"/>` + parts.join(''), bottom: cy, overflow };
}

function cover(slide, ctx) {
  const { creator, total } = ctx;
  const parts = [];
  const overflow = [];
  let y = 160;
  if (slide.context) {
    const card = messageCard(slide.context, { y });
    parts.push(card.svg);
    overflow.push(...card.overflow);
    y = card.bottom;
  }
  const hookY = Math.max(y + 50, 640);
  const hook = richText({ text: slide.hook, x: M, y: hookY, maxWidth: 620, maxSize: 92, minSize: 56, lsEm: -0.033, lh: 1.04, maxLines: 4, color: INK, accent: MARK });
  parts.push(hook.svg);
  if (hook.overflow) overflow.push('hook');
  let bottom = hookY + hook.height;
  if (slide.sub) {
    const chip = pill(`${slide.sub} · ${total} slide`, { x: M, y: bottom + 40, size: 32, bg: '#FEE4E2', fg: RED, padX: 26, height: 64 });
    if (chip.width > 640) overflow.push('subtitle');
    parts.push(chip.svg);
    bottom += 40 + 64;
  }
  if (creator?.onCover) parts.unshift(cutout(creator, { cx: 855, cy: Math.max(1075, y + 330), fh: 265, id: 'coverCut' }).svg, aiPhotoTag(creator, ctx.settings, { right: W - M, bottom: FOOT - 6 }));
  if (bottom > FOOT - 30) overflow.push('cover text runs off the slide');
  return { svg: parts.join(''), overflow, footer: false };
}

/** The bad reply (mistakes underlined in red and numbered) or the good reply (good parts tinted green and ticked). */
function example(slide, ctx) {
  const bad = slide.tone === 'bad';
  const color = bad ? RED : GREEN;
  const line = bad ? RED_LINE : GREEN_LINE;
  const head = iconSvg(bad ? 'circle-x' : 'circle-check', { x: M, y: 166, size: 48, color, stroke: 2.4 }) +
    label(slide.label.toUpperCase(), { x: M + 64, y: 205, size: 36, color, ls: 3 });
  // a number badge after each marked run of words (bad replies)
  const words = accentWords(slide.text);
  const tokens = [];
  let n = 0;
  words.forEach((w, i) => {
    tokens.push(w);
    if (bad && w.accent && !words[i + 1]?.accent) tokens.push({ badge: ++n, color: RED_LINE });
  });
  const pad = 44;
  const textX = M + 14 + pad;
  const accent = bad ? { kind: 'wavy', line: RED_LINE } : { kind: 'tint', bg: '#D1FADF' };
  const t = richText({ tokens, x: textX, y: 250 + pad, maxWidth: CW - 14 - 2 * pad, maxSize: 52, minSize: 34, weight: 600, lh: 1.5, maxLines: 6, color: INK, accent });
  const cardH = t.height + 2 * pad + 10;
  const card = `<clipPath id="exCard"><rect x="${M}" y="250" width="${CW}" height="${cardH}" rx="30"/></clipPath>` +
    `<rect x="${M}" y="250" width="${CW}" height="${cardH}" rx="30" fill="#FFFFFF" filter="url(#tplShadow)"/>` +
    `<rect x="${M}" y="250" width="14" height="${cardH}" fill="${line}" clip-path="url(#exCard)"/>`;
  let y = 250 + cardH + 60;
  const rows = [];
  const overflow = t.overflow ? ['reply'] : [];
  slide.points.forEach((p, i) => {
    const tx = M + 80;
    const r = richText({ text: p, x: tx, y, maxWidth: CW - 80, maxSize: 44, minSize: 30, weight: 700, lh: 1.2, maxLines: 2, color: INK, accent: MARK });
    rows.push(bad
      ? `<circle cx="${M + 28}" cy="${y + 24}" r="28" fill="${RED_LINE}"/>` + label(String(i + 1), { x: M + 28, y: y + 35, size: 30, color: '#FFFFFF', anchor: 'middle' })
      : iconSvg('circle-check', { x: M, y: y - 4, size: 56, color: GREEN, stroke: 2.4 }), r.svg);
    if (r.overflow) overflow.push('point');
    y += Math.max(56, r.height) + 30;
  });
  return { svg: head + card + t.svg + rows.join(''), bottom: y - 30, overflow };
}

function prompt(slide, ctx) {
  const head = iconSvg('copy', { x: M, y: 168, size: 46, color: PURPLE, stroke: 2.4 }) +
    label(String(slide.label).toUpperCase(), { x: M + 62, y: 205, size: 36, color: PURPLE, ls: 3 });
  const win = promptWindow(slide.prompt, { y: 250, maxBottom: ctx.floor - (slide.note ? 140 : 0) });
  let bottom = 250 + win.height;
  let tip = '';
  const overflow = win.overflow ? ['prompt'] : [];
  if (slide.note) {
    const t = tipLine(slide.note, { y: bottom + 50, color: '#475467', maxBottom: ctx.floor });
    tip = t.svg;
    bottom += 50 + t.height;
    if (t.overflow) overflow.push('note');
  }
  return { svg: head + win.svg + tip, bottom, overflow };
}

/** Steps or a list as a white card with green ticks (or numbers). */
function card(slide, ctx) {
  const items = slide.type === 'steps' ? slide.steps : slide.items;
  const head = richText({ text: slide.heading, x: M + 44, y: 214, maxWidth: CW - 88, maxSize: 60, minSize: 40, lh: 1.12, maxLines: 2, color: INK, accent: MARK });
  const parts = [];
  const overflow = head.overflow ? ['heading'] : [];
  let y = 214 + head.height + 40;
  items.forEach((it, i) => {
    const t = richText({ text: it, x: M + 44 + 80, y, maxWidth: CW - 88 - 80, maxSize: 46, minSize: 30, weight: 700, lh: 1.25, maxLines: 3, color: INK, accent: MARK });
    parts.push(slide.type === 'steps'
      ? `<circle cx="${M + 44 + 28}" cy="${y + 28}" r="28" fill="${PURPLE}"/>` + label(String(i + 1), { x: M + 44 + 28, y: y + 39, size: 30, color: '#FFFFFF', anchor: 'middle' })
      : iconSvg('circle-check', { x: M + 44, y: y - 2, size: 56, color: GREEN, stroke: 2.4 }), t.svg);
    if (t.overflow) overflow.push('item');
    y += Math.max(58, t.height) + 32;
  });
  y -= 32;
  return { svg: `<rect x="${M}" y="170" width="${CW}" height="${y - 170 + 50}" rx="32" fill="#FFFFFF" filter="url(#tplShadow)"/>` + head.svg + parts.join(''), bottom: y + 50, overflow };
}

function shot(slide, ctx) {
  const img = ctx.shots?.[slide.assetId];
  if (!img) return { svg: '', bottom: 170, overflow: ['screenshot missing'] };
  const head = slide.heading ? label(slide.heading.replace(/\*/g, ''), { x: M, y: 205, size: 40, color: INK }) : '';
  const top = slide.heading ? 250 : 180;
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 48, minSize: 32, weight: 700, lh: 1.2, maxLines: 3, color: INK, accent: MARK }) : null;
  const h = Math.max(320, Math.min(780, ctx.floor - top - (cap ? cap.height + 46 : 0)));
  const parts = [head, photoPanel(img, { x: M, y: top, w: CW, h, credit: slide.credit, id: 'slidePhoto', fit: img.photo ? 'slice' : 'meet' })];
  let bottom = top + h;
  const overflow = [];
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 46, maxWidth: CW, maxSize: cap.size, minSize: cap.size, weight: 700, lh: 1.2, maxLines: 3, color: INK, accent: MARK }).svg);
    bottom += 46 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

export const draw = { cover, example, prompt, steps: card, list: card, shot };

/** The teaser of a slide points at what comes next: green before the good reply, purple before the prompt. */
export const teaserColor = (slide) => (slide.type === 'example' && slide.tone === 'bad' ? GREEN : PURPLE);

export function cta(slide, ctx) {
  const bar = ctaBar(slide, { bg: INK });
  const note = footNote(ctx.post, ctx.settings);
  const line = note ? fitLine(note, { x: M, y: bar.top - 58, maxWidth: CW, maxSize: 25, minSize: 18, color: MUTED }) : null;
  return { svg: (line?.svg ?? '') + bar.svg, top: line ? bar.top - 58 : bar.top, overflow: [bar.overflow && 'call to action', line?.overflow && 'note'].filter(Boolean) };
}
