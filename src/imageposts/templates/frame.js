// Shared pieces of the post templates (breaking, chat, quiz, mistake, top3), drawn as in the 17 Oct preview he
// approved: the header every template slide carries (his round photo, AI PopUp @aipop_up, n/total), text that wraps
// and shrinks with letter-spacing and marks its *starred* words four ways (highlighter, thick underline, red wavy
// line, soft tint), real photos with their credit, his cut-out, the prompt window, the footer row (source chip +
// teaser) and the call-to-action bar. Every helper returns SVG plus the size it used.
import { measure } from '../../media/fonts.js';
import { accentWords } from '../spec.js';
import { W, H, FAMILY, esc, iconSvg, handleOf, shortDate } from '../visuals.js';
import { dataUri } from '../media.js';

export { W, H, FAMILY, esc, iconSvg };
export const M = 60;                       // side margin of every template slide
export const CW = W - 2 * M;               // content width
export const TOP = 150;                    // below the header
export const FOOT = H - 52;                // bottom edge of the footer row
export const FOOT_ROOM = 120;              // the footer row and the gap above it
export const MARKER = '#FDE047';

const count = (s) => [...String(s)].length;

/** Width of a line at a size and weight, with letter-spacing (px between characters). */
export function textWidth(text, size, weight, ls = 0) {
  return measure(text, size, weight) + ls * Math.max(0, count(text) - 1);
}

/** One line of text (never wrapped): x, baseline y, optional letter-spacing and anchor. */
export function label(text, { x, y, size, weight = 800, color, ls = 0, anchor = 'start', opacity = 1 }) {
  const spacing = ls ? ` letter-spacing="${ls}"` : '';
  const op = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
  return `<text font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" fill="${color}"${op}${spacing} x="${Math.round(x)}" y="${Math.round(y)}" text-anchor="${anchor}">${esc(text)}</text>`;
}

/** One line that shrinks (down to minSize) to fit maxWidth, drawn as a single text; overflow when it still does not fit. */
export function fitLine(text, { x, y, maxWidth, maxSize, minSize, weight = 600, color, anchor = 'start' }) {
  let size = maxSize;
  while (size > minSize && textWidth(text, size, weight) > maxWidth) size -= 1;
  return { svg: label(text, { x, y: y + size * 0.82, size, weight, color, anchor }), size, overflow: textWidth(text, size, weight) > maxWidth };
}

/** Tokens to lay out: words ({w, accent}) and number badges ({badge, color}) that stick to the word before them. */
function wrapTokens(tokens, size, weight, ls, maxWidth) {
  const space = textWidth(' ', size, weight) + ls;
  const widthOf = (t) => (t.badge ? Math.round(size * 1.1) + 12 : textWidth(t.w, size, weight, ls));
  const lines = [];
  let cur = [];
  let curW = 0;
  let tooWide = false;
  for (const t of tokens) {
    const tw = widthOf(t);
    if (tw > maxWidth) tooWide = true;
    const gap = cur.length ? (t.badge ? 4 : space) : 0;
    if (cur.length && curW + gap + tw > maxWidth) {
      if (t.badge && cur.length > 1) {                   // a badge takes its word along to the next line
        const word = cur.pop();
        lines.push(cur);
        cur = [word, t];
        curW = widthOf(word) + 4 + tw;
      } else {
        lines.push(cur);
        cur = [t];
        curW = tw;
      }
    } else {
      cur.push(t);
      curW += gap + tw;
    }
  }
  if (cur.length) lines.push(cur);
  return { lines, tooWide, space, widthOf };
}

function wavy(x, y, w, color) {
  const step = 8;
  let d = `M${Math.round(x)} ${Math.round(y)}`;
  for (let i = 0, up = true; i * step < w; i += 1, up = !up) d += ` q${step / 2} ${up ? -5 : 5} ${step} 0`;
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/>`;
}

/**
 * Text that wraps and shrinks to fit, its *starred* words marked. accent:
 *  { kind: 'marker', bg, color } highlighter behind the words · { kind: 'underline', color } thick bar under them ·
 *  { kind: 'wavy', color } red wavy line (mistakes) · { kind: 'tint', bg } soft rounded colour · { kind: 'color', color }.
 * lsEm: letter-spacing as a share of the size (big headlines are set tight). y = top edge.
 * Returns { svg, height, size, lines, overflow }.
 */
export function richText({ text = '', tokens = null, x, y, maxWidth, maxSize, minSize, weight = 800, color, lh = 1.12, maxLines = 6, anchor = 'start', lsEm = 0, accent = null, step = 2, opacity = 1 }) {
  const toks = tokens ?? accentWords(text);
  let fit = null;
  for (let size = maxSize; size >= minSize; size -= step) {
    const r = wrapTokens(toks, size, weight, lsEm * size, maxWidth);
    if (!r.tooWide && r.lines.length <= maxLines) {
      fit = { size, ...r, overflow: false };
      break;
    }
  }
  if (!fit) {
    const r = wrapTokens(toks, minSize, weight, lsEm * minSize, maxWidth);
    fit = { size: minSize, ...r, lines: r.lines.slice(0, maxLines), overflow: true };
  }
  const { size, space, widthOf } = fit;
  const ls = lsEm * size;
  const spacing = ls ? ` letter-spacing="${ls.toFixed(1)}"` : '';
  const op = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
  const back = [];
  const front = [];
  fit.lines.forEach((line, i) => {
    const base = Math.round(y + size * 0.82 + i * size * lh);
    const widths = line.map(widthOf);
    const gaps = line.map((t, j) => (j === 0 ? 0 : t.badge ? 4 : space));
    const lineW = widths.reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + b, 0);
    let cx = anchor === 'middle' ? x - lineW / 2 : anchor === 'end' ? x - lineW : x;
    const runs = [];
    line.forEach((t, j) => {
      cx += gaps[j];
      if (t.badge) {
        const r = Math.round(size * 0.55);
        front.push(`<circle cx="${Math.round(cx + 6 + r)}" cy="${Math.round(base - size * 0.34)}" r="${r}" fill="${t.color}"/>` +
          label(String(t.badge), { x: cx + 6 + r, y: base - size * 0.34 + r * 0.38, size: Math.round(r * 1.05), color: '#FFFFFF', anchor: 'middle' }));
      } else {
        if (t.accent && accent) {
          const prev = runs.at(-1);
          if (prev && prev.end === j - 1) {
            prev.w = cx + widths[j] - prev.x;
            prev.end = j;
          } else runs.push({ x: cx, w: widths[j], end: j });
        }
        const fill = t.accent && accent?.color ? accent.color : color;
        front.push(`<text font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" fill="${fill}"${op}${spacing} x="${Math.round(cx)}" y="${base}">${esc(t.w)}</text>`);
      }
      cx += widths[j];
    });
    for (const r of runs) {
      if (accent.kind === 'marker' || accent.kind === 'tint') {
        const pad = accent.kind === 'tint' ? 6 : size * 0.1;
        back.push(`<rect x="${Math.round(r.x - pad)}" y="${Math.round(base - size * 0.8)}" width="${Math.round(r.w + 2 * pad)}" height="${Math.round(size * 1.04)}" rx="${accent.kind === 'tint' ? 10 : Math.round(size * 0.1)}" fill="${accent.bg}"/>`);
      } else if (accent.kind === 'underline') {
        const t = Math.max(6, Math.round(size * 0.1));
        back.push(`<rect x="${Math.round(r.x)}" y="${Math.round(base + size * 0.14)}" width="${Math.round(r.w)}" height="${t}" fill="${accent.line ?? color}"/>`);
      } else if (accent.kind === 'wavy') {
        back.push(wavy(r.x, base + size * 0.24, r.w, accent.line));
      }
    }
  });
  const n = Math.max(1, fit.lines.length);
  return { svg: back.join('') + front.join(''), height: Math.round(size * lh * (n - 1) + size * 1.05), size, lines: fit.lines.length, overflow: fit.overflow };
}

/** Plain text (no marks) that wraps and shrinks: richText without stars. */
export function plainText(opts) {
  return richText({ ...opts, tokens: String(opts.text ?? '').trim().split(/\s+/).filter(Boolean).map((w) => ({ w, accent: false })), accent: null });
}

/** A rounded pill with a label (and an optional icon in front); x is its left (or right with anchor end). */
export function pill(text, { x, y, size, bg, fg, border = null, icon = null, weight = 800, ls = 0, padX = Math.round(size * 0.85), height = Math.round(size * 2), anchor = 'start' }) {
  const iconSize = icon ? Math.round(size * 1.15) : 0;
  const gap = icon ? Math.round(size * 0.45) : 0;
  const width = Math.round(textWidth(text, size, weight, ls) + iconSize + gap + 2 * padX);
  const left = anchor === 'end' ? x - width : anchor === 'middle' ? Math.round(x - width / 2) : x;
  const stroke = border ? ` stroke="${border.color}" stroke-width="${border.width}"` : '';
  const ix = left + padX;
  return {
    svg: `<rect x="${left}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${bg}"${stroke}/>` +
      (icon ? iconSvg(icon, { x: ix, y: Math.round(y + (height - iconSize) / 2), size: iconSize, color: fg, stroke: 2.4 }) : '') +
      label(text, { x: ix + iconSize + gap, y: y + height / 2 + size * 0.36, size, weight, color: fg, ls }),
    width, height, left,
  };
}

/**
 * The top of every template slide, like a real post: his round photo with a ring, "AI PopUp" and the handle at the
 * left, "n/total" in a pill at the right. theme: { ink, muted, ring, pillBg, pillInk }.
 */
export function header({ settings, avatar, index, total, theme }) {
  const r = 40;
  const cx = M + r;
  const cy = 40 + r;
  const face = avatar
    ? `<clipPath id="hdrFace"><circle cx="${cx}" cy="${cy}" r="${r - 4}"/></clipPath><image href="${avatar}" x="${cx - r + 4}" y="${cy - r + 4}" width="${2 * r - 8}" height="${2 * r - 8}" clip-path="url(#hdrFace)"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r - 4}" fill="${theme.ring}"/>` + label('AI', { x: cx, y: cy + 10, size: 28, color: theme.pillInk ?? '#FFFFFF', anchor: 'middle' });
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r - 2}" fill="none" stroke="${theme.ring}" stroke-width="4"/>`;
  const name = label(settings.brand?.name || 'AI PopUp', { x: M + 2 * r + 20, y: 40 + 36, size: 32, color: theme.ink }) +
    label(handleOf(settings), { x: M + 2 * r + 20, y: 40 + 68, size: 24, weight: 600, color: theme.muted });
  const n = pill(`${index + 1}/${total}`, { x: W - M, y: 56, size: 28, bg: theme.pillBg, fg: theme.pillInk, padX: 22, height: 46, anchor: 'end' });
  return face + ring + name + n.svg;
}

/** "Anthropic, 9 Oct 2026" (one source) or "Anthropic, The Register": what a fact slide's source chip says. */
export function sourceLabel(slide, post) {
  const cited = (slide.sourceIds ?? []).map((id) => post.sources?.find((s) => s.id === id)).filter(Boolean);
  if (!cited.length) return null;
  const names = [...new Set(cited.map((s) => s.publisher))];
  const text = names.length === 1 && cited[0].publishedAt ? `${names[0]}, ${shortDate(cited[0].publishedAt)}` : names.join(', ');
  return text.length > 44 ? `${text.slice(0, 43)}…` : text;
}

/** Every source of the post in one line (the last slide shows it above the call-to-action bar). */
export function sourcesLine(post) {
  const names = [...new Set((post.sources ?? []).map((s) => s.publisher))];
  return names.length ? `Sources: ${names.join(' · ')}` : null;
}

/** The small line above the call to action: the sources, and "AI ki madad se banaya" unless he turned AI lines off. */
export function footNote(post, settings) {
  const ai = settings?.imagePosts?.aiNote === false ? null : 'AI ki madad se banaya'; // hinglish-ok: the on-slide disclosure text (post content)
  return [sourcesLine(post), ai].filter(Boolean).join(' · ') || null;
}

/** "AI photo" beside a cut-out made or edited by AI (as classic covers say it), unless he turned AI lines off. */
export function aiPhotoTag(person, settings, { right, bottom }) {
  if (!person?.aiMade || settings?.imagePosts?.aiNote === false) return '';
  return pill('AI photo', { x: right, y: bottom - 56, size: 27, bg: '#000000', fg: '#FFFFFF', border: { color: '#FFFFFF', width: 2.5 }, padX: 26, height: 56, anchor: 'end' })
    .svg.replace('fill="#000000"', 'fill="#000000" fill-opacity="0.72"');
}

/** The footer row of a body slide: the source chip at the left, the teaser ("Ye kaise? →") at the right. */
export function footerRow({ slide, post, theme }) {
  const parts = [];
  const src = sourceLabel(slide, post);
  const chipH = 54;
  const y = FOOT - chipH;
  if (src) {
    parts.push(pill(src, { x: M, y, size: 25, weight: 600, bg: 'none', fg: theme.chipInk ?? theme.ink, border: { color: theme.chipBorder ?? theme.ink, width: 2.5 }, icon: 'newspaper', padX: 22, height: chipH }).svg);
  }
  if (slide.teaser) {
    parts.push(label(`${slide.teaser} →`, { x: W - M, y: y + chipH / 2 + 13, size: 36, color: theme.teaser ?? theme.ink, anchor: 'end' }));
  }
  return parts.join('');
}

/**
 * A picture in a rounded frame, its credit on a dark chip at the bottom right. fit 'slice' fills the frame (a real
 * photo, cropped at the edges); 'meet' shows all of it on a white card (a screenshot must never lose its edges).
 */
export function photoPanel(img, { x, y, w, h, rx = 26, credit = null, id = 'ph', shadow = true, fit = 'slice', align = 'xMidYMid' }) {
  const uri = img.uri ?? dataUri(img.file, img.mime);
  const inset = fit === 'meet' ? 16 : 0;
  const frame = `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/></clipPath>` +
    (shadow ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="#FFFFFF" filter="url(#tplShadow)"/>` : '') +
    `<image href="${uri}" x="${x + inset}" y="${y + inset}" width="${w - 2 * inset}" height="${h - 2 * inset}" preserveAspectRatio="${align} ${fit}" clip-path="url(#${id})"/>`;
  return frame + (credit ? creditChip(credit, { right: x + w - 16, bottom: y + h - 14 }) : '');
}

/** The photo credit on the picture itself (the licence asks for it). */
export function creditChip(text, { right, bottom, size = 19 }) {
  const w = Math.round(textWidth(text, size, 600) + 20);
  const h = Math.round(size * 1.6);
  return `<rect x="${right - w}" y="${bottom - h}" width="${w}" height="${h}" rx="8" fill="#000000" fill-opacity="0.55"/>` +
    label(text, { x: right - w + 10, y: bottom - h / 2 + size * 0.36, size, weight: 600, color: '#FFFFFF' });
}

/**
 * A cut-out person (his photo, or the person a news post is about), placed so the face centre lands on (cx, cy) with
 * the face fh px tall, running off the bottom of the slide; a soft shadow lifts it off the background. A tight selfie
 * fades out at its left and bottom edges, so no cut line shows.
 */
export function cutout(person, { cx, cy, fh, id = 'cut' }) {
  const s = fh / person.face.h;
  const w = Math.round(person.width * s);
  const h = Math.round(person.height * s);
  const x = Math.round(cx - person.face.cx * s);
  const y = Math.round(cy - person.face.cy * s);
  const uri = person.uri ?? dataUri(person.file, person.mime);
  const fade = `<linearGradient id="${id}L" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000"/><stop offset="0.12" stop-color="#FFF"/></linearGradient>` +
    `<linearGradient id="${id}B" x1="0" y1="0" x2="0" y2="1"><stop offset="0.8" stop-color="#FFF"/><stop offset="1" stop-color="#000"/></linearGradient>` +
    `<mask id="${id}M" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id}L)"/></mask>` +
    `<mask id="${id}N" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id}B)"/></mask>`;
  return { svg: `<defs>${fade}</defs><g filter="url(#tplPerson)"><g mask="url(#${id}N)"><image href="${uri}" x="${x}" y="${y}" width="${w}" height="${h}" mask="url(#${id}M)"/></g></g>`, top: y, left: x, bottom: y + h };
}

/** A chat-app window holding a copy-ready prompt; [fill-in parts] are coloured. y = top; returns its height. */
export function promptWindow(text, { y, maxBottom }) {
  const bar = 88;
  const pad = 34;
  const words = String(text).split(/\s+/).filter(Boolean);
  let inside = false;
  const tokens = words.map((w) => {
    const starts = w.includes('[');
    const flagged = inside || starts;
    if (starts) inside = true;
    if (w.includes(']')) inside = false;
    return { w, accent: flagged };
  });
  const innerW = CW - 2 * pad - 2 * 38;
  const room = maxBottom - y - bar - 2 * pad - 2 * 34;
  const lines = Math.max(3, Math.floor(room / (45 * 1.42)));
  const t0 = richText({ tokens, x: 0, y: 0, maxWidth: innerW, maxSize: 45, minSize: 30, weight: 600, color: '#16132D', lh: 1.42, maxLines: lines, accent: { kind: 'color', color: '#5B3FE0' } });
  const bubY = y + bar + pad;
  const bubH = t0.height + 2 * 34;
  const t = richText({ tokens, x: M + pad + 38, y: bubY + 34, maxWidth: innerW, maxSize: 45, minSize: 30, weight: 600, color: '#16132D', lh: 1.42, maxLines: lines, accent: { kind: 'color', color: '#5B3FE0' } });
  const h = bar + 2 * pad + bubH;
  const copy = pill('Copy', { x: W - M - 34, y: y + 20, size: 25, bg: '#EEE9FF', fg: '#5B3FE0', icon: 'copy', padX: 22, height: 48, anchor: 'end' });
  const svg = `<rect x="${M}" y="${y}" width="${CW}" height="${h}" rx="36" fill="#FFFFFF" filter="url(#tplShadow)"/>` +
    ['#FF5F57', '#FEBC2E', '#28C840'].map((c, i) => `<circle cx="${M + 44 + i * 34}" cy="${y + bar / 2}" r="10" fill="${c}"/>`).join('') +
    label('AI Chat', { x: M + 160, y: y + bar / 2 + 9, size: 26, weight: 700, color: '#9A95B5' }) + copy.svg +
    `<line x1="${M}" y1="${y + bar}" x2="${M + CW}" y2="${y + bar}" stroke="#ECE8FA" stroke-width="2"/>` +
    `<rect x="${M + pad}" y="${bubY}" width="${CW - 2 * pad}" height="${bubH}" rx="30" fill="#F1EDFF"/>` + t.svg;
  return { svg, height: h, overflow: t.overflow };
}

/** A lightbulb tip under a prompt. */
export function tipLine(text, { y, color = '#3B4A54', maxBottom }) {
  const room = Math.max(1, Math.floor((maxBottom - y) / (38 * 1.35)));
  const t = plainText({ text, x: M + 64, y, maxWidth: CW - 64, maxSize: 38, minSize: 28, weight: 600, color, lh: 1.35, maxLines: Math.min(3, room) });
  return { svg: iconSvg('lightbulb', { x: M, y: y - 2, size: 46, color: '#B45309', stroke: 2.2 }) + t.svg, height: t.height, overflow: t.overflow };
}

/**
 * The call to action as a bar across the bottom of the last slide: a yellow bookmark, the line, and (with a sub line)
 * a second, softer line. Returns { svg, top }.
 */
export function ctaBar(cta, { bg, icon = 'bookmark', iconColor = MARKER, endIcon = null }) {
  const text = cta.headline.replace(/\*/g, '');
  if (!cta.sub) {
    // one line, centred: bookmark, the line, an optional send icon
    const head = plainText({ text, x: 0, y: 0, maxWidth: CW - 80 - (endIcon ? 56 : 0), maxSize: 38, minSize: 28, weight: 800, color: '#FFFFFF', maxLines: 1 });
    const headW = textWidth(text, head.size, 800);
    const h = 124;
    const top = H - h;
    const left = Math.round((W - (66 + headW + (endIcon ? 62 : 0))) / 2);
    const headY = top + (h - head.size * 1.05) / 2;
    const parts = [`<rect x="0" y="${top}" width="${W}" height="${h}" fill="${bg}"/>`,
      iconSvg(icon, { x: left, y: headY + head.size * 0.52 - 26, size: 52, color: iconColor, stroke: 2.4 }),
      plainText({ text, x: left + 66, y: headY, maxWidth: CW, maxSize: head.size, minSize: head.size, weight: 800, color: '#FFFFFF', maxLines: 1 }).svg];
    if (endIcon) parts.push(iconSvg(endIcon, { x: left + 66 + headW + 18, y: headY + head.size * 0.52 - 22, size: 44, color: '#FFFFFF', stroke: 2.2 }));
    return { svg: parts.join(''), top, overflow: head.overflow };
  }
  // the line (up to 2 lines, big) beside a bookmark, the sub line softer below
  const head = plainText({ text, x: M + 72, y: 0, maxWidth: CW - 72, maxSize: 46, minSize: 32, weight: 800, color: '#FFFFFF', lh: 1.15, maxLines: 2 });
  const sub = plainText({ text: cta.sub, x: M, y: 0, maxWidth: CW, maxSize: 34, minSize: 26, weight: 600, color: '#FFFFFF', opacity: 0.8, maxLines: 2, lh: 1.25 });
  const h = 44 + head.height + 18 + sub.height + 44;
  const top = H - h;
  const parts = [`<rect x="0" y="${top}" width="${W}" height="${h}" fill="${bg}"/>`,
    iconSvg(icon, { x: M, y: top + 44 + head.size * 0.52 - 26, size: 52, color: iconColor, stroke: 2.4 }),
    plainText({ text, x: M + 72, y: top + 44, maxWidth: CW - 72, maxSize: head.size, minSize: head.size, weight: 800, color: '#FFFFFF', lh: 1.15, maxLines: 2 }).svg,
    plainText({ text: cta.sub, x: M, y: top + 44 + head.height + 18, maxWidth: CW, maxSize: sub.size, minSize: sub.size, weight: 600, color: '#FFFFFF', opacity: 0.8, maxLines: 2, lh: 1.25 }).svg];
  return { svg: parts.join(''), top, overflow: head.overflow || sub.overflow };
}

/** Shared defs of the template slides: the soft card shadow, the cut-out shadow, the neo (hard) shadow. */
export function templateDefs(extra = '') {
  return `<defs><filter id="tplShadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="#14100A" flood-opacity="0.16"/></filter>` +
    `<filter id="tplPerson" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="18" stdDeviation="15" flood-color="#000000" flood-opacity="0.35"/></filter>${extra}</defs>`;
}
