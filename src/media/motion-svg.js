// The drawings of motion cards (motion-cards.js times them): each type is an SVG of the whole frame
// at time t, its items coming in at their own times. Sizes follow the content area (`u` = one unit
// of a 940×1000 design), so a card fits the clip half of a split point as well as the full frame.
// Every colour comes from the style kit (card-style.js): panels in style.panel, text in style.ink /
// style.inkSoft, accents in style.accent, danger in style.danger, headings in style.onBackdrop.
// AMBER is kept locally as the "missing / was not there" indicator — a semantic distinct from danger.
import { measure } from './fonts.js';
import { escXml } from './slides.js';
import { ICONS } from '../imageposts/icons.js';
import { badgeSvg, tagSvg } from './card-style.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeOut = (x) => 1 - (1 - x) ** 3;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeBack = (x) => {
  const c1 = 1.70158;
  return 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};
const prog = (t, t0, d) => clamp((t - t0) / d);
/** A little swell as something lands (1 outside its moment). */
const bump = (t, t0, d = 0.35) => (t0 === null || t < t0 || t > t0 + d ? 1 : 1 + 0.16 * Math.sin((Math.PI * (t - t0)) / d));
const n2 = (v) => Math.round(v * 100) / 100;
// "Missing" items use amber — a semantic distinct from danger (banned) and good (ok). AMBER (amber-600) is for lines and
// marks (3.2:1 on a white panel); amber words are AMBER_INK (amber-800) on AMBER_TINT (6.5:1).
const AMBER = '#D97706';
const AMBER_INK = '#92400E';
const AMBER_TINT = '#FFF4D6';

/** The size (≤ size, ≥ min) that fits `text` in maxW; `fits` is false when even `min` is too wide. */
export function fitSize(text, maxW, size, min, weight = 800) {
  const w = measure(text, size, weight);
  if (w <= maxW) return { size, fits: true };
  const s = Math.max(min, Math.floor((size * maxW) / w));
  return { size: s, fits: measure(text, s, weight) <= maxW };
}

/** Greedy lines of `text` within maxW at size (at most maxLines; the last one keeps the rest). */
export function wrapWords(text, maxW, size, weight = 800, maxLines = 3) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && measure(next, size, weight) > maxW && lines.length < maxLines - 1) {
      lines.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The backdrop at time t: delegates to the style's animated paper so it is never perfectly still
 * (re-rasterised every 0.25 s in motion-cards.js). `seed` lets Neo-Pop rotate through its four
 * papers across scenes of a video — pass the card's index; Blue and Pink ignore it.
 */
export function backgroundSvg(style, W, H, t, seed = 0, opts = {}) {
  return style.backdrop(W, H, t, seed, opts);
}

/** The gradients the cards use (timeline fill, agent, coloured glows): all from the style kit. */
export function defsSvg(style) {
  return `<defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${style.accent}"/><stop offset="1" stop-color="${style.accent2}"/></linearGradient>`
    + `<linearGradient id="agent" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${style.accent}"/><stop offset="1" stop-color="${style.accent2}"/></linearGradient>`
    + `<radialGradient id="glowA"><stop offset="0" stop-color="${style.accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${style.accent}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="glowP"><stop offset="0" stop-color="${style.accent2}" stop-opacity="0.45"/><stop offset="1" stop-color="${style.accent2}" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="glowR"><stop offset="0" stop-color="${style.danger}" stop-opacity="0.4"/><stop offset="1" stop-color="${style.danger}" stop-opacity="0"/></radialGradient></defs>`;
}

/**
 * The source chip (motion cards and page clips): a white pill with the style's accent edge, "SOURCE" in white on an
 * accent cap, the source in style.ink. The cap's width counts the label's letter spacing (else its last letter falls
 * off the cap, white on white: 24 Oct, "SOURC").
 */
export function chipSvgMotion(style, text, sf) {
  const cap = 'SOURCE';
  const capSize = 17 * sf;
  const spacing = 2 * sf;
  const capX = 14 * sf;
  const capW = Math.ceil(capX + measure(cap, capSize, 800) + spacing * cap.length + 12 * sf);
  const size = 25 * sf;
  const w = Math.ceil(capW + 14 * sf + measure(text, size, 700) + 22 * sf);
  const h = Math.ceil(50 * sf);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`
      + `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${n2(h / 2)}" fill="${style.panel}" stroke="${style.accent}" stroke-width="${n2(2.5 * sf)}"/>`
      + `<rect x="0.5" y="0.5" width="${n2(capW)}" height="${h - 1}" rx="${n2(h / 2)}" fill="${style.accent}"/>`
      + `<text x="${n2(capX)}" y="${n2(h / 2 + capSize * 0.36)}" font-family="Inter" font-weight="800" font-size="${n2(capSize)}" letter-spacing="${n2(spacing)}" fill="#ffffff">${escXml(cap)}</text>`
      + `<text x="${n2(capW + 14 * sf)}" y="${n2(h / 2 + size * 0.36)}" font-family="Inter" font-weight="700" font-size="${n2(size)}" fill="${style.ink}">${escXml(text)}</text></svg>`,
    w,
    h,
  };
}

// SVG text element; all callers must pass fill explicitly (never rely on the default white).
const svgText = (x, y, s, { size, weight = 800, fill, anchor = 'start', opacity = 1, spacing = 0 }) => `<text x="${n2(x)}" y="${n2(y)}" font-family="Inter" font-weight="${weight}" font-size="${n2(size)}" fill="${fill}" text-anchor="${anchor}"${opacity < 1 ? ` fill-opacity="${n2(opacity)}"` : ''}${spacing ? ` letter-spacing="${n2(spacing)}"` : ''}>${escXml(s)}</text>`;
const group = (inner, { opacity = 1, tx = 0, ty = 0, scale = 1, cx = 0, cy = 0 } = {}) => {
  if (opacity <= 0.001) return '';
  const tr = `translate(${n2(tx + cx)} ${n2(ty + cy)}) scale(${n2(scale)}) translate(${n2(-cx)} ${n2(-cy)})`;
  return `<g transform="${tr}"${opacity < 1 ? ` opacity="${n2(opacity)}"` : ''}>${inner}</g>`;
};
/** A stroke drawn to `part` (0–1) of its length, as a mark draws itself. */
const strokeTo = (x1, y1, x2, y2, part, color, width) => (part <= 0 ? '' : `<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(lerp(x1, x2, part))}" y2="${n2(lerp(y1, y2, part))}" stroke="${color}" stroke-width="${n2(width)}" stroke-linecap="round"/>`);
const icon = (name, x, y, size, color, stroke = 2) => (ICONS[name] ? `<g transform="translate(${n2(x)} ${n2(y)}) scale(${n2(size / 24)})" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>` : '');

/**
 * Wraps an element in Pink Vivid's heading soft-shadow filter (cs-tshadow, from styleDefs).
 * A no-op for Blue & White and Neo-Pop (style.headingFilter is null).
 */
const withHeadingFilter = (style, inner) => (style.headingFilter ? `<g filter="${style.headingFilter}">${inner}</g>` : inner);

/**
 * A big statement: everything on one white panel centred in the area — kicker (accent, uppercase)
 * above the value, sub below. Panel and value are 1.6–2× larger than the old design.
 */
export function bigSvg(card, a, t, notes) {
  const { area, u, style, spec } = card;
  const cx = area.x + area.w / 2;
  // Value: 1.6–2× the previous 150 px, capped so it fits the area.
  const vSize = Math.max(200 * u, Math.min(area.h * 0.42, 280 * u));
  const value = fitSize(spec.value, area.w * 0.88, vSize, 80 * u, 800);
  if (!value.fits) notes.add('the big text is too long for the frame');
  const kSize = spec.kicker ? Math.max(40 * u, value.size * 0.18) : 0;
  const sub = spec.sub ? fitSize(spec.sub, area.w * 0.88, Math.max(44 * u, value.size * 0.24), 36 * u, 700) : null;

  // Everything goes on one panel: kicker (if any) → value → sub, centred in the area.
  const panelPad = 28 * u;
  const kickerSlot = kSize ? kSize + 14 * u : 0;
  const panelInnerH = kickerSlot + value.size + (sub ? 14 * u + sub.size : 0);
  const panelH = panelInnerH + 2 * panelPad;
  const panelW = area.w * 0.94;
  const panelX = area.x + (area.w - panelW) / 2;
  const panelY = area.y + Math.max(0, (area.h - panelH) / 2);

  const at = a.at;
  const kv = prog(t, at, 0.5);
  const float = Math.sin(t * 1.3) * 3 * u;

  let panelInner = '';
  if (spec.kicker) {
    panelInner += svgText(cx, panelY + panelPad + kSize * 0.85, spec.kicker.toUpperCase(), { size: kSize, weight: 800, fill: style.accent, anchor: 'middle', spacing: 7 * u });
  }
  const valY = panelY + panelPad + kickerSlot + value.size * 0.85;
  panelInner += svgText(cx, valY, spec.value, { size: value.size, fill: style.accent, anchor: 'middle', spacing: -2 * u });
  if (sub) {
    panelInner += svgText(cx, valY + value.size * 0.15 + 14 * u + sub.size * 0.8, spec.sub, { size: sub.size, weight: 700, fill: style.inkSoft, anchor: 'middle' });
  }
  return group(
    style.panelSvg({ x: panelX, y: panelY, w: panelW, h: panelH, u }) + panelInner,
    { opacity: clamp(kv * 3), scale: lerp(0.7, 1, easeBack(kv)), cx, cy: panelY + panelH / 2, ty: float },
  );
}

/**
 * The rules as listed: each row is a white panel; a banned rule has a danger-coloured disc with an
 * animated cross; a missing one has an AMBER dashed border and a '?' mark; its AMBER tag shakes in.
 */
/**
 * Where the rules card's parts go (its drawing and Blue's band use the same numbers). Rows grow to fill most of the
 * card, so two rules read as boldly as five read tidily; never taller than the card allows.
 */
function rulesLayout(card) {
  const { area, u, spec } = card;
  const titleSize = 64 * u;
  const gap = 20 * u;
  const n = spec.items.length;
  const fits = (area.h - titleSize - 40 * u) / n - gap;
  const fill = (area.h * 0.8 - titleSize - 34 * u) / n - gap;
  const rowH = Math.min(fits, clamp(fill, 104 * u, 150 * u));
  const totalH = titleSize + 34 * u + n * (rowH + gap) - gap;
  const top = area.y + Math.max(0, (area.h - totalH) / 2);
  return { titleSize, gap, rowH, top, titleBottom: top + titleSize * 1.25 };
}

/** How far down a card's heading on the backdrop reaches (0: it has none): Blue's band must reach past it. */
export function headBottomOf(card) {
  if (card.spec.type === 'rules') return rulesLayout(card).titleBottom;
  if (card.spec.type === 'access') return card.area.y + 64 * card.u * 1.25;
  return 0;
}

export function rulesSvg(card, a, t, notes) {
  const { area, u, style, spec } = card;
  const { titleSize, gap, rowH, top } = rulesLayout(card);
  const font = Math.max(44 * u, Math.min(68 * u, rowH * 0.54));
  const disc = Math.min(84 * u, rowH * 0.7);
  const pad = 30 * u;

  // Title on the backdrop (Blue's band reaches past it: headBottomOf).
  let out = group(
    withHeadingFilter(style, svgText(area.x, top + titleSize, spec.title.toUpperCase(), { size: titleSize, fill: style.onBackdrop, spacing: 4 * u })),
    { opacity: prog(t, 0, 0.3) },
  );

  // A tag is a sticker on its row's bottom-right corner (half on the row, half under it): the rule keeps the row's
  // whole width and the tag is big enough to read. Stickers are drawn after every row, so the next row cannot cover one.
  let stickers = '';
  spec.items.forEach((it, i) => {
    const ia = a.items[i];
    const y = top + titleSize + 34 * u + i * (rowH + gap);
    const k = prog(t, ia.at, 0.45);
    if (k <= 0) return;
    const tag = it.tag ? fitSize(it.tag.toUpperCase(), area.w * 0.6 - 36 * u, clamp(font * 0.6, 30 * u, 40 * u), 24 * u, 800) : null;
    const tagW = tag ? measure(it.tag.toUpperCase(), tag.size, 800) + 36 * u : 0;
    const textW = area.w - pad * 2 - disc - 22 * u;
    const fit = fitSize(it.text, textW, font, Math.min(24 * u, font), 800);
    if (!fit.fits) notes.add(`rule ${i + 1} is too long for one line`);
    const iy = y + rowH / 2;
    const ix = area.x + pad + disc / 2;
    const draw = clamp((t - ia.at - 0.1) / 0.3);

    // Each row is a white panel.
    let row = style.panelSvg({ x: area.x, y, w: area.w, h: rowH, u });

    if (it.missing) {
      // Missing item: AMBER dashed border on the panel, an AMBER dashed disc with '?'.
      row += `<rect x="${n2(area.x + 3 * u)}" y="${n2(y + 3 * u)}" width="${n2(area.w - 6 * u)}" height="${n2(rowH - 6 * u)}" rx="${n2(22 * u)}" fill="none" stroke="${AMBER}" stroke-width="${n2(3 * u)}" stroke-dasharray="${n2(14 * u)} ${n2(10 * u)}"/>`
        + `<circle cx="${n2(ix)}" cy="${n2(iy)}" r="${n2(disc / 2 - 2 * u)}" fill="${AMBER}" fill-opacity="0.12" stroke="${AMBER}" stroke-width="${n2(3 * u)}" stroke-dasharray="${n2(8 * u)} ${n2(6 * u)}"/>`
        + svgText(ix, iy + disc * 0.24, '?', { size: disc * 0.66, fill: AMBER, anchor: 'middle' });
    } else {
      // Banned item: danger-coloured disc with an animated white cross.
      row += `<circle cx="${n2(ix)}" cy="${n2(iy)}" r="${n2(disc / 2)}" fill="${style.danger}"/>`
        + strokeTo(ix - disc * 0.2, iy - disc * 0.2, ix + disc * 0.2, iy + disc * 0.2, clamp(draw * 2), '#ffffff', disc * 0.075)
        + strokeTo(ix + disc * 0.2, iy - disc * 0.2, ix - disc * 0.2, iy + disc * 0.2, clamp(draw * 2 - 1), '#ffffff', disc * 0.075);
    }
    row += svgText(area.x + pad + disc + 22 * u, iy + fit.size * 0.35, it.text, { size: fit.size, fill: style.ink });

    let sticker = '';
    if (tag && ia.tagAt !== null) {
      const kt = prog(t, ia.tagAt, 0.35);
      const th = tag.size + 20 * u;
      const tx = area.x + area.w - pad - tagW;
      const ty = y + rowH - th * 0.45;
      if (kt > 0) {
        sticker = group(
          tagSvg(style, { x: tx, y: ty, w: tagW, h: th, u })
          + svgText(tx + tagW / 2, ty + th / 2 + tag.size * 0.36, it.tag.toUpperCase(), { size: tag.size, fill: style.tag.ink, anchor: 'middle' }),
          { opacity: kt, scale: lerp(0.5, 1, easeBack(kt)), cx: tx + tagW / 2, cy: ty + th / 2 },
        );
      }
    }
    const shake = it.missing && ia.tagAt !== null && t >= ia.tagAt && t < ia.tagAt + 0.5 ? Math.sin((t - ia.tagAt) * 60) * 10 * u * (1 - (t - ia.tagAt) / 0.5) : 0;
    const motion = { opacity: clamp(k * 2), tx: (1 - easeOut(k)) * -80 * u + shake, scale: bump(t, ia.at + 0.1), cx: area.x, cy: iy };
    out += group(row, motion);
    if (sticker) stickers += group(sticker, motion);
  });
  return out + stickers;
}

/**
 * A vertical timeline on one panel (its line and dots read on every style's backdrop): the accent line fills towards
 * each dot as he names the date, each date and label sit beside their dot, and an amber brace marks the gap between
 * two moments, its note in the free space after the first of them.
 */
export function timelineSvg(card, a, t, notes) {
  const { area, u, style, spec } = card;
  const eventCount = spec.events.length;
  // Each step needs room for its date and line; a short frame makes the type smaller.
  const fitV = Math.min(1, (area.h - 40 * u) / ((eventCount - 1) * 130 * u + 95 * u));
  const dateSize = 64 * u * fitV;
  const whatSize = 44 * u * fitV;
  const padY = 44 * u;
  const dot = 44 * u;
  const lineW = 6 * u;
  const step = Math.min(330 * u, (area.h - dateSize - whatSize - 40 * u - padY * 2) / Math.max(1, eventCount - 1));
  const span = step * (eventCount - 1);
  // Above the first dot: its date's capitals or the dot itself; under the last: its label's line and descenders.
  const headroom = Math.max(dateSize * 0.42, dot / 2);
  const tail = dateSize * 0.3 + 12 * u + whatSize * 1.22;
  const panelH = padY * 2 + headroom + span + tail;
  const panelY = area.y + Math.max(0, (area.h - panelH) / 2);
  const top = panelY + padY + headroom;
  const x0 = area.x + 64 * u;
  const tx = x0 + dot / 2 + 30 * u;
  const gx = area.x + area.w - 72 * u; // the gap brace, near the panel's right edge
  const textW = (spec.gap ? gx - 24 * u : area.x + area.w - 40 * u) - tx;

  let fillH = 0;
  for (let i = 1; i < eventCount; i += 1) fillH += step * easeInOut(prog(t, a.events[i].at - 0.5, 0.5));

  // The panel, then the spine on it: a muted track behind the growing accent fill.
  let out = group(style.panelSvg({ x: area.x, y: panelY, w: area.w, h: panelH, r: 36, u }), { opacity: prog(t, 0, 0.3) })
    + `<rect x="${n2(x0 - lineW / 2)}" y="${n2(top)}" width="${n2(lineW)}" height="${n2(span)}" rx="${n2(lineW / 2)}" fill="${style.inkSoft}" fill-opacity="0.18"/>`
    + `<rect x="${n2(x0 - lineW / 2)}" y="${n2(top)}" width="${n2(lineW)}" height="${n2(fillH)}" rx="${n2(lineW / 2)}" fill="url(#fill)"/>`;

  spec.events.forEach((e, i) => {
    const ea = a.events[i];
    const y = top + i * step;
    const lit = t >= ea.at;
    const k = prog(t, ea.at, 0.45);
    const shown = i === 0 || t >= ea.at - 0.6 ? lerp(0.35, 1, k) : 0.35;
    const date = fitSize(e.date, textW, dateSize, 30 * u, 800);
    const what = fitSize(e.what, textW, whatSize, 28 * u, 700);
    if (!date.fits || !what.fits) notes.add(`timeline step ${i + 1} is too long for one line`);

    // Dot: accent when lit, panel fill with soft stroke when not yet reached.
    const glow = lit ? `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot * 1.3)}" fill="url(#glowA)"/>` : '';
    const disc = lit
      ? `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot / 2)}" fill="${style.accent}"/>`
      : `<circle cx="${n2(x0)}" cy="${n2(y)}" r="${n2(dot / 2 - 3 * u)}" fill="${style.panel}" stroke="${style.inkSoft}" stroke-opacity="0.4" stroke-width="${n2(6 * u)}"/>`;
    const words = svgText(tx, y + date.size * 0.3, e.date, { size: date.size, fill: style.accent, spacing: -1 * u })
      + svgText(tx, y + date.size * 0.3 + 12 * u + what.size, e.what, { size: what.size, weight: 700, fill: style.inkSoft });

    out += group(glow + disc + words, { opacity: shown, scale: bump(t, ea.at), cx: x0, cy: y });
  });

  if (spec.gap && a.gapAt !== null) {
    const kg = prog(t, a.gapAt, 0.45);
    if (kg > 0) {
      const ya = top + spec.gap.from * step;
      const yb = top + spec.gap.to * step;
      const r = 16 * u;
      const brace = `<path d="M ${n2(gx)} ${n2(ya)} H ${n2(gx + 4 * u)} Q ${n2(gx + 4 * u + r)} ${n2(ya)} ${n2(gx + 4 * u + r)} ${n2(ya + r)} V ${n2(yb - r)} Q ${n2(gx + 4 * u + r)} ${n2(yb)} ${n2(gx + 4 * u)} ${n2(yb)} H ${n2(gx)}" fill="none" stroke="${AMBER}" stroke-width="${n2(5 * u)}" stroke-linecap="round"/>`;
      // The note sits against the brace where it covers no date or label: the free space under a moment's label first
      // (each step the gap spans), else the brace's middle; in the largest type (40 down to 24) that sits clear.
      const texts = spec.events.flatMap((e, i) => {
        const y = top + i * step;
        const d = fitSize(e.date, textW, dateSize, 30 * u, 800).size;
        const w = fitSize(e.what, textW, whatSize, 28 * u, 700).size;
        return [
          [tx, y - d * 0.75, tx + measure(e.date, d, 800), y + d * 0.5],
          [tx, y + d * 0.3 + 12 * u + w * 0.2, tx + measure(e.what, w, 700), y + d * 0.3 + 12 * u + w * 1.22],
        ];
      });
      const spots = [];
      for (let k = spec.gap.from; k < spec.gap.to; k += 1) spots.push((top + k * step + tail + top + (k + 1) * step - headroom) / 2);
      spots.push((ya + yb) / 2);
      const maxPillW = gx - 18 * u - tx;
      const clear = (b) => !texts.some((x) => b[0] < x[2] + 12 * u && b[2] > x[0] - 12 * u && b[1] < x[3] + 6 * u && b[3] > x[1] - 6 * u);
      const pillFor = (size) => {
        const fit = fitSize(spec.gap.text, maxPillW - 32 * u, size * u, 24 * u, 800);
        return { fit, w: Math.min(measure(spec.gap.text, fit.size, 800) + 32 * u, maxPillW), h: fit.size + 18 * u };
      };
      let pick = null;
      for (const size of [40, 36, 32, 28, 24]) {
        const p = pillFor(size);
        const y = spots.find((py) => clear([gx - 18 * u - p.w, py - p.h / 2, gx - 18 * u, py + p.h / 2]));
        if (y !== undefined) { pick = { ...p, y }; break; }
      }
      if (!pick) {
        notes.add('the gap note covers a date or a label (shorten one of them)');
        pick = { ...pillFor(24), y: spots[0] };
      }
      if (!pick.fit.fits) notes.add('the gap note is too long for the card');
      const { fit: label, w: pillW, h: pillH, y: py } = pick;
      const px = gx - 18 * u - pillW;
      const pill = `<rect x="${n2(px)}" y="${n2(py - pillH / 2)}" width="${n2(pillW)}" height="${n2(pillH)}" rx="${n2(pillH / 2)}" fill="${AMBER_TINT}" stroke="${AMBER}" stroke-width="${n2(2 * u)}"/>`
        + svgText(px + pillW / 2, py + label.size * 0.35, spec.gap.text, { size: label.size, fill: AMBER_INK, anchor: 'middle' });
      out += group(brace + pill, { opacity: kg, tx: (1 - easeOut(kg)) * 40 * u });
    }
  }
  return out;
}

// Where 2–6 tiles sit around the agent (fractions of the half-width and half-height they use).
const TILE_SPOTS = {
  2: [[-1, 0], [1, 0]],
  3: [[-1, -0.7], [1, -0.7], [0, 1.1]], // the one below keeps clear of the agent
  4: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
  5: [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 1.15]],
  6: [[-1, -1], [1, -1], [1.05, 0.1], [1, 1], [-1, 1], [-1.05, 0.1]],
};

/**
 * What people hand an AI agent: tiles are white panels that light as he names them; a "hot" one
 * turns danger-red; a warning pill in danger-red arrives last.
 */
export function accessSvg(card, a, t, notes) {
  const { area, u, style, spec } = card;
  const titleSize = 64 * u;
  const title = fitSize(spec.title.toUpperCase(), area.w, titleSize, 16 * u, 800);
  if (!title.fits) notes.add('the access title is too long');

  // Title at the top, on the backdrop (Blue's band reaches past it: headBottomOf).
  let out = group(
    withHeadingFilter(style, svgText(area.x + area.w / 2, area.y + title.size, spec.title.toUpperCase(), { size: title.size, fill: style.onBackdrop, anchor: 'middle', spacing: 4 * u })),
    { opacity: prog(t, 0, 0.3) },
  );

  const warnH = spec.warn ? 90 * u : 0;
  const cx = area.x + area.w / 2;
  const room = area.h - title.size - 30 * u - warnH;
  // Up to three things get bigger tiles (and a bigger agent): the card is as bold as it has room for.
  const few = spec.items.length <= 3;
  const fitK = Math.min(1, room / (2 * (few ? 230 : 200) * u + 60 * u));
  const tileW = (few ? 320 : 280) * u * fitK;
  const tileH = (few ? 230 : 200) * u * fitK;
  const hw = Math.min(area.w / 2 - tileW / 2, 340 * u);
  const hh = Math.min(room / 2 - tileH / 2, 250 * u);
  const agent = (few ? 200 : 180) * u * fitK;
  const spots = TILE_SPOTS[spec.items.length] ?? TILE_SPOTS[6];
  // The layout's own box is centred (one tile under the agent and two above it is not symmetric about the agent).
  const fys = [0, ...spots.map(([, fy]) => fy)];
  const cy = area.y + title.size + 30 * u + room / 2 - ((Math.min(...fys) + Math.max(...fys)) / 2) * hh;

  spec.items.forEach((it, i) => {
    const ia = a.items[i];
    const [fx, fy] = spots[i];
    const x = cx + fx * hw;
    const y = cy + fy * hh;
    const len = Math.hypot(x - cx, y - cy);
    const reach = easeInOut(prog(t, ia.at - 0.2, 0.4)) * Math.max(0, 1 - (tileW / 2) / Math.max(1, len));
    if (reach > 0) out += `<line x1="${n2(cx)}" y1="${n2(cy)}" x2="${n2(lerp(cx, x, reach))}" y2="${n2(lerp(cy, y, reach))}" stroke="url(#agent)" stroke-width="${n2(4 * u)}" stroke-linecap="round"/>`;
    const k = prog(t, ia.at, 0.45);
    if (k <= 0) return;
    const hot = ia.hotAt !== null && t >= ia.hotAt;
    const label = fitSize(it.label, tileW - 24 * u, (few ? 48 : 44) * u * fitK, 28 * u, 800);
    if (!label.fits) notes.add(`"${it.label}" is too long for its tile`);

    // Hot tiles: danger fill with white text; normal tiles: white panel with accent icon.
    const tileBg = hot
      ? `<rect x="${n2(x - tileW * 0.8)}" y="${n2(y - tileH * 0.8)}" width="${n2(tileW * 1.6)}" height="${n2(tileH * 1.6)}" fill="url(#glowR)"/>`
        + style.panelSvg({ x: x - tileW / 2, y: y - tileH / 2, w: tileW, h: tileH, r: 26, u, fill: style.danger })
      : style.panelSvg({ x: x - tileW / 2, y: y - tileH / 2, w: tileW, h: tileH, r: 26, u });

    const iconSize = Math.min(72 * u, tileH * 0.3);
    const tile = tileBg
      + icon(it.icon, x - iconSize / 2, y - tileH / 2 + tileH * 0.14, iconSize, hot ? '#ffffff' : style.accent, 2.4)
      + svgText(x, y + tileH / 2 - tileH * 0.13, it.label, { size: label.size, fill: hot ? '#ffffff' : style.ink, anchor: 'middle' });

    out += group(tile, { opacity: clamp(k * 2), scale: lerp(0.5, 1, easeBack(k)) * bump(t, ia.hotAt), cx: x, cy: y });
  });

  // The agent: accent gradient square, pulsing gently; 'AI' in white over the gradient.
  const ka = prog(t, 0, 0.5);
  const pulse = 1 + 0.03 * Math.sin(t * 3);
  const aiSize = Math.max(56 * u * fitK, agent * 0.34);
  out += group(
    `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(agent * 0.95)}" fill="url(#glowP)"/>`
    + `<rect x="${n2(cx - agent / 2)}" y="${n2(cy - agent / 2)}" width="${n2(agent)}" height="${n2(agent)}" rx="${n2(40 * u)}" fill="url(#agent)"/>`
    + svgText(cx, cy + aiSize * 0.36, 'AI', { size: aiSize, fill: '#ffffff', anchor: 'middle' }),
    { scale: lerp(0.6, 1, easeBack(ka)) * pulse, cx, cy },
  );

  if (spec.warn && a.warnAt !== null) {
    const kw = prog(t, a.warnAt, 0.45);
    if (kw > 0) {
      const wSize = 40 * u;
      const fit = fitSize(spec.warn.text, area.w - 130 * u, wSize, 22 * u, 800);
      const w = measure(spec.warn.text, fit.size, 800) + 112 * u;
      const wy = area.y + area.h - warnH / 2;
      out += group(
        `<rect x="${n2(cx - w / 2 - 30 * u)}" y="${n2(wy - 45 * u)}" width="${n2(w + 60 * u)}" height="${n2(90 * u)}" fill="url(#glowR)"/>`
        + `<rect x="${n2(cx - w / 2)}" y="${n2(wy - 34 * u)}" width="${n2(w)}" height="${n2(68 * u)}" rx="${n2(34 * u)}" fill="${style.danger}"/>`
        + icon('triangle-alert', cx - w / 2 + 24 * u, wy - 19 * u, 38 * u, '#ffffff', 2.4)
        + svgText(cx - w / 2 + 78 * u, wy + fit.size * 0.36, spec.warn.text, { size: fit.size, fill: '#ffffff' }),
        { opacity: kw, scale: lerp(0.5, 1, easeBack(kw)), cx, cy: wy },
      );
    }
  }
  return out;
}

const MARKER_YELLOW = '#FFD60A'; // the page highlighter's yellow (matches page-pixels.js MARKER)

/**
 * A source's sentence word for word on a white panel: text in style.ink, with the yellow
 * highlighter sweeping each line in turn as he speaks. Highlighted text stays in style.ink
 * (dark on yellow reads clearly), matching the page highlighter's look.
 */
export function quoteSvg(card, a, t, notes) {
  const { area, u, style, spec } = card;
  const x0 = area.x + area.w * 0.06;
  const maxW = area.w * 0.88;
  const markH = 70 * u;
  const whoSize = 44 * u;
  const room = area.h - markH - (spec.who ? whoSize * 2.6 : 0);
  let size = 78 * u;
  let lines = wrapWords(spec.text, maxW, size, 700, 6);
  const overflows = (ls, sz) => ls.some((l) => measure(l, sz, 700) > maxW) || ls.length * sz * 1.34 > room;
  while (overflows(lines, size) && size > 30 * u) {
    size -= 3 * u;
    lines = wrapWords(spec.text, maxW, size, 700, 6);
  }
  if (overflows(lines, size)) notes.add('the quote is too long for the card: choose a shorter sentence');
  const lineH = size * 1.34;
  const blockH = markH + lines.length * lineH + (spec.who ? whoSize * 2.6 : 0);
  const yStart = area.y + Math.max(0, (area.h - blockH) * 0.45);

  const k = prog(t, a.at, 0.45);
  // Panel behind the whole block slides up together with the text.
  const panelPad = 20 * u;
  const panelX = area.x + area.w * 0.03;
  const panelW = area.w * 0.94;

  // Quote mark: pops into the top-left of the block, above the panel.
  let out = group(
    svgText(x0 - 6 * u, yStart + 100 * u, '“', { size: 150 * u, fill: style.accent }),
    { opacity: k, scale: lerp(0.6, 1, easeBack(k)), cx: x0 + 30 * u, cy: yStart + 50 * u },
  );

  // Panel + text slide up together as the card comes in.
  let y = yStart + markH;
  const total = Math.max(1, lines.reduce((s, l) => s + l.length, 0));
  let done = 0;
  let body = style.panelSvg({ x: panelX, y: yStart - panelPad, w: panelW, h: blockH + 2 * panelPad, u });
  lines.forEach((line, i) => {
    y += lineH;
    const lineW = measure(line, size, 700) + 16 * u;
    const part = easeInOut(prog(t, a.sweepAt + (done / total) * a.sweep, (line.length / total) * a.sweep));
    done += line.length;
    const lineTop = y - size * 0.98;
    // Base text in ink; the highlighter clips forward and the re-drawn ink text shows on yellow.
    body += svgText(x0, y - size * 0.2, line, { size, weight: 700, fill: style.ink });
    if (part > 0) {
      body += `<clipPath id="qh${i}"><rect x="${n2(x0 - 8 * u)}" y="${n2(lineTop)}" width="${n2(lineW * part)}" height="${n2(size * 1.16)}"/></clipPath>`
        + `<g clip-path="url(#qh${i})"><rect x="${n2(x0 - 8 * u)}" y="${n2(lineTop)}" width="${n2(lineW)}" height="${n2(size * 1.16)}" rx="${n2(6 * u)}" fill="${MARKER_YELLOW}"/>`
        + `${svgText(x0, y - size * 0.2, line, { size, weight: 700, fill: style.ink })}</g>`;
    }
  });
  out += group(body, { opacity: clamp(prog(t, a.at, 0.4) * 1.4), ty: (1 - easeOut(k)) * 18 * u });

  if (spec.who) {
    y += whoSize * 2;
    out += group(svgText(x0, y, `— ${spec.who}`, { size: whoSize, weight: 600, fill: style.inkSoft }), { opacity: prog(t, a.at + 0.4, 0.4) });
  }
  return out;
}

/**
 * The closing card: the question on a white panel (*word* in style.accent), a CTA pill in
 * the accent colour, the sources in soft ink at the very bottom.
 */
export function endSvg(card, a, t, notes) {
  const { area, u, style, spec, sources } = card;
  const cx = area.x + area.w / 2;
  const plain = spec.question.replace(/\*/g, '');
  // The question is the card's one job: as big as it fits (96 at most), the ask a big pill under it.
  let size = 96 * u;
  let lines = wrapWords(plain, area.w * 0.95, size, 800, 3);
  const tall = (ls, sz) => ls.length * sz * 1.14 + (spec.cta ? 150 * u : 0) + (sources ? 100 * u : 0) > area.h;
  while ((lines.some((l) => measure(l, size, 800) > area.w * 0.95) || tall(lines, size)) && size > 40 * u) {
    size -= 4 * u;
    lines = wrapWords(plain, area.w * 0.95, size, 800, 3);
  }
  if (lines.some((l) => measure(l, size, 800) > area.w * 0.95)) notes.add('the question is too long for the card');
  else if (tall(lines, size)) notes.add('the question and the ask are too tall for the card: shorten them');

  const emph = new Set([...spec.question.matchAll(/\*([^*]+)\*/g)].flatMap((m) => m[1].toLowerCase().split(/\s+/)));
  const lineH = size * 1.14;
  const ctaSize = 52 * u;
  const ctaH = ctaSize + 40 * u;
  const questionH = lines.length * lineH;
  const blockH = questionH + (spec.cta ? 52 * u + ctaH : 0);
  let y = area.y + Math.max(0, (area.h - blockH) * 0.42);

  // Question on a white panel.
  const panelPad = 34 * u;
  const panelX = area.x + area.w * 0.03;
  const panelW = area.w * 0.94;
  const panelY = y - panelPad;
  const panelH = questionH + 2 * panelPad;

  const k = prog(t, a.at, 0.5);
  let q = style.panelSvg({ x: panelX, y: panelY, w: panelW, h: panelH, u });
  const qTopY = y; // y before the lines loop increments it
  for (const line of lines) {
    y += lineH;
    const spans = line.split(' ').map((w) => (emph.has(w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) ? `<tspan fill="${style.accent}">${escXml(w)}</tspan>` : escXml(w))).join(' ');
    q += `<text x="${n2(cx)}" y="${n2(y - lineH * 0.18)}" font-family="Inter" font-weight="800" font-size="${n2(size)}" fill="${style.ink}" text-anchor="middle" letter-spacing="${n2(-1 * u)}">${spans}</text>`;
  }
  let out = group(q, { opacity: clamp(prog(t, a.at - 0.05, 0.3)), scale: lerp(0.8, 1, easeBack(k)), cx, cy: qTopY + questionH / 2 });

  if (spec.cta) {
    const fit = fitSize(spec.cta, area.w * 0.8, ctaSize, 24 * u, 800);
    const w = measure(spec.cta, fit.size, 800) + 80 * u;
    const ctaCy = y + 52 * u + ctaH / 2;
    const pulse = bump(t, a.at + 0.9, 0.5) * (1 + 0.025 * Math.sin(t * 5));
    out += group(
      `<rect x="${n2(cx - w * 0.6)}" y="${n2(ctaCy - ctaSize * 1.1)}" width="${n2(w * 1.2)}" height="${n2(ctaSize * 2.2)}" fill="url(#glowP)"/>`
      + `<rect x="${n2(cx - w / 2)}" y="${n2(ctaCy - ctaH / 2)}" width="${n2(w)}" height="${n2(ctaH)}" rx="${n2(ctaH / 2)}" fill="${style.accent}"/>`
      + svgText(cx, ctaCy + fit.size * 0.36, spec.cta, { size: fit.size, fill: '#ffffff', anchor: 'middle' }),
      { opacity: prog(t, a.at + 0.3, 0.4), scale: pulse, cx, cy: ctaCy },
    );
  }

  if (sources) {
    // Sources sit in a solid white pill at the bottom — readable on any style's backdrop.
    const size2 = 40 * u;
    const srcLines = wrapWords(sources, area.w * 0.86, size2, 600, 2);
    const lineH2 = size2 * 1.35;
    const pillPad = 12 * u;
    const pillH = srcLines.length * lineH2 + 2 * pillPad;
    const pillW = area.w * 0.9;
    const pillX = area.x + (area.w - pillW) / 2;
    const pillY = area.y + area.h - pillH - 14 * u;
    out += group(
      `<rect x="${n2(pillX)}" y="${n2(pillY)}" width="${n2(pillW)}" height="${n2(pillH)}" rx="${n2(pillH / 2)}" fill="${style.panel}"/>`
      + srcLines.map((l, i) => svgText(cx, pillY + pillPad + (i + 0.78) * lineH2, l, { size: size2, weight: 600, fill: style.inkSoft, anchor: 'middle' })).join(''),
      { opacity: prog(t, a.at + 0.6, 0.5) },
    );
  }
  return out;
}
