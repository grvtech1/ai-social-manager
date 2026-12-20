// The look of an image post: a bold brand-gradient cover and ending, light "paper" slides in between (easiest to
// read, the kind people save), white cards with a soft shadow, real icons (lucide) and the logo of the product a post
// is about (simple-icons). Every helper returns SVG plus the size it used, so slides can stack and centre blocks.
import { escXml as esc, SLIDE_FONT_FAMILY as FAMILY, CAROUSEL_CANVAS } from '../media/slides.js';
import { measure, fitText } from '../media/fonts.js';
import { ICONS, BRANDS } from './icons.js';
import { newsBadge } from '../research/scope.js';

export const { w: W, h: H } = CAROUSEL_CANVAS;
export const X = 84;
export const WIDTH = W - 2 * X;
export const TOP = 170;                       // below the header (brand mark + handle)
export const FLOOR = H - 150;                 // above the footer (progress dots)
export const FLOOR_WITH_TAG = H - 210;        // above a source tag too
export { esc, FAMILY };

export const PAPER = Object.freeze({
  bg: '#F6F4FF', dot: '#DCD4FF', ink: '#16132D', soft: '#46415F', muted: '#7B7699', card: '#FFFFFF', line: '#E7E2FB',
  shadow: '#2A1B6E', marker: '#FDE047', highlight: '#FDE68A', danger: '#E5484D', success: '#12A150', winTitle: '#9A95B5',
});

// One colour per kind, so a feed of posts reads at a glance: news blue, AI trick amber, office hack green.
export const KIND = Object.freeze({
  news: { base: '#0369A1', tint: '#E0F2FE', icon: 'newspaper', label: 'AI NEWS' },
  daily: { base: '#B45309', tint: '#FEF3C7', icon: 'sparkles', label: 'AI TRICK' },
  work: { base: '#047857', tint: '#D1FAE5', icon: 'briefcase', label: 'OFFICE HACK' },
});

// A news post's chip says what it is about: AI NEWS, or TECH NEWS for a tech story.
export const kindOf = (post) => (post.kind === 'news' ? { ...KIND.news, label: newsBadge(post.title) } : KIND[post.kind] ?? KIND.daily);

/** Shared defs: card shadow, gradients, the paper dots. */
export function defs(colors) {
  return `<defs>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="${PAPER.shadow}" flood-opacity="0.13"/></filter>
<filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="18" stdDeviation="26" flood-color="#000000" flood-opacity="0.28"/></filter>
<linearGradient id="brandGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#140D3A"/><stop offset="0.55" stop-color="#3A22B0"/><stop offset="1" stop-color="${colors.primary}"/></linearGradient>
<linearGradient id="accentGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${colors.primary}"/><stop offset="1" stop-color="${colors.accent}"/></linearGradient>
<radialGradient id="glowCyan" cx="0.1" cy="0.95" r="0.7"><stop offset="0" stop-color="${colors.accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${colors.accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="glowPink" cx="0.95" cy="0.05" r="0.6"><stop offset="0" stop-color="#F472B6" stop-opacity="0.30"/><stop offset="1" stop-color="#F472B6" stop-opacity="0"/></radialGradient>
<radialGradient id="paperGlow" cx="0.92" cy="0.04" r="0.55"><stop offset="0" stop-color="${colors.primary}" stop-opacity="0.13"/><stop offset="1" stop-color="${colors.primary}" stop-opacity="0"/></radialGradient>
<radialGradient id="personGlow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${colors.accent}" stop-opacity="0.55"/><stop offset="0.6" stop-color="${colors.primary}" stop-opacity="0.25"/><stop offset="1" stop-color="${colors.primary}" stop-opacity="0"/></radialGradient>
<filter id="person" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="20" stdDeviation="22" flood-color="#000000" flood-opacity="0.35"/></filter>
<pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="2.4" fill="${PAPER.dot}"/></pattern>
<pattern id="grid" width="90" height="90" patternUnits="userSpaceOnUse"><path d="M 90 0 L 0 0 0 90" fill="none" stroke="#FFFFFF" stroke-opacity="0.06" stroke-width="2"/></pattern>
</defs>`;
}

export const paperBackground = () =>
  `<rect width="${W}" height="${H}" fill="${PAPER.bg}"/><rect width="${W}" height="${H}" fill="url(#dots)" opacity="0.55"/><rect width="${W}" height="${H}" fill="url(#paperGlow)"/>`;

export const brandBackground = () =>
  `<rect width="${W}" height="${H}" fill="url(#brandGrad)"/><rect width="${W}" height="${H}" fill="url(#grid)"/><rect width="${W}" height="${H}" fill="url(#glowCyan)"/><rect width="${W}" height="${H}" fill="url(#glowPink)"/>`;

// ---- icons and logos ----

/** A lucide icon centred in a size×size box at (x, y). Unknown names draw nothing (names are checked upstream). */
export function iconSvg(name, { x, y, size, color, stroke = 2, fill = 'none' }) {
  const inner = ICONS[name];
  if (!inner) return '';
  const s = size / 24;
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="${fill}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
}

/** A brand logo, unchanged and in its own colour. */
export function brandSvg(slug, { x, y, size }) {
  const b = BRANDS[slug];
  if (!b) return '';
  return `<g transform="translate(${x} ${y}) scale(${size / 24})"><path d="${b.d}" fill="${b.hex}"/></g>`;
}

/** A rounded square holding an icon: tinted on paper, glass on the gradient. */
export function iconTile(name, { x, y, size, bg, color, rx = Math.round(size * 0.28), shadow = false, stroke = null }) {
  const pad = Math.round(size * 0.22);
  const border = stroke ? ` stroke="${stroke}" stroke-width="3"` : '';
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" fill="${bg}"${border}${shadow ? ' filter="url(#shadow)"' : ''}/>` +
    iconSvg(name, { x: x + pad, y: y + pad, size: size - 2 * pad, color });
}

export function brandTile(slug, { x, y, size }) {
  const pad = Math.round(size * 0.2);
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.26)}" fill="#FFFFFF" filter="url(#glow)"/>` +
    brandSvg(slug, { x: x + pad, y: y + pad, size: size - 2 * pad });
}

// Which product logos a post may show: only products its own words name. Order = how often they lead a story.
const BRAND_WORDS = [
  [/\bgemini\b/i, 'googlegemini'], [/\bgmail\b/i, 'gmail'], [/\bclaude\b/i, 'claude'], [/\banthropic\b/i, 'anthropic'],
  [/\bwhats ?app\b/i, 'whatsapp'], [/\byou ?tube\b/i, 'youtube'], [/\binstagram\b/i, 'instagram'],
  [/\bgithub copilot\b/i, 'githubcopilot'], [/\bperplexity\b/i, 'perplexity'], [/\bnvidia\b/i, 'nvidia'],
  [/\bhugging ?face\b/i, 'huggingface'], [/\bdeepseek\b/i, 'deepseek'], [/\bmistral\b/i, 'mistralai'],
  [/\bnotion\b/i, 'notion'], [/\bgoogle docs\b/i, 'googledocs'], [/\bgoogle sheets\b/i, 'googlesheets'],
  [/\bgoogle drive\b/i, 'googledrive'], [/\bgoogle maps\b/i, 'googlemaps'], [/\bgoogle translate\b/i, 'googletranslate'],
  [/\bgoogle calendar\b/i, 'googlecalendar'], [/\bgoogle lens\b/i, 'googlelens'], [/\b(google pay|gpay)\b/i, 'googlepay'],
  [/\bmeta ai\b|\bmeta\b(?= (?:ne|ka|ki|ke|has|is|launches|releases))/i, 'meta'], [/\btelegram\b/i, 'telegram'],
  [/\bpaytm\b/i, 'paytm'], [/\bphonepe\b/i, 'phonepe'], [/\bollama\b/i, 'ollama'], [/\bgithub\b/i, 'github'],
  [/\bgoogle\b/i, 'google'],
];

/** Logos for the products named in `text`, at most `max`; Google itself only when no Google product is named. */
export function brandsIn(text, max = 3) {
  const t = String(text ?? '');
  const found = [];
  for (const [re, slug] of BRAND_WORDS) {
    if (found.length >= max) break;
    if (!re.test(t) || found.includes(slug)) continue;
    if (slug === 'google' && found.some((s) => s.startsWith('google') || s === 'gmail')) continue;
    if (slug === 'github' && found.includes('githubcopilot')) continue;
    found.push(slug);
  }
  return found;
}

// A sensible icon for a line of text when the writer did not pick one (Hinglish and English words).
const ICON_WORDS = [
  [/safety|secure|security|privacy|policy|safe\b|malicious/i, 'shield-check'], [/kisko|kise|kaun|\bwho\b/i, 'users'],
  [/check kar|verify|confirm|cross-check/i, 'badge-check'], [/warning|risk|dhyan|careful|mat karo|bachna/i, 'triangle-alert'],
  [/e-?mail|inbox|gmail/i, 'mail'], [/excel|sheet|formula|spreadsheet/i, 'sheet'], [/\bppt\b|presentation|slides?\b/i, 'presentation'],
  [/meeting|team|colleague|boss|client|log(o|on) ko/i, 'users'], [/resume|\bcv\b|naukri|job/i, 'file-user'], [/interview/i, 'handshake'],
  [/budget|kharch|paisa|paise|money|price|pric|paid|pay\b|subscription|rupee|plan\b/i, 'indian-rupee'],
  [/trip|travel|flight|yatra|ghoom/i, 'plane'], [/meal|khana|grocery|recipe|food/i, 'chef-hat'],
  [/padhai|study|notes|exam|revision|homework|seekh|learn/i, 'graduation-cap'], [/photo|image|camera/i, 'camera'], [/scan|text nikal/i, 'scan-text'],
  [/translat|language|bhasha/i, 'languages'], [/health|doctor|report|medical|dawai/i, 'stethoscope'],
  [/\bcode|coding|developer|programm/i, 'code'], [/\bbug|galti|error|mistake|galat/i, 'bug'], [/robot/i, 'bot'],
  [/server|load|performance|speed|optimi/i, 'gauge'],
  [/test|experiment|simulator/i, 'flask-conical'], [/search|dhoondh|find/i, 'search'], [/rollout|launch|release|aa gaya|naya/i, 'rocket'],
  [/reasoning|think|soch|brain|smart/i, 'brain'], [/prompt|chat|reply|message|jawab/i, 'message-square'],
  [/time|minute|ghant|jaldi|fast/i, 'clock'], [/check|sahi/i, 'badge-check'],
  [/idea|tip|trick|tarika/i, 'lightbulb'], [/grow|increase|badh/i, 'trending-up'], [/calendar|schedule|date|deadline/i, 'calendar'],
  [/\boffer\b|\bgift\b|cashback|coupon|muft/i, 'gift'],
  [/shopping|compare|buy|khareed/i, 'shopping-cart'], [/document|sop|process|file|report/i, 'file-text'], [/data|table|clean/i, 'table'],
  [/googlers|users|log\b|log /i, 'users'], [/ai\b|model|gemini|gpt|claude/i, 'sparkles'],
];

export function iconFor(text, fallback) {
  const t = String(text ?? '');
  for (const [re, name] of ICON_WORDS) if (re.test(t)) return name;
  return fallback;
}

// ---- text ----

/** A block of plain text that shrinks to fit; y is its top edge. */
export function block({ text, maxSize, minSize, weight, color, y, x = X, maxWidth = WIDTH, maxLines, anchor = 'start', lh = 1.25, opacity = 1 }) {
  const fit = fitText(text, { maxSize, minSize, weight, maxWidth, maxLines });
  const spans = fit.lines.map((l, i) => `<tspan x="${x}" y="${Math.round(y + fit.size * 0.82 + i * fit.size * lh)}">${esc(l)}</tspan>`).join('');
  const op = opacity < 1 ? ` fill-opacity="${opacity}"` : '';
  return {
    svg: fit.lines.length ? `<text font-family="${FAMILY}" font-size="${fit.size}" font-weight="${weight}" fill="${color}"${op} text-anchor="${anchor}">${spans}</text>` : '',
    height: Math.round(fit.size * lh * (Math.max(1, fit.lines.length) - 1) + fit.size * 1.05),
    size: fit.size,
    lines: fit.lines.length,
    overflow: fit.overflow,
  };
}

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

/**
 * Text whose flagged words stand out: drawn on a marker (hlBg) or just coloured (hlColor). words = [{ w, accent }].
 * Each line is laid out word by word so the marker sits exactly behind its words.
 */
export function richBlock({ words, maxSize, minSize, weight, color, hlColor = color, hlBg = null, y, x = X, maxWidth = WIDTH, maxLines, anchor = 'start', lh = 1.12, step = 4 }) {
  let fit = null;
  for (let size = maxSize; size >= minSize; size -= step) {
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
  const { size } = fit;
  const space = measure(' ', size, weight);
  const parts = [];
  fit.lines.forEach((line, i) => {
    const base = Math.round(y + size * 0.82 + i * size * lh);
    const widths = line.map((wd) => measure(wd.w, size, weight));
    const lineW = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1);
    let cx = anchor === 'middle' ? x - lineW / 2 : x;
    const marks = [];
    const spans = [];
    line.forEach((wd, j) => {
      if (wd.accent && hlBg) {
        const prev = marks.at(-1);
        if (prev && prev.end === j - 1) {
          prev.w = cx + widths[j] - prev.x;
          prev.end = j;
        } else marks.push({ x: cx, w: widths[j], end: j });
      }
      spans.push(`<tspan fill="${wd.accent ? hlColor : color}">${esc(wd.w)}${j < line.length - 1 ? ' ' : ''}</tspan>`);
      cx += widths[j] + space;
    });
    const padX = size * 0.14;
    for (const m of marks) parts.push(`<rect x="${Math.round(m.x - padX)}" y="${Math.round(base - size * 0.8)}" width="${Math.round(m.w + 2 * padX)}" height="${Math.round(size * 1.02)}" rx="${Math.round(size * 0.16)}" fill="${hlBg}"/>`);
    const startX = anchor === 'middle' ? Math.round(x - lineW / 2) : x;
    parts.push(`<text xml:space="preserve" font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" x="${startX}" y="${base}">${spans.join('')}</text>`);
  });
  return { svg: parts.join(''), height: Math.round(size * lh * (fit.lines.length - 1) + size * 1.05), size, overflow: fit.overflow };
}

/** Words of a prompt, with its fill-in parts ([like this]) flagged so they can be coloured. */
export function bracketWords(text) {
  let inside = false;
  return String(text).split(/\s+/).filter(Boolean).map((w) => {
    const starts = w.includes('[');
    const flagged = inside || starts;
    if (starts) inside = true;
    if (w.includes(']')) inside = false;
    return { w, accent: flagged };
  });
}

/** A rounded label with an optional icon in front. */
export function chip(label, { x, y, size, bg, fg, icon = null, anchor = 'start', stroke = null, weight = 800 }) {
  const iconSize = icon ? Math.round(size * 1.15) : 0;
  const gap = icon ? Math.round(size * 0.45) : 0;
  const padX = Math.round(size * 0.85);
  const width = Math.round(measure(label, size, weight) + iconSize + gap + 2 * padX);
  const height = Math.round(size * 2);
  const left = anchor === 'middle' ? Math.round(x - width / 2) : anchor === 'end' ? x - width : x;
  const border = stroke ? ` stroke="${stroke}" stroke-width="2.5"` : '';
  const ix = left + padX;
  return {
    svg: `<rect x="${left}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${bg}"${border}/>` +
      (icon ? iconSvg(icon, { x: ix, y: Math.round(y + (height - iconSize) / 2), size: iconSize, color: fg, stroke: 2.4 }) : '') +
      `<text font-family="${FAMILY}" font-size="${size}" font-weight="${weight}" fill="${fg}" x="${ix + iconSize + gap}" y="${Math.round(y + height / 2 + size * 0.36)}">${esc(label)}</text>`,
    width,
    height,
  };
}

export const card = ({ x = X, y, w = WIDTH, h, rx = 34, fill = PAPER.card, stroke = null }) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="2"` : ''} filter="url(#shadow)"/>`;

export function handleOf(settings) {
  const ig = settings.brand.handles?.instagram;
  return ig ? `@${String(ig).replace(/^@/, '')}` : '@aipop_up';
}

/**
 * Who made it (left): his round photo (or the "AI" mark), the brand name and handle, like the top of a real post;
 * on inner slides the kind badge (right). The name on every slide survives screenshots and reposts.
 */
export function header({ settings, post, dark, showKind, avatar = null }) {
  const ink = dark ? '#FFFFFF' : PAPER.ink;
  const soft = dark ? 'fill="#FFFFFF" fill-opacity="0.75"' : `fill="${PAPER.muted}"`;
  const k = kindOf(post);
  const r = 32;
  const cx = X + r;
  const cy = 92;
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r + 3}" fill="#FFFFFF"${dark ? ' fill-opacity="0.9"' : ''}/>`;
  const face = avatar
    ? `<image href="${avatar}" x="${cx - r}" y="${cy - r}" width="${2 * r}" height="${2 * r}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#accentGrad)"/><text font-family="${FAMILY}" font-size="24" font-weight="800" fill="#FFFFFF" x="${cx}" y="${cy + 9}" text-anchor="middle">AI</text>`;
  const name = esc(settings.brand?.name || 'AI PopUp');
  const who = `<text font-family="${FAMILY}" font-size="27" font-weight="800" fill="${ink}" x="${X + 2 * r + 18}" y="${cy - 3}">${name}</text>` +
    `<text font-family="${FAMILY}" font-size="22" font-weight="600" ${soft} x="${X + 2 * r + 18}" y="${cy + 25}">${esc(handleOf(settings))}</text>`;
  const badge = showKind ? chip(k.label, { x: W - X, y: 70, size: 22, bg: k.tint, fg: k.base, icon: k.icon, anchor: 'end' }).svg : '';
  return ring + face + who + badge;
}

/** Text with its *starred* words on a soft highlighter: the eye lands on the point first. */
export function markedBlock({ text, maxSize, minSize, weight, color, y, x = X, maxWidth = WIDTH, maxLines, anchor = 'start', lh = 1.36, words }) {
  return richBlock({ words, maxSize, minSize, weight, color, hlColor: PAPER.ink, hlBg: PAPER.highlight, y, x, maxWidth, maxLines, anchor, lh, step: 2 });
}

/** Progress dots (current one long) and, until the last slide, a swipe cue. A picture on its own (1 of 1) has neither. */
export function footer({ index, total, dark, cue: showCue = true }) {
  if (total <= 1) return '';
  const y = H - 84;
  const on = dark ? 'fill="#FFFFFF"' : 'fill="#7C5CFF"';
  const off = dark ? 'fill="#FFFFFF" fill-opacity="0.35"' : 'fill="#D3CAF7"';
  let x = X;
  const dots = [];
  for (let i = 0; i < total; i += 1) {
    const wdt = i === index ? 44 : 12;
    dots.push(`<rect class="${i === index ? 'dot on' : 'dot'}" x="${x}" y="${y - 6}" width="${wdt}" height="12" rx="6" ${i === index ? on : off}/>`);
    x += wdt + 10;
  }
  const last = index === total - 1;
  const cue = last || !showCue ? '' : `<text font-family="${FAMILY}" font-size="26" font-weight="700" fill="${dark ? '#FFFFFF' : PAPER.muted}" x="${W - X - 46}" y="${y + 9}" text-anchor="end">Swipe</text>` +
    iconSvg('arrow-right', { x: W - X - 34, y: y - 17, size: 34, color: dark ? '#FFFFFF' : '#7C5CFF', stroke: 2.6 });
  return dots.join('') + cue;
}

// A guide's tag is read on a phone: 30 px here is 10 px at 360 px wide (owner, 20 Dec). Every other post keeps 24 px, as before.
const SOURCE_TAG_PX = 24;
const GUIDE_SOURCE_TAG_PX = 30;

/** "Source: Ars Technica" as a small chip at the bottom of a fact slide. */
export function sourceTag(slide, post) {
  const names = (slide.sourceIds ?? []).map((id) => post.sources?.find((s) => s.id === id)?.publisher).filter(Boolean);
  if (!names.length) return '';
  const label = `Source: ${[...new Set(names)].join(', ')}`;
  const size = post.guide === true ? GUIDE_SOURCE_TAG_PX : SOURCE_TAG_PX;
  return chip(label.length > 48 ? `${label.slice(0, 47)}…` : label, { x: X, y: H - 196, size, bg: '#FFFFFF', fg: PAPER.soft, icon: 'newspaper', stroke: PAPER.line, weight: 700 }).svg;
}

export function shortDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
}
