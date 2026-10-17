// Image post slides, 1080×1350 (4:5, the tallest Instagram feed shape). A bold gradient cover with the product's real
// logo and one highlighted word stops the thumb; light slides with white cards and real icons are easy to read and
// worth saving (copy-paste prompts in a chat window, numbered steps, a ring for a percentage); the gradient ending
// asks for the save. Text never leaves the slide: it shrinks to fit, and what still cannot fit is reported as overflow.
import fs from 'node:fs';
import path from 'node:path';
import { svgToPngAsync } from '../media/slides.js';
import { measure, fitText } from '../media/fonts.js';
import { ffmpeg } from '../media/ffmpeg.js';
import { sha256File } from '../core/util.js';
import { accentWords } from './spec.js';
import {
  W, H, X, WIDTH, TOP, FLOOR, FLOOR_WITH_TAG, PAPER, FAMILY, esc, kindOf, defs, paperBackground, brandBackground,
  iconSvg, iconTile, iconFor, block, richBlock, markedBlock, bracketWords, chip, card, handleOf, brandSvg,
  header, footer, sourceTag, shortDate,
} from './visuals.js';
import { creatorAvatar, dataUri } from './media.js';
import { coverPlain, coverWithCreator } from './covers.js';
import { isTemplated, renderTemplateSlideSvg, templateSlides } from './templates/index.js';
import { creditChip } from './templates/frame.js';

const Y0 = TOP + 24;                                    // where a paper slide starts laying out (then centred)
const CENTRED = new Set(['point', 'list', 'steps', 'prompt', 'compare', 'stat', 'sources', 'shot', 'table']);

/** The logo of the AI model a table column or cell names (OpenAI has no logo in the set: a bot icon instead). */
function modelLogo(name) {
  const t = String(name ?? '');
  if (/claude|opus|fable|sonnet|haiku|mythos/i.test(t)) return 'claude';
  if (/gemini|argon/i.test(t)) return 'googlegemini';
  if (/llama|meta ai/i.test(t)) return 'meta';
  if (/deepseek/i.test(t)) return 'deepseek';
  if (/mistral/i.test(t)) return 'mistralai';
  if (/perplexity/i.test(t)) return 'perplexity';
  if (/copilot/i.test(t)) return 'githubcopilot';
  return null;
}
const isGpt = (name) => /\b(gpt|chatgpt|openai|astra|codex)\b/i.test(String(name ?? ''));

/** A starred-word block measured once at y=0, then drawn at its real place (cards size themselves to it). */
function marked(opts) {
  const words = accentWords(opts.text);
  const probe = markedBlock({ ...opts, words, y: 0 });
  return { height: probe.height, overflow: probe.overflow, at: (y) => markedBlock({ ...opts, words, y }) };
}
const DARK = new Set(['cover', 'cta']);
const breathe = () => new Promise((r) => setImmediate(r));

/** Icon tile + heading in one row (list, steps, sources). */
function headRow({ icon, text, k, y, maxSize = 58 }) {
  const tile = 104;
  const h = block({ text, maxSize, minSize: 40, weight: 800, color: PAPER.ink, x: X + tile + 30, maxWidth: WIDTH - tile - 30, y: 0, maxLines: 2, lh: 1.12 });
  const rowH = Math.max(tile, h.height);
  const hy = y + Math.round((rowH - h.height) / 2);
  const at = block({ text, maxSize, minSize: 40, weight: 800, color: PAPER.ink, x: X + tile + 30, maxWidth: WIDTH - tile - 30, y: hy, maxLines: 2, lh: 1.12 });
  return { svg: iconTile(icon, { x: X, y: y + Math.round((rowH - tile) / 2), size: tile, bg: k.tint, color: k.base }) + at.svg, height: rowH, overflow: at.overflow };
}

// ---- one drawing function per slide type: (slide, ctx) → { svg, top, bottom, overflow[], fixed? } ----
const DRAW = {
  cover(slide, ctx) {
    return ctx.creator?.onCover ? coverWithCreator(slide, ctx) : coverPlain(slide, ctx);
  },

  point(slide, { post }) {
    const k = kindOf(post);
    // Points are numbered among themselves (01, 02…) and only when there is a series: a lone "04" reads as a mistake.
    const points = (post.slides ?? []).filter((s) => s.type === 'point');
    const n = points.length >= 2 ? points.indexOf(slide) + 1 : 0;
    const icon = slide.icon ?? iconFor(slide.heading, null) ?? iconFor(slide.body, 'lightbulb');
    const tile = 132;
    const cardY = Y0 + tile / 2;
    const pad = 56;
    const headY = cardY + tile / 2 + 44;
    const heading = block({ text: slide.heading, maxSize: 76, minSize: 44, weight: 800, color: PAPER.ink, x: X + pad, maxWidth: WIDTH - 2 * pad, y: headY, maxLines: 3, lh: 1.12 });
    const bodyY = headY + heading.height + 30;
    const body = marked({ text: slide.body, maxSize: 54, minSize: 31, weight: 400, color: PAPER.soft, x: X + pad, maxWidth: WIDTH - 2 * pad, maxLines: 10, lh: 1.4 }).at(bodyY);
    const cardH = bodyY - cardY + body.height + 60;
    const num = n ? `<text class="pnum" font-family="${FAMILY}" font-size="76" font-weight="800" fill="url(#accentGrad)" x="${W - X - pad}" y="${cardY + 96}" text-anchor="end">${String(n).padStart(2, '0')}</text>` : '';
    return {
      svg: card({ y: cardY, h: cardH }) + iconTile(icon, { x: X + pad, y: Y0, size: tile, bg: k.tint, color: k.base, shadow: true }) + num + heading.svg + body.svg,
      fixed: sourceTag(slide, post), top: Y0, bottom: cardY + cardH,
      overflow: [heading.overflow && 'heading', body.overflow && 'text'].filter(Boolean),
    };
  },

  list(slide, { post }) {
    const k = kindOf(post);
    const head = headRow({ icon: slide.icon ?? iconFor(slide.heading, 'list-checks'), text: slide.heading, k, y: Y0 });
    let y = Y0 + head.height + 40;
    const parts = [head.svg];
    const overflow = head.overflow ? ['heading'] : [];
    slide.items.forEach((item, i) => {
      const tile = 84;
      const tx = X + 30 + tile + 28;
      const m = marked({ text: item, maxSize: 44, minSize: 30, weight: 600, color: PAPER.ink, x: tx, maxWidth: WIDTH - (tx - X) - 34, maxLines: 3, lh: 1.3 });
      const cardH = Math.max(tile, m.height) + 56;
      const t = m.at(y + Math.round((cardH - m.height) / 2));
      const icon = slide.icons?.[i] ?? iconFor(item, 'circle-check');
      parts.push(card({ y, h: cardH, rx: 30 }), iconTile(icon, { x: X + 30, y: y + Math.round((cardH - tile) / 2), size: tile, bg: k.tint, color: k.base, rx: 24 }), t.svg);
      if (t.overflow) overflow.push('list item');
      y += cardH + 22;
    });
    return { svg: parts.join(''), fixed: sourceTag(slide, post), top: Y0, bottom: y - 22, overflow };
  },

  steps(slide, { post }) {
    const k = kindOf(post);
    const head = headRow({ icon: slide.icon ?? iconFor(slide.heading, 'list-checks'), text: slide.heading, k, y: Y0 });
    let y = Y0 + head.height + 44;
    const cards = [];
    const overflow = head.overflow ? ['heading'] : [];
    const d = 76;
    slide.steps.forEach((step, i) => {
      const cx = X + 34 + 30 + d + 26;
      const m = marked({ text: step, maxSize: 44, minSize: 30, weight: 600, color: PAPER.ink, x: cx, maxWidth: WIDTH - (cx - X) - 34, maxLines: 3, lh: 1.3 });
      const cardH = Math.max(d, m.height) + 52;
      const t = m.at(y + Math.round((cardH - m.height) / 2));
      const cy = y + cardH / 2;
      cards.push(card({ y, h: cardH, rx: 30 }),
        `<circle cx="${X + 34 + d / 2}" cy="${cy}" r="${d / 2}" fill="url(#accentGrad)"/>`,
        `<text font-family="${FAMILY}" font-size="36" font-weight="800" fill="#FFFFFF" x="${X + 34 + d / 2}" y="${Math.round(cy + 13)}" text-anchor="middle">${i + 1}</text>`, t.svg);
      if (t.overflow) overflow.push('step');
      y += cardH + 22;
    });
    return { svg: head.svg + cards.join(''), top: Y0, bottom: y - 22, overflow };
  },

  prompt(slide, { post }) {
    const k = kindOf(post);
    const label = chip(slide.label, { x: X, y: Y0, size: 28, bg: k.tint, fg: k.base, icon: slide.icon ?? 'sparkles' });
    const winY = Y0 + label.height + 30;
    const bar = 80;
    const bubX = X + 36;
    const bubW = WIDTH - 72;
    const textX = bubX + 34;
    const words = bracketWords(slide.prompt);
    const opts = { words, maxSize: 40, minSize: 28, weight: 600, color: PAPER.ink, hlColor: '#5B3FE0', maxWidth: bubW - 68, maxLines: 11, lh: 1.4, step: 2 };
    const t0 = richBlock({ ...opts, x: textX, y: 0 });
    const bubY = winY + bar + 30;
    const bubH = t0.height + 64;
    const t = richBlock({ ...opts, x: textX, y: bubY + 32 });
    const winH = bar + 30 + bubH + 36;
    const copy = chip('Copy', { x: W - X - 28, y: winY + 18, size: 22, bg: '#EEE9FF', fg: '#5B3FE0', icon: 'copy', anchor: 'end' });
    const window = card({ y: winY, h: winH, rx: 34 }) +
      ['#FF5F57', '#FEBC2E', '#28C840'].map((c, i) => `<circle cx="${X + 42 + i * 30}" cy="${winY + bar / 2}" r="9" fill="${c}"/>`).join('') +
      `<text font-family="${FAMILY}" font-size="24" font-weight="700" fill="${PAPER.winTitle}" x="${X + 150}" y="${winY + bar / 2 + 8}">AI Chat · Prompt</text>` +
      copy.svg + `<line x1="${X}" y1="${winY + bar}" x2="${X + WIDTH}" y2="${winY + bar}" stroke="${PAPER.line}" stroke-width="2"/>` +
      `<rect x="${bubX}" y="${bubY}" width="${bubW}" height="${bubH}" rx="28" fill="#F1EDFF"/>`;
    let bottom = winY + winH;
    let note = '';
    let noteOverflow = false;
    if (slide.note) {
      const nb = block({ text: slide.note, maxSize: 30, minSize: 26, weight: 600, color: PAPER.soft, x: X + 50, maxWidth: WIDTH - 50, y: bottom + 30, maxLines: 2, lh: 1.3 });
      note = iconSvg('lightbulb', { x: X, y: bottom + 28, size: 36, color: '#B45309', stroke: 2.2 }) + nb.svg;
      noteOverflow = nb.overflow;
      bottom += 30 + nb.height;
    }
    return { svg: label.svg + window + t.svg + note, top: Y0, bottom, overflow: [t.overflow && 'prompt', noteOverflow && 'note'].filter(Boolean) };
  },

  stat(slide, { post }) {
    const k = kindOf(post);
    const pct = /^(\d{1,3}(?:\.\d+)?)\s?%$/.exec(String(slide.value).trim());
    const overflow = [];
    if (pct && Number(pct[1]) <= 100) {
      const r = 200;
      const cx = W / 2;
      const cy = Y0 + r + 30;
      const len = 2 * Math.PI * r;
      const v = fitText(slide.value, { maxSize: 150, minSize: 90, weight: 800, maxWidth: 2 * r - 110, maxLines: 1 });
      const ring = `<circle cx="${cx}" cy="${cy}" r="${r + 34}" fill="#FFFFFF" filter="url(#shadow)"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${PAPER.line}" stroke-width="42"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="url(#accentGrad)" stroke-width="42" stroke-linecap="round" stroke-dasharray="${Math.round((len * Number(pct[1])) / 100)} ${Math.round(len)}" transform="rotate(-90 ${cx} ${cy})"/>` +
        `<text font-family="${FAMILY}" font-size="${v.size}" font-weight="800" fill="${PAPER.ink}" x="${cx}" y="${Math.round(cy + v.size * 0.36)}" text-anchor="middle">${esc(v.lines[0] ?? slide.value)}</text>`;
      const label = marked({ text: slide.label, maxSize: 46, minSize: 30, weight: 600, color: PAPER.ink, x: cx, maxWidth: WIDTH - 60, maxLines: 4, anchor: 'middle', lh: 1.3 }).at(cy + r + 34 + 50);
      if (v.overflow) overflow.push('number');
      if (label.overflow) overflow.push('label');
      return { svg: ring + label.svg, fixed: sourceTag(slide, post), top: Y0 - 4, bottom: cy + r + 34 + 50 + label.height, overflow };
    }
    const icon = slide.icon ?? iconFor(slide.label, 'chart-column');
    const v = fitText(slide.value, { maxSize: 210, minSize: 100, weight: 800, maxWidth: WIDTH - 120, maxLines: 1 });
    const tile = 120;
    const vy = Y0 + tile + 40 + Math.round(v.size * 0.8);
    const label = marked({ text: slide.label, maxSize: 46, minSize: 30, weight: 600, color: PAPER.soft, x: W / 2, maxWidth: WIDTH - 120, maxLines: 4, anchor: 'middle', lh: 1.3 }).at(vy + 44);
    const cardH = vy + 44 + label.height + 60 - Y0 - tile / 2;
    if (v.overflow) overflow.push('number');
    if (label.overflow) overflow.push('label');
    return {
      svg: card({ y: Y0 + tile / 2, h: cardH }) + iconTile(icon, { x: W / 2 - tile / 2, y: Y0, size: tile, bg: k.tint, color: k.base, shadow: true }) +
        `<text font-family="${FAMILY}" font-size="${v.size}" font-weight="800" fill="url(#accentGrad)" x="${W / 2}" y="${vy}" text-anchor="middle">${esc(v.lines[0] ?? slide.value)}</text>` + label.svg,
      fixed: sourceTag(slide, post), top: Y0, bottom: Y0 + tile / 2 + cardH, overflow,
    };
  },

  compare(slide) {
    let y = Y0;
    const parts = [];
    const overflow = [];
    if (slide.heading) {
      const h = block({ text: slide.heading, maxSize: 58, minSize: 42, weight: 800, color: PAPER.ink, y, maxLines: 2, lh: 1.14 });
      parts.push(h.svg);
      if (h.overflow) overflow.push('heading');
      y += h.height + 40;
    }
    const box = (labelText, body, tone, border, icon, weight) => {
      const pad = 40;
      const lab = block({ text: labelText.toUpperCase(), maxSize: 26, minSize: 22, weight: 800, color: tone, x: X + pad + 60, maxWidth: WIDTH - 2 * pad - 60, y: y + pad + 6, maxLines: 1 });
      const t = marked({ text: body, maxSize: 46, minSize: 30, weight, color: PAPER.ink, x: X + pad, maxWidth: WIDTH - 2 * pad, maxLines: 4, lh: 1.32 }).at(y + pad + 64);
      const hgt = pad + 64 + t.height + pad;
      parts.push(card({ y, h: hgt, rx: 32, stroke: border }), iconSvg(icon, { x: X + pad, y: y + pad - 4, size: 46, color: tone, stroke: 2.4 }), lab.svg, t.svg);
      if (t.overflow) overflow.push(labelText);
      y += hgt;
    };
    box(slide.beforeLabel ?? 'Pehle', slide.before, PAPER.danger, '#F6C9CA', 'circle-x', 600);
    parts.push(`<circle cx="${W / 2}" cy="${y + 46}" r="34" fill="#7C5CFF"/>`, iconSvg('arrow-down', { x: W / 2 - 18, y: y + 28, size: 36, color: '#FFFFFF', stroke: 2.8 }));
    y += 92;
    box(slide.afterLabel ?? 'AI ke saath', slide.after, PAPER.success, '#BDE7CC', 'circle-check', 700);
    return { svg: parts.join(''), top: Y0, bottom: y, overflow };
  },

  // A comparison table: model logos over the columns, zebra rows, *starred* cells on the marker, a note below.
  table(slide, { post }) {
    const k = kindOf(post);
    const head = headRow({ icon: slide.icon ?? 'table', text: slide.heading, k, y: Y0, maxSize: 54 });
    const top = Y0 + head.height + 30;
    const n = slide.columns.length;
    const pad = 22;
    const inner = WIDTH - 2 * pad;
    const wide = n >= 3;
    const colW = wide ? Math.floor((inner - 190) / n) : n === 2 ? 290 : 330;
    const labelW = inner - n * colW;
    const x0 = X + pad;
    const colX = (j) => x0 + labelW + j * colW;
    const overflow = head.overflow ? ['heading'] : [];
    const marks = slide.columns.map((c) => ({ logo: modelLogo(c), bot: isGpt(c) }));
    const withLogos = marks.some((m) => m.logo || m.bot);
    const nameY = top + (withLogos ? 70 : 20);
    const nameOpts = (c, j) => ({ text: c, maxSize: 30, minSize: 20, weight: 800, color: PAPER.ink, x: colX(j) + colW / 2, maxWidth: colW - 10, maxLines: 2, anchor: 'middle', lh: 1.1 });
    // The header grows with the longest column name (two lines for "Gemini 4 Argon").
    const headH = nameY - top + Math.max(...slide.columns.map((c, j) => block({ ...nameOpts(c, j), y: 0 }).height)) + 18;
    const parts = [];
    slide.columns.forEach((c, j) => {
      const cx = colX(j) + colW / 2;
      const m = marks[j];
      if (m.logo) parts.push(brandSvg(m.logo, { x: cx - 22, y: top + 16, size: 44 }));
      else if (m.bot) parts.push(iconSvg('bot', { x: cx - 22, y: top + 16, size: 44, color: PAPER.soft, stroke: 2 }));
      const t = block({ ...nameOpts(c, j), y: nameY });
      parts.push(t.svg);
      if (t.overflow) overflow.push('column name');
    });
    parts.push(`<line x1="${X + 14}" y1="${top + headH}" x2="${X + WIDTH - 14}" y2="${top + headH}" stroke="${PAPER.line}" stroke-width="2"/>`);
    let y = top + headH + 8;
    slide.rows.forEach((r, i) => {
      const labelSize = wide ? 30 : 32;
      const label = block({ text: r.label, maxSize: labelSize, minSize: 20, weight: 700, color: PAPER.soft, x: x0 + 8, maxWidth: labelW - 18, maxLines: 2, lh: 1.15, y: 0 });
      const cells = r.cells.map((cell, j) => {
        const logo = wide ? null : modelLogo(cell);
        const bot = !wide && !logo && isGpt(cell);
        const indent = logo || bot ? 52 : 14;
        const opts = { words: accentWords(cell), maxSize: wide ? 36 : 34, minSize: 20, weight: 800, color: PAPER.ink, hlColor: PAPER.ink, hlBg: PAPER.marker, maxWidth: colW - indent - 12, maxLines: 2, lh: 1.12, step: 2, anchor: wide ? 'middle' : 'start', x: wide ? colX(j) + colW / 2 : colX(j) + indent };
        return { opts, logo, bot, j, h: richBlock({ ...opts, y: 0 }).height };
      });
      // Few rows: taller rows, so the table fills the slide instead of floating in it.
      const rowPad = slide.rows.length <= 4 ? 64 : 38;
      const rowH = Math.max(label.height, ...cells.map((c) => c.h)) + rowPad;
      if (i % 2 === 0) parts.push(`<rect x="${X + 12}" y="${y}" width="${WIDTH - 24}" height="${rowH}" rx="16" fill="${PAPER.bg}"/>`);
      const lb = block({ text: r.label, maxSize: labelSize, minSize: 20, weight: 700, color: PAPER.soft, x: x0 + 8, maxWidth: labelW - 18, maxLines: 2, lh: 1.15, y: y + (rowH - label.height) / 2 });
      parts.push(lb.svg);
      if (lb.overflow) overflow.push('row label');
      for (const c of cells) {
        const cy = y + (rowH - c.h) / 2;
        if (c.logo) parts.push(brandSvg(c.logo, { x: colX(c.j) + 10, y: y + rowH / 2 - 18, size: 36 }));
        else if (c.bot) parts.push(iconSvg('bot', { x: colX(c.j) + 10, y: y + rowH / 2 - 18, size: 36, color: PAPER.soft, stroke: 2 }));
        const t = richBlock({ ...c.opts, y: cy });
        parts.push(t.svg);
        if (t.overflow) overflow.push('cell');
      }
      y += rowH + 6;
    });
    const cardH = y - top + 10;
    let bottom = top + cardH;
    let note = '';
    if (slide.note) {
      const nb = marked({ text: slide.note, maxSize: 28, minSize: 22, weight: 600, color: PAPER.soft, x: X + 6, maxWidth: WIDTH - 12, maxLines: 2, lh: 1.3 }).at(bottom + 24);
      note = nb.svg;
      if (nb.overflow) overflow.push('note');
      bottom += 24 + nb.height;
    }
    return { svg: head.svg + card({ y: top, h: cardH, rx: 30 }) + parts.join('') + note, fixed: sourceTag(slide, post), top: Y0, bottom, overflow };
  },

  // His real screenshot: in a phone frame when tall, in a browser window when wide; heading above, caption below.
  shot(slide, { post, shots }) {
    const k = kindOf(post);
    const img = shots?.[slide.assetId];
    let y = Y0;
    const parts = [];
    const overflow = [];
    if (slide.heading) {
      const head = headRow({ icon: 'camera', text: slide.heading, k, y, maxSize: 54 });
      parts.push(head.svg);
      if (head.overflow) overflow.push('heading');
      y += head.height + 36;
    }
    const cap = slide.caption ? marked({ text: slide.caption, maxSize: 38, minSize: 28, weight: 600, color: PAPER.soft, x: W / 2, maxWidth: WIDTH - 40, maxLines: 2, anchor: 'middle', lh: 1.3 }) : null;
    const room = FLOOR - y - (cap ? cap.height + 36 : 0);
    if (!img) return { svg: parts.join(''), top: Y0, bottom: y, overflow: [...overflow, 'screenshot missing'] };
    const uri = img.uri ?? dataUri(img.file, img.mime);
    let device;
    let devH;
    let devRight;
    if (img.height / img.width >= 1.2) {
      const bezel = 16;
      const sc = Math.min((600 - 2 * bezel) / img.width, (room - 2 * bezel) / img.height);
      const sw = Math.round(img.width * sc);
      const sh = Math.round(img.height * sc);
      const fx = Math.round(W / 2 - sw / 2 - bezel);
      devH = sh + 2 * bezel;
      devRight = fx + sw + bezel;
      device = `<rect x="${fx}" y="${y}" width="${sw + 2 * bezel}" height="${devH}" rx="58" fill="#0F0D1A" filter="url(#shadow)"/>` +
        `<clipPath id="screen"><rect x="${fx + bezel}" y="${y + bezel}" width="${sw}" height="${sh}" rx="44"/></clipPath>` +
        `<image href="${uri}" x="${fx + bezel}" y="${y + bezel}" width="${sw}" height="${sh}" clip-path="url(#screen)" preserveAspectRatio="none"/>`;
    } else {
      const bar = 54;
      const sc = Math.min(WIDTH / img.width, (room - bar) / img.height);
      const sw = Math.round(img.width * sc);
      const sh = Math.round(img.height * sc);
      const fx = Math.round(W / 2 - sw / 2);
      devH = bar + sh;
      devRight = fx + sw;
      device = `<rect x="${fx}" y="${y}" width="${sw}" height="${devH}" rx="26" fill="#FFFFFF" filter="url(#shadow)"/>` +
        ['#FF5F57', '#FEBC2E', '#28C840'].map((c, i) => `<circle cx="${fx + 30 + i * 26}" cy="${y + bar / 2}" r="8" fill="${c}"/>`).join('') +
        `<clipPath id="screen"><rect x="${fx}" y="${y + bar}" width="${sw}" height="${sh}" rx="0"/></clipPath>` +
        `<image href="${uri}" x="${fx}" y="${y + bar}" width="${sw}" height="${sh}" clip-path="url(#screen)" preserveAspectRatio="none"/>`;
    }
    parts.push(device);
    // a real photo shows its credit on the picture, as its licence asks
    if (slide.credit) parts.push(creditChip(slide.credit, { right: devRight - 16, bottom: y + devH - 22 }));
    let bottom = y + devH;
    if (cap) {
      const c = cap.at(bottom + 36);
      parts.push(c.svg);
      if (c.overflow) overflow.push('caption');
      bottom += 36 + c.height;
    }
    if (!img.photo && !img.privacyChecked) overflow.push('screenshot not checked for personal details');
    if (img.photo && !slide.credit) overflow.push('photo has no credit line');
    return { svg: parts.join(''), top: Y0, bottom, overflow };
  },

  sources(slide, { post, settings }) {
    const k = kindOf(post);
    const head = headRow({ icon: 'newspaper', text: 'Sources', k, y: Y0, maxSize: 60 });
    let y = Y0 + head.height + 40;
    const parts = [head.svg];
    const overflow = [];
    const list = post.sources ?? [];
    // Many sources: smaller cards (and one title line from 7 on) so all of them fit; up to 10.
    const size = list.length > 8 ? 'ultra' : list.length > 6 ? 'tight' : list.length > 4 ? 'compact' : 'normal';
    const L = {
      normal: { pad: 40, top: 54, t: [36, 28], lines: 3, pub: 30, gap: 22, rx: 30 },
      compact: { pad: 26, top: 40, t: [26, 22], lines: 2, pub: 24, gap: 14, rx: 22 },
      tight: { pad: 14, top: 30, t: [24, 20], lines: 1, pub: 23, gap: 8, rx: 18 },
      ultra: { pad: 10, top: 26, t: [22, 18], lines: 1, pub: 21, gap: 6, rx: 14 },
    }[size];
    for (const s of list) {
      const title = block({ text: s.title, maxSize: L.t[0], minSize: L.t[1], weight: 400, color: PAPER.ink, x: X + L.pad, maxWidth: WIDTH - 2 * L.pad, y: y + L.pad + L.top, maxLines: L.lines, lh: 1.25 });
      const hgt = L.pad + L.top + title.height + L.pad;
      parts.push(card({ y, h: hgt, rx: L.rx }),
        `<text font-family="${FAMILY}" font-size="${L.pub}" font-weight="800" fill="#5B3FE0" x="${X + L.pad}" y="${y + L.pad + L.pub - 2}">${esc(s.publisher)}<tspan fill="${PAPER.muted}" font-weight="600">${s.publishedAt ? ` · ${esc(shortDate(s.publishedAt))}` : ''}</tspan></text>`,
        title.svg);
      // A long title cut to one line is fine on a tight list (the caption names the sources too).
      if (title.overflow && size !== 'tight' && size !== 'ultra') overflow.push('source title');
      y += hgt + L.gap;
    }
    y += 22 - L.gap;                                    // bottom below = the last card's bottom edge
    const note = settings.imagePosts?.aiNote === false ? 'Har baat in sources se check ki gayi' : 'AI ki madad se likha · sources check kiye';
    const fixed = iconSvg('sparkles', { x: X, y: H - 200, size: 34, color: '#7C5CFF', stroke: 2.2 }) +
      `<text font-family="${FAMILY}" font-size="26" font-weight="700" fill="${PAPER.soft}" x="${X + 46}" y="${H - 174}">${esc(note)}</text>`;
    return { svg: parts.join(''), fixed, top: Y0, bottom: y - 22, overflow };
  },

  cta(slide, { settings }) {
    const cx = W / 2;
    const barW = 780;
    const barX = cx - barW / 2;
    const barY = TOP + 70;
    const actions = ['heart', 'message-circle', 'send'].map((n, i) => iconSvg(n, { x: barX + 56 + i * 112, y: barY + 46, size: 64, color: '#FFFFFF', stroke: 2 })).join('');
    const save = `<circle cx="${barX + barW - 98}" cy="${barY + 78}" r="62" fill="${PAPER.marker}"/>` +
      iconSvg('bookmark', { x: barX + barW - 98 - 34, y: barY + 44, size: 68, color: PAPER.ink, stroke: 2, fill: PAPER.ink });
    const bar = `<rect x="${barX}" y="${barY}" width="${barW}" height="156" rx="44" fill="#FFFFFF" fill-opacity="0.12" stroke="#FFFFFF" stroke-opacity="0.3" stroke-width="3"/>` + actions + save;
    const headY = barY + 156 + 80;
    const head = block({ text: slide.headline, maxSize: 80, minSize: 52, weight: 800, color: '#FFFFFF', x: cx, y: headY, maxLines: 3, anchor: 'middle', lh: 1.14 });
    const sub = slide.sub ? block({ text: slide.sub, maxSize: 40, minSize: 30, weight: 400, color: '#FFFFFF', opacity: 0.86, x: cx, y: headY + head.height + 30, maxWidth: WIDTH - 40, maxLines: 3, anchor: 'middle', lh: 1.3 }) : null;
    const followY = headY + head.height + 30 + (sub ? sub.height + 56 : 26);
    const follow = chip(`Follow ${handleOf(settings)}`, { x: cx, y: followY, size: 32, bg: '#FFFFFF', fg: PAPER.ink, icon: 'user-plus', anchor: 'middle' });
    // "Made with AI" on the picture itself, unless he has turned the note off (Post settings).
    const ai = 'AI ki madad se banaya';
    const aiW = measure(ai, 26, 700) + 46;
    const fixed = settings.imagePosts?.aiNote === false ? '' : iconSvg('sparkles', { x: Math.round(cx - aiW / 2), y: H - 204, size: 32, color: '#FFFFFF', stroke: 2.2 }).replace('<g ', '<g opacity="0.8" ') +
      `<text font-family="${FAMILY}" font-size="26" font-weight="700" fill="#FFFFFF" fill-opacity="0.8" x="${Math.round(cx - aiW / 2 + 46)}" y="${H - 178}">${ai}</text>`;
    const bottom = followY + follow.height;
    return { svg: bar + head.svg + (sub?.svg ?? '') + follow.svg, fixed, top: barY, bottom, overflow: [head.overflow && 'headline', sub?.overflow && 'subtitle', follow.width > WIDTH && 'follow button'].filter(Boolean) };
  },
};

/**
 * The slides as drawn: a news post gets a sources slide just before its call to action. A post in a template is drawn
 * by its template (its sources sit on its slides; its call to action may be a bar on the last slide).
 */
export function slidesForPost(post) {
  if (isTemplated(post)) return templateSlides(post);
  const slides = [...post.slides];
  if (post.kind === 'news' && (post.sources ?? []).length) slides.splice(slides.length - 1, 0, { type: 'sources' });
  return slides;
}

/**
 * One slide as SVG. `index` is 0-based in the drawn order (slidesForPost); returns overflow messages.
 * extras: { creator (media.creatorFor), avatar (media.creatorAvatar), shots (media.shotsFor) }, all optional.
 */
export function renderSlideSvg({ slide, post, settings, index, total, creator = null, avatar = null, shots = {} }) {
  if (isTemplated(post)) return renderTemplateSlideSvg({ slide, post, settings, index, total, creator, avatar, shots });
  const colors = settings.brand.colors;
  const draw = DRAW[slide.type];
  if (!draw) throw new Error(`Unknown image post slide type ${slide.type}`);
  const dark = DARK.has(slide.type);
  const res = draw(slide, { colors, post, settings, index, total, creator, shots });
  const overflow = [...res.overflow];
  const floor = res.fixed ? FLOOR_WITH_TAG : FLOOR;
  if (res.bottom > floor) overflow.push('content taller than the slide');
  let body = res.svg;
  if (CENTRED.has(slide.type) && res.bottom < floor) {
    // Short content sits a little above the middle of the free space, not glued to the top.
    const dy = Math.round(Math.max(0, (floor - res.bottom) * 0.45));
    if (dy > 0) body = `<g transform="translate(0 ${dy})">${res.svg}</g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(colors)}` +
    `${dark ? brandBackground() : paperBackground()}${header({ settings, post, dark, showKind: !dark, avatar })}${body}${res.fixed ?? ''}` +
    `${footer({ index, total, dark, cue: slide.type !== 'cover' })}</svg>`;
  return { svg, overflow };
}

/**
 * Draw every slide into `dir` (a new folder per render): 01.png… for preview and download, 01.jpg… (what
 * Instagram fetches; JPEG, well under its 8 MB limit). Each file's sha256 binds the approval to these exact pictures.
 */
export async function renderImagePost({ post, settings, dir, creator = null, shots = {} }) {
  fs.mkdirSync(dir, { recursive: true });
  const slides = slidesForPost(post);
  const files = [];
  const issues = [];
  // His photo and the post's pictures are read and encoded once per post (several slides may show them).
  const me = creator ? { ...creator, uri: dataUri(creator.file, creator.mime) } : null;
  const avatar = me ? await creatorAvatar(me, settings.brand.colors) : null;
  const pics = Object.fromEntries(Object.entries(shots).map(([id, s]) => [id, { ...s, uri: s.uri ?? dataUri(s.file, s.mime) }]));
  for (let i = 0; i < slides.length; i += 1) {
    const { svg, overflow } = renderSlideSvg({ slide: slides[i], post, settings, index: i, total: slides.length, creator: me, avatar, shots: pics });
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
