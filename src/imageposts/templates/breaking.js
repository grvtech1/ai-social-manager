// Breaking News: a newspaper page. Paper with a fine dot texture, a red BREAKING band, a black headline with one
// highlighted word; then KYA HUA (what was said, and the truth), KAISE HUA (a timeline), AAPKE LIYE SABAK (the lesson)
// and a black call-to-action bar. Real photos sit in rounded frames with their credit.
import { shortDate } from '../visuals.js';
import {
  W, H, M, CW, FOOT, MARKER, iconSvg, label, richText, plainText, pill, photoPanel, creditChip, cutout, ctaBar, footNote, aiPhotoTag, fitLine,
} from './frame.js';

const RED = '#D62839';
const INK = '#111111';
const SOFT = '#2E2B25';
const MUTED = '#6B665C';
const PAPER = '#F2EEE4';
const CARD = '#FBF9F3';
const MARK = { kind: 'marker', bg: MARKER, color: INK };

export const theme = () => ({
  ink: INK, muted: MUTED, ring: INK, pillBg: INK, pillInk: PAPER, teaser: RED, chipInk: '#3A362E', chipBorder: '#3A362E',
  defs: '<pattern id="paperDots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1.2" fill="#000000" fill-opacity="0.05"/></pattern>',
  background: `<rect width="${W}" height="${H}" fill="${PAPER}"/><rect width="${W}" height="${H}" fill="url(#paperDots)"/>`,
});

/** KYA HUA: a red bar, the label in red capitals, an optional grey note at the right. Returns its bottom. */
function kicker(text, sub, y = 170) {
  const t = label(String(text).replace(/\*/g, '').toUpperCase(), { x: M + 30, y: y + 37, size: 36, color: RED, ls: 5 });
  const right = sub ? label(sub, { x: W - M, y: y + 33, size: 28, weight: 600, color: MUTED, anchor: 'end' }) : '';
  return { svg: `<rect x="${M}" y="${y}" width="12" height="46" fill="${RED}"/>${t}${right}`, bottom: y + 46 };
}

function cover(slide, ctx) {
  const { post, creator, shots } = ctx;
  const date = post.sources?.[0]?.publishedAt ? shortDate(post.sources[0].publishedAt).toUpperCase() : null;
  const right = [String(slide.badge).toUpperCase(), date].filter(Boolean).join(' · ');
  const band = `<rect x="0" y="150" width="${W}" height="88" fill="${RED}"/>` +
    `<circle cx="${M + 14}" cy="194" r="13" fill="#FFFFFF"/>` + label('BREAKING', { x: M + 42, y: 209, size: 42, color: '#FFFFFF', ls: 6 }) +
    label(right, { x: W - M, y: 204, size: 28, weight: 700, color: '#FFFFFF', ls: 3, anchor: 'end' });
  const photo = slide.photo ? shots?.[slide.photo.assetId] : null;
  const person = slide.person ? shots?.[slide.person.assetId] : null;
  const parts = [band];
  const overflow = [];
  const cue = pill(`Poori kahani · ${ctx.total} slide →`, { x: M, y: FOOT - 70, size: 33, bg: INK, fg: '#FFFFFF', padX: 30, height: 70 });
  let textBottom;
  if (photo) {
    // the headline and sub sit right above the swipe cue; the photo takes the room left above them (260-470 px)
    const hookOpts = { text: slide.hook, x: M, maxWidth: 720, maxSize: 108, minSize: 64, lsEm: -0.037, lh: 1.0, maxLines: 3, color: INK, accent: MARK };
    const subOpts = slide.sub ? { text: slide.sub, x: M, maxWidth: 560, maxSize: 40, minSize: 30, weight: 600, lh: 1.28, maxLines: 3, color: SOFT, accent: MARK } : null;
    const hook0 = richText({ ...hookOpts, y: 0 });
    const sub0 = subOpts ? richText({ ...subOpts, y: 0 }) : null;
    const textH = hook0.height + (sub0 ? 26 + sub0.height : 0);
    const textTop = Math.max(270 + 260 + 30, Math.min(770, FOOT - 70 - 30 - textH));
    parts.push(photoPanel(photo, { x: M, y: 270, w: CW, h: textTop - 30 - 270, credit: slide.photo.credit, id: 'coverPhoto' }));
    parts.push(richText({ ...hookOpts, y: textTop }).svg);
    textBottom = textTop + hook0.height;
    if (hook0.overflow) overflow.push('hook');
    if (subOpts) {
      parts.push(richText({ ...subOpts, y: textBottom + 26 }).svg);
      textBottom += 26 + sub0.height;
      if (sub0.overflow) overflow.push('subtitle');
    }
  } else {
    parts.push(`<rect x="${M}" y="252" width="${CW}" height="5" fill="${INK}"/><rect x="${M}" y="269" width="${CW}" height="2" fill="${INK}"/>`);
    const hook = richText({ text: slide.hook, x: M, y: 300, maxWidth: CW, maxSize: 118, minSize: 70, lsEm: -0.034, lh: 1.0, maxLines: 4, color: INK, accent: MARK });
    parts.push(hook.svg);
    textBottom = 300 + hook.height;
    if (hook.overflow) overflow.push('hook');
    if (slide.sub) {
      const sub = richText({ text: slide.sub, x: M, y: textBottom + 50, maxWidth: 540, maxSize: 44, minSize: 32, weight: 600, lh: 1.3, maxLines: 3, color: SOFT, accent: MARK });
      parts.push(sub.svg);
      textBottom += 50 + sub.height;
      if (sub.overflow) overflow.push('subtitle');
    }
    const src = post.sources?.[0]?.publisher;
    if (src) {
      parts.push(label(`Source: ${src}`, { x: M, y: textBottom + 52, size: 26, weight: 600, color: MUTED }));
      textBottom += 62;
    }
  }
  // the person: the news person's cut-out (with credit) when the post has one, else his own photo
  const who = person?.face ? person : creator?.onCover ? creator : null;
  if (who) {
    const fh = photo ? 205 : 290;
    const cx = photo ? 905 : 845;
    const cy = photo ? 1075 : 1045;
    parts.push(cutout(who, { cx, cy, fh, id: 'coverCut' }).svg);
    if (who === person) parts.push(creditChip(slide.person.credit, { right: W - 20, bottom: H - 24 }));
    parts.push(aiPhotoTag(who, ctx.settings, { right: W - M, bottom: who === person ? H - 72 : FOOT - 6 }));
  }
  parts.push(cue.svg);
  if (textBottom > FOOT - 70 - 24) overflow.push('cover text runs into the swipe cue');
  return { svg: parts.join(''), overflow, footer: false };
}

function quote(slide, ctx) {
  const k = kicker(slide.heading, slide.context);
  const parts = [k.svg, label('“', { x: M - 10, y: k.bottom + 276, size: 300, color: RED })];
  let y = k.bottom + 242;
  // typographic quotes, as a newspaper prints them
  const said = slide.quote.replace(/"([^"]+)"/g, '“$1”').replace(/'([^']+)'/g, '‘$1’');
  const q = richText({ text: said, x: M, y, maxWidth: CW, maxSize: 66, minSize: 40, weight: 700, lh: 1.16, maxLines: 4, lsEm: -0.015, color: INK, accent: MARK });
  parts.push(q.svg);
  y += q.height + 40;
  parts.push(`<rect x="${M}" y="${y}" width="${CW}" height="3" fill="${INK}"/>`);
  y += 3 + 36;
  parts.push(label(String(slide.truthLabel || 'SACH').toUpperCase(), { x: M, y: y + 28, size: 34, color: RED, ls: 5 }));
  y += 34 + 24;
  const t = richText({ text: slide.truth, x: M, y, maxWidth: CW, maxSize: 70, minSize: 42, lh: 1.1, maxLines: 4, lsEm: -0.014, color: INK, accent: MARK });
  parts.push(t.svg);
  y += t.height;
  return { svg: parts.join(''), bottom: y, overflow: [q.overflow && 'quote', t.overflow && 'truth'].filter(Boolean) };
}

function timeline(slide, ctx) {
  const k = kicker(slide.heading, null);
  const n = slide.events.length;
  const gap = n === 3 ? 250 : 205;
  const top = 300;
  const parts = [k.svg, `<rect x="118" y="${top}" width="6" height="${(n - 1) * gap + 60}" fill="${INK}"/>`];
  const overflow = [];
  let bottom = top;
  slide.events.forEach((e, i) => {
    const y = top + i * gap;
    const d = e.key ? 74 : 54;
    parts.push(`<circle cx="121" cy="${y + d / 2}" r="${d / 2 - 3}" fill="${e.key ? RED : PAPER}" stroke="${e.key ? RED : INK}" stroke-width="6"/>`);
    parts.push(label(String(e.when).toUpperCase(), { x: 200, y: y + 24, size: 30, color: e.key ? RED : MUTED, ls: 4 }));
    const t = richText({ text: e.text, x: 200, y: y + 42, maxWidth: W - M - 200, maxSize: 50, minSize: 34, weight: e.key ? 800 : 700, lh: 1.15, maxLines: 2, color: INK, accent: MARK });
    parts.push(t.svg);
    if (t.overflow) overflow.push('event');
    bottom = Math.max(bottom, y + 42 + t.height);
  });
  return { svg: parts.join(''), bottom, overflow };
}

/** Bordered rows (lesson items, list items): "Title: more" draws the title bold and the rest softer. */
function rows(items, { y, iconFor, gap = 28, floor }) {
  const parts = [];
  const overflow = [];
  const each = items.length;
  const room = floor - y - gap * (each - 1);
  const rowMax = Math.floor(room / each);
  for (const item of items) {
    const [title, rest] = /:\s/.test(item) && !item.startsWith('http') ? [item.slice(0, item.indexOf(':')), item.slice(item.indexOf(':') + 1).trim()] : [item, null];
    const icon = iconFor?.(item);
    const tx = M + 30 + (icon ? 82 : 0);
    const maxW = W - M - 30 - tx;
    const head = richText({ text: title, x: tx, y: 0, maxWidth: maxW, maxSize: rest ? 44 : 46, minSize: 30, weight: rest ? 800 : 700, maxLines: 2, color: INK, accent: MARK });
    const sub = rest ? plainText({ text: rest, x: tx, y: 0, maxWidth: maxW, maxSize: 32, minSize: 26, weight: 600, color: '#4A453B', lh: 1.25, maxLines: 2 }) : null;
    const innerH = head.height + (sub ? 8 + sub.height : 0);
    const h = Math.min(rowMax, Math.max(icon ? 58 : 0, innerH) + 52);
    const ty = y + Math.round((h - innerH) / 2);
    parts.push(`<rect x="${M}" y="${y}" width="${CW}" height="${h}" rx="22" fill="${CARD}" stroke="${INK}" stroke-width="4"/>`);
    if (icon) parts.push(iconSvg(icon.name, { x: M + 30, y: y + Math.round((h - 58) / 2), size: 58, color: icon.color, stroke: 2.4 }));
    parts.push(richText({ text: title, x: tx, y: ty, maxWidth: maxW, maxSize: head.size, minSize: head.size, weight: rest ? 800 : 700, maxLines: 2, color: INK, accent: MARK }).svg);
    if (sub) parts.push(plainText({ text: rest, x: tx, y: ty + head.height + 8, maxWidth: maxW, maxSize: sub.size, minSize: sub.size, weight: 600, color: '#4A453B', lh: 1.25, maxLines: 2 }).svg);
    if (head.overflow || sub?.overflow || innerH + 52 > rowMax) overflow.push('item');
    y += h + gap;
  }
  return { svg: parts.join(''), bottom: y - gap, overflow };
}

const TONE_ICON = { dont: { name: 'circle-x', color: RED }, do: { name: 'circle-check', color: '#079455' }, info: { name: 'badge-check', color: INK } };

function lesson(slide, ctx) {
  const k = kicker(slide.heading, null);
  const st = richText({ text: slide.statement, x: M, y: k.bottom + 34, maxWidth: CW, maxSize: 86, minSize: 52, lsEm: -0.023, lh: 1.04, maxLines: 3, color: INK, accent: MARK });
  const r = rows(slide.items, { y: k.bottom + 34 + st.height + 40, iconFor: () => TONE_ICON[slide.tone ?? 'dont'], floor: ctx.floor });
  return { svg: k.svg + st.svg + r.svg, bottom: r.bottom, overflow: [st.overflow && 'statement', ...r.overflow].filter(Boolean) };
}

function list(slide, ctx) {
  const k = kicker(slide.heading, null);
  const r = rows(slide.items, { y: k.bottom + 40, floor: ctx.floor });
  return { svg: k.svg + r.svg, bottom: r.bottom, overflow: r.overflow };
}

function point(slide, ctx) {
  const k = kicker(slide.heading, null);
  const b = richText({ text: slide.body, x: M, y: k.bottom + 50, maxWidth: CW, maxSize: 64, minSize: 38, weight: 700, lh: 1.2, maxLines: 9, color: INK, accent: MARK });
  return { svg: k.svg + b.svg, bottom: k.bottom + 50 + b.height, overflow: b.overflow ? ['text'] : [] };
}

function stat(slide, ctx) {
  const v = plainText({ text: slide.value, x: M, y: 300, maxWidth: CW, maxSize: 230, minSize: 110, lh: 1, maxLines: 1, color: RED, lsEm: -0.03 });
  const l = richText({ text: slide.label, x: M, y: 300 + v.height + 40, maxWidth: CW, maxSize: 58, minSize: 36, weight: 700, lh: 1.18, maxLines: 5, color: INK, accent: MARK });
  return { svg: `<rect x="${M}" y="252" width="${CW}" height="5" fill="${INK}"/>` + v.svg + l.svg, bottom: 300 + v.height + 40 + l.height, overflow: [v.overflow && 'number', l.overflow && 'label'].filter(Boolean) };
}

/** A real photo (or his screenshot) in a frame, the kicker above it and the text below it. */
function shot(slide, ctx) {
  const img = ctx.shots?.[slide.assetId];
  const k = slide.heading ? kicker(slide.heading, null) : { svg: '', bottom: 170 };
  const overflow = [];
  if (!img) return { svg: k.svg, bottom: k.bottom, overflow: ['screenshot missing'] };
  const cap = slide.caption ? richText({ text: slide.caption, x: M, y: 0, maxWidth: CW, maxSize: 58, minSize: 38, lh: 1.14, maxLines: 4, color: INK, accent: MARK }) : null;
  const top = k.bottom + 44;
  const h = Math.max(320, Math.min(img.photo ? 520 : 760, ctx.floor - top - (cap ? cap.height + 50 : 0)));
  const fitted = photoPanel(img, { x: M, y: top, w: CW, h, credit: slide.credit, id: 'slidePhoto', fit: img.photo ? 'slice' : 'meet' });
  let bottom = top + h;
  const parts = [k.svg, fitted];
  if (cap) {
    parts.push(richText({ text: slide.caption, x: M, y: bottom + 50, maxWidth: CW, maxSize: cap.size, minSize: cap.size, lh: 1.14, maxLines: 4, color: INK, accent: MARK }).svg);
    bottom += 50 + cap.height;
    if (cap.overflow) overflow.push('caption');
  }
  if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
  if (img.photo && !slide.credit) overflow.push('photo has no credit line');
  return { svg: parts.join(''), bottom, overflow };
}

export const draw = { cover, quote, timeline, lesson, list, point, stat, shot };

/** The call to action on the last slide: the sources line, then the black bar. */
export function cta(slide, ctx) {
  const bar = ctaBar(slide, { bg: INK, endIcon: 'send' });
  const src = footNote(ctx.post, ctx.settings);
  const line = src ? fitLine(src, { x: M, y: bar.top - 58, maxWidth: CW, maxSize: 25, minSize: 18, color: MUTED }) : null;
  return { svg: (line?.svg ?? '') + bar.svg, top: line ? bar.top - 58 : bar.top, overflow: [bar.overflow && 'call to action', line?.overflow && 'sources line'].filter(Boolean) };
}

