// Card styles (24 Oct, his pick after three rounds of mockups: AI-PopUp-review/138-CARD-STYLES-FINAL.png): the four
// looks every card is drawn in. Blue & White for news and gadgets, Pink Vivid for AI tools, Neo-Pop for tips and
// workarounds; Dark Tech (1 Nov 2026) for AI/tech videos with a dark band and electric-lime accent.
// Text on a card sits on a solid panel in contrasting ink, so it reads on a phone; only a heading may sit on the
// backdrop, in the colour checked against it (test/card-style.test.js).
// Motion cards (motion-svg.js), scene slides (slides.js) and page clips draw through these kits, never their own colours.
import { contentCategory } from '../research/scope.js';

export const CARD_STYLE_IDS = Object.freeze(['blue', 'pink', 'neo', 'dark']);
export const CARD_STYLE_LABELS = Object.freeze({ blue: 'Blue & White', pink: 'Pink Vivid', neo: 'Neo-Pop', dark: 'Dark Tech' });
// Which style a video's cards take by its topic's kind (scope.js contentCategory); Setup → Creator can change each.
export const DEFAULT_CARD_STYLES = Object.freeze({ ai_tech_news: 'blue', tech_gadget: 'blue', ai_tool: 'pink', workaround: 'neo', other: 'blue' });

const n = (v) => Math.round(v * 100) / 100;
const HIGHLIGHT = '#FFD23F'; // the yellow every style shares for markers and tags (also the captions' highlight)

// ── Blue & White ──────────────────────────────────────────────────────────────────────────────────────────
const B1 = '#3A5BFF';
const B2 = '#1C36D6';
const blue = {
  id: 'blue',
  label: CARD_STYLE_LABELS.blue,
  paper: '#F3F5FF',
  // A heading may sit in the top band (the blue block), in white; everything else sits on panels.
  band: 0.42,
  onBackdrop: '#FFFFFF',
  backdropText: B1, // the lightest backdrop colour a heading can land on (contrast is checked against it)
  headingFilter: null,
  ink: '#0E1330',
  inkSoft: '#3B4266',
  accent: B2,
  accent2: '#5B21B6',
  highlight: HIGHLIGHT,
  danger: '#C81E1E',
  good: '#15803D',
  panel: '#FFFFFF',
  badges: [{ fill: B2, ink: '#FFFFFF' }, { fill: HIGHLIGHT, ink: '#0E1330' }],
  tag: { fill: HIGHLIGHT, ink: '#0E1330', stroke: null },
  divider: HIGHLIGHT, // the line between his photo and the text on a split cover
  fadeFrom: '#F3F5FF', // a slide fades in from this (most of the backdrop is the paper): no dark blink between slides
  // bandTo: a heading laid out lower than the usual band (slides centre their stack) still sits on blue: the band
  // reaches at least there.
  backdrop(W, H, t = 0, seed = 0, { bandTo = 0 } = {}) {
    const bh = Math.min(H, Math.max(Math.round(H * this.band), Math.round(bandTo)));
    const dot = Math.max(18, Math.round(36 * (W / 1080)));
    const cx = W * (0.92 + 0.02 * Math.sin(t * 0.25));
    const cy = H * (0.06 + 0.015 * Math.cos(t * 0.21));
    // The paper is not left flat: a faint blue dot grid, and a soft shadow under the band's edge.
    return `<defs><linearGradient id="cs-bl" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${B1}"/><stop offset="1" stop-color="${B2}"/></linearGradient>`
      + `<pattern id="cs-dots" width="${dot}" height="${dot}" patternUnits="userSpaceOnUse"><circle cx="${n(dot / 9)}" cy="${n(dot / 9)}" r="${n(dot / 12)}" fill="#FFFFFF" opacity="0.13"/></pattern>`
      + `<pattern id="cs-pdots" width="${dot}" height="${dot}" patternUnits="userSpaceOnUse"><circle cx="${n(dot / 2)}" cy="${n(dot / 2)}" r="${n(dot / 14)}" fill="${B1}" opacity="0.16"/></pattern>`
      + `<linearGradient id="cs-bs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${B2}" stop-opacity="0.16"/><stop offset="1" stop-color="${B2}" stop-opacity="0"/></linearGradient></defs>`
      + `<rect width="${W}" height="${H}" fill="${this.paper}"/><rect y="${bh}" width="${W}" height="${H - bh}" fill="url(#cs-pdots)"/>`
      + `<rect y="${bh}" width="${W}" height="${n(H * 0.035)}" fill="url(#cs-bs)"/>`
      + `<rect width="${W}" height="${bh}" fill="url(#cs-bl)"/><rect width="${W}" height="${bh}" fill="url(#cs-dots)"/>`
      + `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(W * 0.26)}" fill="#FFFFFF" opacity="0.08"/>`;
  },
  panelSvg({ x, y, w, h, r = 40, u = 1, fill = this.panel }) {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r * u)}" fill="${fill}" filter="url(#cs-shadow)"/>`;
  },
  shadow: { color: B2, opacity: 0.22 },
};

// ── Pink Vivid ────────────────────────────────────────────────────────────────────────────────────────────
const PK = '#FF2E7E';
const pink = {
  id: 'pink',
  label: CARD_STYLE_LABELS.pink,
  paper: '#FFE3EE',
  band: 0.3,
  onBackdrop: '#FFFFFF',
  backdropText: PK, // the gradient's lightest end; a heading there is large type (3:1 is the bar for it)
  headingFilter: 'url(#cs-tshadow)',
  ink: '#2A0E3A',
  inkSoft: '#5B3A63',
  accent: '#E0186C',
  accent2: '#7C3AED',
  highlight: HIGHLIGHT,
  danger: '#B4123C',
  good: '#15803D',
  panel: '#FFFFFF',
  badges: [{ fill: PK, ink: '#FFFFFF' }, { fill: '#7C3AED', ink: '#FFFFFF' }],
  tag: { fill: '#FFFFFF', ink: PK, stroke: null },
  divider: HIGHLIGHT,
  fadeFrom: '#D61F9E', // the gradient's middle
  backdrop(W, H, t = 0) {
    const a = 0.02 * Math.sin(t * 0.23);
    return `<defs><linearGradient id="cs-pg" x1="0" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="${PK}"/><stop offset="0.55" stop-color="#D61F9E"/><stop offset="1" stop-color="#7C3AED"/></linearGradient></defs>`
      + `<rect width="${W}" height="${H}" fill="url(#cs-pg)"/>`
      + `<circle cx="${n(W * (0.86 + a))}" cy="${n(H * 0.14)}" r="${n(W * 0.33)}" fill="#FFFFFF" opacity="0.09"/>`
      + `<circle cx="${n(W * (0.09 - a))}" cy="${n(H * 0.88)}" r="${n(W * 0.39)}" fill="#FFFFFF" opacity="0.07"/>`;
  },
  panelSvg({ x, y, w, h, r = 40, u = 1, fill = this.panel }) {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r * u)}" fill="${fill}" filter="url(#cs-shadow)"/>`;
  },
  shadow: { color: '#5A0F45', opacity: 0.28 },
};

// ── Neo-Pop ───────────────────────────────────────────────────────────────────────────────────────────────
const INK = '#111111';
const NEO_PAPERS = ['#FFE14D', '#B8F5D2', '#FFC9E1', '#C7DBFF'];
const neo = {
  id: 'neo',
  label: CARD_STYLE_LABELS.neo,
  paper: NEO_PAPERS[0],
  papers: NEO_PAPERS, // each card its own bright paper (seeded by the card), one family by the black lines
  band: 0.3,
  onBackdrop: INK,
  backdropText: NEO_PAPERS[3], // the darkest paper (sky): ink is checked against it
  headingFilter: null,
  ink: INK,
  inkSoft: '#333333',
  accent: '#3D5AFE',
  accent2: '#FF4FA3',
  highlight: HIGHLIGHT,
  danger: '#C81E1E',
  good: '#15803D',
  panel: '#FFFFFF',
  badges: [{ fill: '#FFE14D', ink: INK }, { fill: '#3D5AFE', ink: '#FFFFFF' }, { fill: '#7CF0B5', ink: INK }],
  tag: { fill: '#FF4FA3', ink: INK, stroke: INK },
  divider: INK,
  fadeFrom: NEO_PAPERS[0], // slides draw on the first paper
  paperFor(seed = 0) {
    return NEO_PAPERS[Math.abs(Math.trunc(Number(seed) || 0)) % NEO_PAPERS.length];
  },
  // The card's paper with a faint ink dot grid that drifts slowly (never perfectly still, never flat).
  backdrop(W, H, t = 0, seed = 0) {
    const dot = Math.max(16, Math.round(34 * (W / 1080)));
    return `<defs><pattern id="cs-ndots" width="${dot}" height="${dot}" patternUnits="userSpaceOnUse" patternTransform="translate(${n((t * 6) % dot)} 0)"><circle cx="${n(dot / 2)}" cy="${n(dot / 2)}" r="${n(dot / 13)}" fill="${INK}" opacity="0.09"/></pattern></defs>`
      + `<rect width="${W}" height="${H}" fill="${this.paperFor(seed)}"/><rect width="${W}" height="${H}" fill="url(#cs-ndots)"/>`;
  },
  // A panel with a chunky black outline and a hard offset shadow: the style's signature.
  panelSvg({ x, y, w, h, r = 36, u = 1, fill = this.panel }) {
    const o = n(18 * u);
    return `<rect x="${n(x + o)}" y="${n(y + o)}" width="${n(w)}" height="${n(h)}" rx="${n(r * u)}" fill="${INK}"/>`
      + `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r * u)}" fill="${fill}" stroke="${INK}" stroke-width="${n(8 * u)}"/>`;
  },
  shadow: null,
};

// ── Dark Tech ─────────────────────────────────────────────────────────────────────────────────────────────
// Dark band (#0B0D10), dark card (#14181D), electric-lime (#C8F04A) as the ONE accent. Chosen 1 Nov 2026
// for AI/tech videos. All panels are dark; text is near-white. Captions inherit the lime accent.
const DK_BG = '#0B0D10';     // band / outer background (very dark)
const DK_CARD = '#14181D';   // card / panel fill
const DK_STROKE = '#2A3038'; // card border, grid lines, dividers
const DK_INK = '#F4F6F8';    // main text on card (near-white)
const DK_SOFT = '#9AA3AE';   // muted / secondary text
const DK_LIME = '#C8F04A';   // electric-lime accent (the ONE accent)
const DK_LIME_INK = '#0B0D10'; // text sitting on the lime accent
const DK_BADGE2 = '#24292F'; // second badge fill (dark neutral, not a second accent)

const dark = {
  id: 'dark',
  label: CARD_STYLE_LABELS.dark,
  paper: DK_CARD,
  band: 0.35,
  onBackdrop: DK_INK,
  backdropText: DK_BG, // the band is the darkest surface a heading can land on
  headingFilter: null,
  ink: DK_INK,
  inkSoft: DK_SOFT,
  accent: DK_LIME,
  kineticAccent: DK_LIME, // kinetic-word key words; the other styles keep the approved orange
  accent2: DK_BADGE2, // a dark neutral — never shown as a second colour
  highlight: DK_LIME,
  danger: '#FC4444',
  good: '#52D98B',
  panel: DK_CARD,
  badges: [{ fill: DK_LIME, ink: DK_LIME_INK }, { fill: DK_BADGE2, ink: DK_INK }],
  tag: { fill: DK_LIME, ink: DK_LIME_INK, stroke: null },
  divider: DK_LIME,
  fadeFrom: DK_CARD, // slides fade between frames without a light blink
  // Dark band at top + dark card area + subtle animated vertical grid + a neutral ring decoration.
  // The ring uses DK_STROKE only — lime stays for real accent elements (highlights, chips, bars).
  backdrop(W, H, t = 0) {
    const dot = Math.max(14, Math.round(28 * (W / 1080)));
    const phase = n((t * 3) % dot);
    return `<defs><pattern id="cs-dkg" width="${dot}" height="${dot}" patternUnits="userSpaceOnUse" patternTransform="translate(${phase} 0)"><rect x="0" y="0" width="1" height="${dot}" fill="${DK_STROKE}" opacity="0.45"/></pattern></defs>`
      + `<rect width="${W}" height="${H}" fill="${DK_CARD}"/>`
      + `<rect width="${W}" height="${H}" fill="url(#cs-dkg)"/>`
      + `<rect width="${W}" height="${n(H * 0.38)}" fill="${DK_BG}"/>`
      + `<circle cx="${n(W * 0.82)}" cy="${n(H * 0.09)}" r="${n(W * 0.25)}" fill="none" stroke="${DK_STROKE}" stroke-width="1.5" opacity="0.6"/>`;
  },
  // Dark card with a hairline border and a black drop-shadow for depth.
  panelSvg({ x, y, w, h, r = 40, u = 1, fill = this.panel }) {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r * u)}" fill="${fill}" stroke="${DK_STROKE}" stroke-width="${n(4 * u)}" filter="url(#cs-shadow)"/>`;
  },
  shadow: { color: '#000000', opacity: 0.35 },
};

const STYLES = Object.freeze({ blue, pink, neo, dark });

/** The filters a style's foreground uses (panel shadow, a heading's soft shadow on the gradient). Ids start "cs-". */
export function styleDefs(style) {
  const parts = [];
  if (style.shadow) parts.push(`<filter id="cs-shadow" x="-10%" y="-20%" width="120%" height="160%"><feDropShadow dx="0" dy="16" stdDeviation="20" flood-color="${style.shadow.color}" flood-opacity="${style.shadow.opacity}"/></filter>`);
  if (style.headingFilter) parts.push('<filter id="cs-tshadow" x="-5%" y="-20%" width="110%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#3A0A2E" flood-opacity="0.35"/></filter>');
  return parts.length ? `<defs>${parts.join('')}</defs>` : '';
}

/** A number badge (no number): a rounded square (Blue), a circle (Pink), an outlined circle (Neo). Colours rotate by `index`. */
export function badgeSvg(style, { cx, cy, r, index = 0, u = 1 }) {
  const b = style.badges[index % style.badges.length];
  if (style.id === 'blue') return `<rect x="${n(cx - r)}" y="${n(cy - r)}" width="${n(2 * r)}" height="${n(2 * r)}" rx="${n(r * 0.46)}" fill="${b.fill}"/>`;
  if (style.id === 'neo') return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${b.fill}" stroke="${INK}" stroke-width="${n(7 * u)}"/>`;
  return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${b.fill}"/>`;
}

/** The ink for a badge's number (white or dark: whichever its fill takes). */
export const badgeInk = (style, index = 0) => style.badges[index % style.badges.length].ink;

/** A tag's pill (the caller writes its text in `style.tag.ink`; it measures the text, so it passes the width). */
export function tagSvg(style, { x, y, w, h, u = 1 }) {
  const { fill, stroke } = style.tag;
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(h / 2)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${n(6 * u)}"` : ''}/>`;
}

/** The style object for an id ('blue' when the id is unknown). */
export const cardStyle = (id) => (Object.hasOwn(STYLES, id) ? STYLES[id] : STYLES.blue);

/**
 * Which style a video's cards take: his choice for the video (Studio → AI Edit, `pkg.cardStyle`), else the style his
 * Setup maps the topic's kind to (scope.js contentCategory on the topic's title: words, not an AI), else Blue & White.
 */
export function cardStyleId(settings, pkg) {
  const chosen = pkg?.cardStyle;
  if (CARD_STYLE_IDS.includes(chosen)) return chosen;
  const map = { ...DEFAULT_CARD_STYLES, ...(settings?.brand?.cardStyles ?? {}) };
  const kind = contentCategory(pkg?.topic?.title ?? '');
  const id = map[kind] ?? map.other;
  return CARD_STYLE_IDS.includes(id) ? id : 'blue';
}

/** Settings carrying the style a render resolved (render.js sets it once; every card drawing reads it). Immutable. */
export const withCardStyle = (settings, pkg) => ({ ...settings, brand: { ...settings.brand, cardStyleResolved: cardStyleId(settings, pkg) } });

/** The style a render resolved (`withCardStyle`), or the default one. */
export const styleOfSettings = (settings) => cardStyle(settings?.brand?.cardStyleResolved ?? DEFAULT_CARD_STYLES.other);
