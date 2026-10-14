// Image post slides, 1080×1350 (4:5, the tallest Instagram feed shape): designed to stop the thumb on the first
// slide (one big hook with a coloured word, a badge, a swipe cue) and to be SAVED (copy-paste prompts, numbered
// steps, a clear "save / share" ending). Same brand background, colours and fonts as the video slides.
// Text never leaves the slide: it shrinks to fit, and what still cannot fit is reported as overflow.
import fs from 'node:fs';
import path from 'node:path';
import { brandBackground, escXml as esc, SLIDE_FONT_FAMILY as FAMILY, CAROUSEL_CANVAS, svgToPngAsync } from '../media/slides.js';
import { measure, fitText } from '../media/fonts.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { sha256File } from '../core/util.js';
import { accentWords } from './spec.js';

const { w: W, h: H } = CAROUSEL_CANVAS;
const X = 84;
const WIDTH = W - 2 * X;
const BOTTOM = H - 170;                       // content stays above the progress bar and footer
const TOP_MIN = 150;
const CENTRED = new Set(['point', 'list', 'steps', 'prompt', 'compare', 'stat']);

const breathe = () => new Promise((r) => setImmediate(r));

function kindColors(kind, colors) {
  if (kind === 'news') return { bg: colors.accent, fg: colors.background };
  if (kind === 'work') return { bg: colors.success ?? colors.accent, fg: colors.background };
  return { bg: colors.primary, fg: colors.text };
}

/** A block of plain text that shrinks to fit (fonts.fitText); y is its top edge. */
function block({ text, maxSize, minSize, weight, color, y, x = X, maxWidth = WIDTH, maxLines, anchor = 'start', lh = 1.25 }) {
  const fit = fitText(text, { maxSize, minSize, weight, maxWidth, maxLines });
  const spans = fit.lines.map((l, i) => `<tspan x="${x}" y="${Math.round(y + fit.size * 0.82 + i * fit.size * lh)}">${esc(l)}</tspan>`).join('');
  return {
    svg: fit.lines.length ? `<text font-family="${FAMILY}" font-size="${fit.size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${spans}</text>` : '',
    height: Math.round(fit.size * lh * (Math.max(1, fit.lines.length) - 1) + fit.size * 1.05),
    overflow: fit.overflow,
  };
}

/** Greedy word wrap that keeps each word's accent flag (the *starred* words of a hook). */
function wrapWords(words, size, weight, maxWidth) {
  const space = measure(' ', size, weight);
  const lines = [];
  let cur = [];
  let curW = 0;
  let tooWide = false;
  for (const word of words) {
    const ww = measure(word.w, size, weight);
    if (ww > maxWidth) tooWide = true;
    if (cur.length && curW + space + ww > maxWidth) {
      lines.push(cur);
      cur = [word];
      curW = ww;
    } else {
      curW = cur.length ? curW + space + ww : ww;
      cur.push(word);
    }
  }
  if (cur.length) lines.push(cur);
  return { lines, tooWide };
}

function accentBlock({ text, maxSize, minSize, weight, color, accent, y, x = X, maxWidth = WIDTH, maxLines, anchor = 'start', lh = 1.1 }) {
  const words = accentWords(text);
  let fit = null;
  for (let size = maxSize; size >= minSize; size -= 4) {
    const r = wrapWords(words, size, weight, maxWidth);
    if (!r.tooWide && r.lines.length <= maxLines) {
      fit = { size, lines: r.lines, overflow: false };
      break;
    }
  }
  if (!fit) {
    const r = wrapWords(words, minSize, weight, maxWidth);
    fit = { size: minSize, lines: r.lines.slice(0, maxLines), overflow: true };
  }
  const svg = fit.lines.map((line, i) => {
    const spans = line.map((wd, j) => `<tspan fill="${wd.accent ? accent : color}">${esc(wd.w)}${j < line.length - 1 ? ' ' : ''}</tspan>`).join('');
    return `<text xml:space="preserve" font-family="${FAMILY}" font-size="${fit.size}" font-weight="${weight}" x="${x}" y="${Math.round(y + fit.size * 0.82 + i * fit.size * lh)}" text-anchor="${anchor}">${spans}</text>`;
  }).join('');
  return { svg, height: Math.round(fit.size * lh * (fit.lines.length - 1) + fit.size * 1.05), overflow: fit.overflow };
}

function pill(label, { x, y, size, bg, fg, anchor = 'start', stroke = null }) {
  const width = Math.round(measure(label, size, 800) + size * 1.5);
  const height = Math.round(size * 1.8);
  const left = anchor === 'middle' ? Math.round(x - width / 2) : anchor === 'end' ? x - width : x;
  const border = stroke ? ` stroke="${stroke}" stroke-width="3"` : '';
  return {
    svg: `<rect x="${left}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${bg}"${border}/>` +
      `<text font-family="${FAMILY}" font-size="${size}" font-weight="800" fill="${fg}" x="${left + width / 2}" y="${Math.round(y + height / 2 + size * 0.36)}" text-anchor="middle">${esc(label)}</text>`,
    width,
    height,
  };
}

function handleOf(settings) {
  const ig = settings.brand.handles?.instagram;
  return ig ? `@${String(ig).replace(/^@/, '')}` : settings.brand.name;
}

function footer(settings, colors, index, total) {
  const y = H - 100;
  const done = Math.max(1, Math.round((WIDTH * (index + 1)) / total));
  return [
    `<rect x="${X}" y="${y}" width="${WIDTH}" height="6" rx="3" fill="${colors.surface}"/>`,
    `<rect x="${X}" y="${y}" width="${done}" height="6" rx="3" fill="${colors.accent}"/>`,
    `<text font-family="${FAMILY}" font-size="28" font-weight="600" fill="${colors.muted}" x="${X}" y="${H - 48}">${esc(handleOf(settings))}</text>`,
    `<text font-family="${FAMILY}" font-size="28" font-weight="700" fill="${colors.muted}" x="${W - X}" y="${H - 48}" text-anchor="end">${index + 1}/${total}</text>`,
  ].join('');
}

/** Two overlapping rounded sheets: "copy this" (no emoji in the slide fonts). */
function copyIcon(x, y, colors) {
  return `<rect x="${x + 12}" y="${y}" width="34" height="40" rx="7" fill="none" stroke="${colors.accent}" stroke-width="4"/>` +
    `<rect x="${x}" y="${y + 12}" width="34" height="40" rx="7" fill="${colors.surface}" stroke="${colors.accent}" stroke-width="4"/>`;
}

function sourceTag(slide, post, colors) {
  const names = (slide.sourceIds ?? []).map((id) => post.sources?.find((s) => s.id === id)?.publisher).filter(Boolean);
  if (!names.length) return '';
  return block({ text: `Source: ${[...new Set(names)].join(', ')}`, maxSize: 28, minSize: 24, weight: 600, color: colors.muted, y: BOTTOM - 40, maxLines: 1 }).svg;
}

function shortDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
}

// ---- one drawing function per slide type: (slide, ctx) → { svg, bottom, overflow[] } ----
const DRAW = {
  cover(slide, { colors, post }) {
    const kc = kindColors(post.kind, colors);
    const badge = pill(slide.badge.toUpperCase(), { x: X, y: 150, size: 30, ...kc });
    const hook = accentBlock({ text: slide.hook, maxSize: 116, minSize: 64, weight: 800, color: colors.text, accent: colors.accent, y: 0, maxLines: 5 });
    const sub = slide.sub ? block({ text: slide.sub, maxSize: 44, minSize: 32, weight: 400, color: colors.muted, y: 0, maxLines: 3 }) : null;
    const stack = hook.height + (sub ? 44 + sub.height : 0);
    const top = Math.max(300, Math.round(300 + (BOTTOM - 140 - 300 - stack) / 2));
    const hookAt = accentBlock({ text: slide.hook, maxSize: 116, minSize: 64, weight: 800, color: colors.text, accent: colors.accent, y: top, maxLines: 5 });
    const subAt = slide.sub ? block({ text: slide.sub, maxSize: 44, minSize: 32, weight: 400, color: colors.muted, y: top + hook.height + 44, maxLines: 3 }) : null;
    const swipeY = BOTTOM - 70;
    const swipe = pill('Swipe', { x: W - X - 70, y: swipeY, size: 30, bg: colors.surface, fg: colors.text, anchor: 'end', stroke: colors.primary });
    const ay = swipeY + swipe.height / 2;
    const arrow = `<path d="M ${W - X - 56} ${ay} h 44 m -16 -16 l 16 16 l -16 16" stroke="${colors.accent}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    const bar = `<rect x="${X}" y="${top - 40}" width="120" height="10" rx="5" fill="${colors.accent}"/>`;
    const bottom = top + stack;
    return { svg: badge.svg + bar + hookAt.svg + (subAt?.svg ?? '') + swipe.svg + arrow, bottom, overflow: [hook.overflow && 'hook', sub?.overflow && 'subtitle', bottom > swipeY - 20 && 'cover text runs into the swipe cue'].filter(Boolean) };
  },

  point(slide, { colors, post }) {
    // Points are numbered among themselves (01, 02…) and only when there is a series: a lone "04" reads as a mistake.
    const points = (post.slides ?? []).filter((s) => s.type === 'point');
    const n = points.length >= 2 ? points.indexOf(slide) + 1 : 0;
    const num = n ? `<text font-family="${FAMILY}" font-size="120" font-weight="800" fill="url(#statGrad)" x="${X}" y="250">${String(n).padStart(2, '0')}</text>` : '';
    const heading = block({ text: slide.heading, maxSize: 76, minSize: 52, weight: 800, color: colors.text, y: 300, maxLines: 3 });
    const body = block({ text: slide.body, maxSize: 54, minSize: 36, weight: 400, color: colors.text, y: 300 + heading.height + 40, maxLines: 10, lh: 1.32 });
    const bottom = 300 + heading.height + 40 + body.height;
    return { svg: num + heading.svg + body.svg, fixed: sourceTag(slide, post, colors), top: num ? 150 : 236, bottom, overflow: [heading.overflow && 'heading', body.overflow && 'text'].filter(Boolean) };
  },

  list(slide, { colors, post }) {
    const heading = block({ text: slide.heading, maxSize: 72, minSize: 50, weight: 800, color: colors.text, y: 170, maxLines: 2 });
    let y = 170 + heading.height + 60;
    const parts = [heading.svg];
    const overflow = heading.overflow ? ['heading'] : [];
    for (const item of slide.items) {
      const t = block({ text: item, maxSize: 52, minSize: 36, weight: 600, color: colors.text, x: X + 84, maxWidth: WIDTH - 84, y, maxLines: 3 });
      const cy = y + 26;
      parts.push(`<circle cx="${X + 26}" cy="${cy}" r="26" fill="${colors.accent}"/><path d="M ${X + 14} ${cy} l 8 9 l 17 -18" stroke="${colors.background}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`, t.svg);
      if (t.overflow) overflow.push('list item');
      y += t.height + 48;
    }
    return { svg: parts.join(''), fixed: sourceTag(slide, post, colors), top: 170, bottom: y - 48, overflow };
  },

  steps(slide, { colors }) {
    const heading = block({ text: slide.heading, maxSize: 66, minSize: 46, weight: 800, color: colors.text, y: 170, maxLines: 2 });
    let y = 170 + heading.height + 60;
    const parts = [heading.svg];
    const overflow = heading.overflow ? ['heading'] : [];
    const centres = [];
    slide.steps.forEach((step, i) => {
      const t = block({ text: step, maxSize: 52, minSize: 36, weight: 600, color: colors.text, x: X + 96, maxWidth: WIDTH - 96, y: y + 4, maxLines: 3 });
      const cy = y + 30;
      centres.push(cy);
      parts.push(`<circle cx="${X + 30}" cy="${cy}" r="32" fill="${colors.primary}"/><text font-family="${FAMILY}" font-size="32" font-weight="800" fill="${colors.text}" x="${X + 30}" y="${cy + 11}" text-anchor="middle">${i + 1}</text>`, t.svg);
      if (t.overflow) overflow.push('step');
      y += Math.max(t.height, 64) + 52;
    });
    const line = centres.length > 1 ? `<line x1="${X + 30}" y1="${centres[0]}" x2="${X + 30}" y2="${centres.at(-1)}" stroke="${colors.primary}" stroke-width="4" stroke-dasharray="8 10" opacity="0.6"/>` : '';
    return { svg: parts[0] + line + parts.slice(1).join(''), top: 170, bottom: y - 52, overflow };
  },

  prompt(slide, { colors }) {
    const label = pill(slide.label, { x: X, y: 160, size: 30, bg: colors.accent, fg: colors.background });
    const boxY = 160 + label.height + 40;
    const inner = block({ text: slide.prompt, maxSize: 48, minSize: 32, weight: 600, color: colors.text, x: X + 48, maxWidth: WIDTH - 150, y: boxY + 56, maxLines: 11, lh: 1.3 });
    const boxH = inner.height + 112;
    const box = `<rect x="${X}" y="${boxY}" width="${WIDTH}" height="${boxH}" rx="28" fill="${colors.surface}" stroke="${colors.primary}" stroke-width="3"/>` +
      copyIcon(W - X - 74, boxY + 30, colors);
    const note = slide.note ? block({ text: slide.note, maxSize: 34, minSize: 28, weight: 400, color: colors.muted, y: boxY + boxH + 36, maxLines: 2 }) : null;
    const bottom = boxY + boxH + (note ? 36 + note.height : 0);
    return { svg: label.svg + box + inner.svg + (note?.svg ?? ''), top: 160, bottom, overflow: [inner.overflow && 'prompt', note?.overflow && 'note'].filter(Boolean) };
  },

  stat(slide, { colors, post }) {
    const value = fitText(slide.value, { maxSize: 250, minSize: 110, weight: 800, maxWidth: WIDTH, maxLines: 1 });
    const vy = 520;
    const svgValue = `<text font-family="${FAMILY}" font-size="${value.size}" font-weight="800" fill="url(#statGrad)" x="${W / 2}" y="${vy}" text-anchor="middle">${esc(value.lines[0] ?? slide.value)}</text>`;
    const label = block({ text: slide.label, maxSize: 50, minSize: 34, weight: 600, color: colors.text, x: W / 2, y: vy + 70, maxLines: 4, anchor: 'middle', lh: 1.3 });
    return { svg: svgValue + label.svg, fixed: sourceTag(slide, post, colors), top: vy - Math.round(value.size * 0.74), bottom: vy + 70 + label.height, overflow: [value.overflow && 'number', label.overflow && 'label'].filter(Boolean) };
  },

  compare(slide, { colors }) {
    let y = 170;
    const parts = [];
    const overflow = [];
    if (slide.heading) {
      const h = block({ text: slide.heading, maxSize: 62, minSize: 44, weight: 800, color: colors.text, y, maxLines: 2 });
      parts.push(h.svg);
      if (h.overflow) overflow.push('heading');
      y += h.height + 50;
    }
    const card = (labelText, body, tone) => {
      const lab = pill(labelText, { x: X + 36, y: y + 32, size: 28, bg: tone, fg: colors.background });
      const t = block({ text: body, maxSize: 50, minSize: 34, weight: 600, color: colors.text, x: X + 36, maxWidth: WIDTH - 72, y: y + 32 + lab.height + 26, maxLines: 4 });
      const hgt = 32 + lab.height + 26 + t.height + 40;
      parts.push(`<rect x="${X}" y="${y}" width="${WIDTH}" height="${hgt}" rx="26" fill="${colors.surface}" stroke="${tone}" stroke-width="3"/>`, lab.svg, t.svg);
      if (t.overflow) overflow.push(labelText);
      y += hgt;
    };
    card(slide.beforeLabel ?? 'Pehle', slide.before, colors.danger ?? colors.muted);
    parts.push(`<path d="M ${W / 2} ${y + 16} v 40 m -18 -18 l 18 18 l 18 -18" stroke="${colors.accent}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    y += 72;
    card(slide.afterLabel ?? 'AI ke saath', slide.after, colors.success ?? colors.accent);
    return { svg: parts.join(''), top: 170, bottom: y, overflow };
  },

  cta(slide, { colors, settings }) {
    const cx = W / 2;
    const icon = `<path d="M ${cx - 70} 250 h 140 a 14 14 0 0 1 14 14 v 210 l -84 -60 l -84 60 v -210 a 14 14 0 0 1 14 -14 z" fill="${colors.accent}"/>`;
    const head = block({ text: slide.headline, maxSize: 84, minSize: 56, weight: 800, color: colors.text, x: cx, y: 560, maxLines: 3, anchor: 'middle', lh: 1.15 });
    const sub = slide.sub ? block({ text: slide.sub, maxSize: 42, minSize: 30, weight: 400, color: colors.muted, x: cx, y: 560 + head.height + 36, maxLines: 3, anchor: 'middle' }) : null;
    let chipsY = 560 + head.height + 36 + (sub ? sub.height + 60 : 30);
    const labels = ['Save', 'Share', `Follow ${handleOf(settings)}`];
    const widths = labels.map((l) => Math.round(measure(l, 30, 800) + 30 * 1.5));
    const totalW = widths.reduce((a, b) => a + b, 0) + 24 * (labels.length - 1);
    let x = Math.round(cx - totalW / 2);
    const chips = labels.map((l, i) => {
      const p = pill(l, { x, y: chipsY, size: 30, bg: i === 0 ? colors.primary : colors.surface, fg: colors.text, stroke: i === 0 ? null : colors.primary });
      x += widths[i] + 24;
      return p.svg;
    }).join('');
    chipsY += 54;
    // Every post says it was made with AI, on the picture itself (a caption can be cut off or cropped away).
    const label = block({ text: 'AI ki madad se banaya', maxSize: 26, minSize: 24, weight: 600, color: colors.muted, x: cx, y: BOTTOM - 40, maxLines: 1, anchor: 'middle' });
    return { svg: icon + head.svg + (sub?.svg ?? '') + chips, fixed: label.svg, bottom: chipsY, overflow: [head.overflow && 'headline', sub?.overflow && 'subtitle', totalW > WIDTH && 'buttons'].filter(Boolean) };
  },

  sources(slide, { colors, post }) {
    const heading = block({ text: 'Sources', maxSize: 66, minSize: 66, weight: 800, color: colors.text, y: 170, maxLines: 1 });
    let y = 170 + heading.height + 50;
    const parts = [heading.svg];
    const overflow = [];
    for (const s of post.sources ?? []) {
      parts.push(`<text font-family="${FAMILY}" font-size="32" font-weight="700" fill="${colors.accent}" x="${X}" y="${y + 30}">${esc(s.publisher)}${s.publishedAt ? ` · ${esc(shortDate(s.publishedAt))}` : ''}</text>`);
      const t = block({ text: s.title, maxSize: 36, minSize: 28, weight: 400, color: colors.text, y: y + 50, maxLines: 3 });
      parts.push(t.svg);
      if (t.overflow) overflow.push('source title');
      y += 50 + t.height + 44;
    }
    const note = block({ text: 'AI ki madad se likha · sources check kiye', maxSize: 28, minSize: 24, weight: 600, color: colors.muted, y: BOTTOM - 40, maxLines: 2 });
    return { svg: parts.join(''), fixed: note.svg, bottom: y - 44, overflow };
  },
};

/** The slides as drawn: a news post gets a sources slide just before its call to action. */
export function slidesForPost(post) {
  const slides = [...post.slides];
  if (post.kind === 'news' && (post.sources ?? []).length) slides.splice(slides.length - 1, 0, { type: 'sources' });
  return slides;
}

/** One slide as SVG. `index` is 0-based in the drawn order (slidesForPost); returns overflow messages. */
export function renderSlideSvg({ slide, post, settings, index, total }) {
  const colors = settings.brand.colors;
  const draw = DRAW[slide.type];
  if (!draw) throw new Error(`Unknown image post slide type ${slide.type}`);
  const res = draw(slide, { colors, post, settings, index, total });
  const overflow = [...res.overflow];
  const floor = res.fixed ? BOTTOM - 60 : BOTTOM;                // keep clear of a source line at the bottom
  if (res.bottom > floor) overflow.push('content taller than the slide');
  let body = res.svg;
  if (CENTRED.has(slide.type) && res.bottom < floor) {
    // Short content sits at the optical centre of the slide, not glued to the top (a half-empty slide looks unfinished).
    const target = TOP_MIN + (floor - TOP_MIN) * 0.46;
    const dy = Math.round(Math.min(floor - res.bottom, Math.max(TOP_MIN - res.top, target - (res.top + res.bottom) / 2)));
    if (dy > 0) body = `<g transform="translate(0 ${dy})">${res.svg}</g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${brandBackground(colors, CAROUSEL_CANVAS)}${body}${res.fixed ?? ''}${footer(settings, colors, index, total)}</svg>`;
  return { svg, overflow };
}

/**
 * Draw every slide into `dir` (a new folder per render): 01.png… for preview and download, 01.jpg… (what
 * Instagram fetches; JPEG, well under its 8 MB limit). Each file's sha256 binds the approval to these exact pictures.
 */
export async function renderImagePost({ post, settings, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const slides = slidesForPost(post);
  const files = [];
  const issues = [];
  for (let i = 0; i < slides.length; i += 1) {
    const { svg, overflow } = renderSlideSvg({ slide: slides[i], post, settings, index: i, total: slides.length });
    for (const o of overflow) issues.push(`slide ${i + 1}: ${o}`);
    const png = path.join(dir, `${String(i + 1).padStart(2, '0')}.png`);
    fs.writeFileSync(png, await svgToPngAsync(svg));
    const jpg = png.replace(/\.png$/, '.jpg');
    await ffmpeg(['-protocol_whitelist', 'file', '-i', png, '-frames:v', '1', '-q:v', '2', jpg], { timeoutMs: 60_000 });
    files.push({ png, jpg, sha256: await sha256File(jpg), pngSha256: await sha256File(png), type: slides[i].type });
    await breathe();
  }
  return { files, issues };
}
