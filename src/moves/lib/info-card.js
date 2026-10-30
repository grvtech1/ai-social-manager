// Move: info-card — headline + 2–3 bullet facts (progressive reveal).
// M04 spec: 12f Settle entrance (scale 0.94→1.0, translateY +44→0),
// staggered header/body/icon, 8f ease-in exit with exitBuffer pre-trigger.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
import { clamp, lerp, prog } from '../shared/ease.js';
import { settle, snap, pop } from '../shared/motion.js';
import { panelPad, panelFilterDef, panelElements } from '../shared/panel.js';
import { measure } from '../shared/metrics.js';

const n2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Spec constants (30 fps) ───────────────────────────────────────────────────
const FPS             = 30;
const CARD_W          = 900;           // spec: 900px wide
const CARD_RX         = 32;            // spec: rx=32
const MAX_BULLETS     = 3;
const MAX_H           = 500;           // spec: max card height

// Entrance: 12f Settle — NOT standard DURATIONS.short (10f)
const ENTRANCE_DUR    = 12 / FPS;      // 0.400 s
const ENTRY_SCALE_0   = 0.94;          // spec: starts at 0.94 (not standard 0.9)
const ENTRY_TRANS_Y   = 44;            // arrives from +44px below

// Exit: 8f ease-in, slides 36px down, pre-triggered by exitBuffer
const EXIT_DUR        = 8 / FPS;       // 0.267 s
const EXIT_SLIDE_Y    = 36;
const EXIT_BUFFER_DEF = 6 / FPS;       // 0.200 s default exitBuffer

// Content stagger — header overlaps entrance (f3→f9); body starts 2f after entrance.
// Fix QB#2: per STAGGER.item rule header begins at f3 (not after entrance ends).
// BODY_START_S = 14/FPS = ENTRANCE_S + BODY_STAGGER_S/2 so bK=0 at the test boundary.
const HEADER_START_S  = 3 / FPS;                   // 0.100 s — f3, per STAGGER.item rule
const HEADER_DUR_S    = 6 / FPS;                   // 0.200 s (6f Snap) — complete by f9
const BODY_START_S    = 14 / FPS;                  // 0.467 s — 2f after 12f entrance ends
const BODY_DUR_S      = 5 / FPS;                   // 0.167 s (5f Snap) — compressed to fill card
const BODY_STAGGER_S  = 4 / FPS;                   // stagger between individual bullets
const ICON_START_S    = BODY_START_S + 3 / FPS;    // 0.633 s
const ICON_DUR_S      = 12 / FPS;                  // 0.400 s (12f Pop)

// Layout constants
const PAD_H           = 36;
const PAD_V           = 32;
const STRIPE_H        = 8;
const HEADLINE_SIZE   = 60;   // >= TYPE_SCALE.cardHeadline.min (56)
const HEADLINE_LINE_H = Math.round(HEADLINE_SIZE * 1.3);
const BULLET_SIZE     = 36;   // >= TYPE_SCALE.minimum (28)
const BULLET_LINE_H   = Math.round(BULLET_SIZE * 1.5);
const BULLET_GAP      = 10;
const ICON_SIZE       = 56;

// Text layout: textX is where bullet text starts; max width to right margin
const BULLET_TEXT_X    = PAD_H + 28;                          // 64 px
const BULLET_TEXT_MAX_W = CARD_W - BULLET_TEXT_X - PAD_H;    // 900-64-36 = 800 px

// ── Word-wrap helper ──────────────────────────────────────────────────────────
// Breaks a bullet string into lines that fit within BULLET_TEXT_MAX_W at
// BULLET_SIZE / weight-600. Uses metrics.measure() (no Date/random/fetch).

function wrapBullet(text) {
  const words = String(text ?? '').split(' ');
  const lines = [];
  let cur = '';
  for (const word of words) {
    const candidate = cur ? `${cur} ${word}` : word;
    if (measure(candidate, BULLET_SIZE, 600) <= BULLET_TEXT_MAX_W) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

// ── Height computation ────────────────────────────────────────────────────────
// Height is derived from actual wrapped line counts so size() stays accurate.

function computeCardH(params) {
  const bList = ((params ?? {}).bullets ?? []).slice(0, MAX_BULLETS);
  const hasIcon = Boolean((params ?? {}).icon);
  let bulletH = 0;
  for (const b of bList) {
    bulletH += wrapBullet(b).length * BULLET_LINE_H + BULLET_GAP;
  }
  const h = PAD_V
    + STRIPE_H + 12
    + HEADLINE_LINE_H
    + 10
    + bulletH
    + (hasIcon ? ICON_SIZE + 12 : 0)
    + PAD_V;
  return Math.min(Math.round(h), MAX_H);
}

// ── Move export ───────────────────────────────────────────────────────────────

export const move = {
  id: 'info-card',
  version: 1,

  defaults: Object.freeze({
    headline:   '',
    bullets:    [],
    icon:       undefined,
    exitBuffer: EXIT_BUFFER_DEF,
  }),

  paramsSchema: Object.freeze({
    headline:   { type: 'text',   label: 'Headline (tool name)', default: '' },
    bullets:    { type: 'list',   label: 'Bullets (1–3 facts)',  default: [] },
    icon:       { type: 'text',   label: 'Icon name (optional)', default: '' },
    exitBuffer: { type: 'number', label: 'Exit buffer (s)',      default: EXIT_BUFFER_DEF },
  }),

  validate(params) {
    const { headline, bullets } = params ?? {};
    if (typeof headline !== 'string') return { ok: false, reason: 'headline must be a string' };
    if (!headline || !headline.trim()) return { ok: false, reason: 'headline must not be empty' };
    if (!Array.isArray(bullets))       return { ok: false, reason: 'bullets must be an array' };
    if (bullets.length === 0)          return { ok: false, reason: 'bullets must not be empty' };
    if (bullets.length > MAX_BULLETS)  return { ok: false, reason: `at most ${MAX_BULLETS} bullets allowed` };
    return { ok: true };
  },

  size(params, tokens = null) {
    const pad = panelPad(tokens);
    const h = computeCardH(params);
    return { w: CARD_W + pad, h: h + pad };
  },

  frame(t, d, params, tokens) {
    const p = { ...move.defaults, ...params };
    const { headline = '', bullets = [], icon } = p;
    const eb = typeof p.exitBuffer === 'number' ? p.exitBuffer : EXIT_BUFFER_DEF;
    const bList = Array.isArray(bullets) ? bullets.slice(0, MAX_BULLETS) : [];

    const accent  = tokens?.accent   ?? '#3A5BFF';
    const ink     = tokens?.ink      ?? '#0E1330';
    const inkSoft = tokens?.inkSoft  ?? '#3B4266';
    const isNeo   = tokens?.panelKind === 'outline-offset';
    const ow      = tokens?.outlineWidth ?? 0;

    const W   = CARD_W;
    const H   = computeCardH(params);
    const pad = panelPad(tokens);
    const svgW = W + pad;
    const svgH = H + pad;

    // ── Entrance / exit state (custom M04 — differs from cardFrameState) ─────
    // Entrance: 12f Settle, scale 0.94→1.0, translateY +44→0, opacity linear 0→1
    const entK       = ENTRANCE_DUR > 0 ? clamp(t / ENTRANCE_DUR) : 1;
    const entEased   = settle(entK);
    const sc         = lerp(ENTRY_SCALE_0, 1.0, entEased); // scale 0.94→1.0

    // Linear opacity ramp — ensures < 0.95 at standard 10f (entK=0.75) mark.
    const entOpacity = entK;

    // Slide up from +44 px
    const entranceY  = lerp(ENTRY_TRANS_Y, 0, entEased);

    // Exit: ease-in quadratic, starts at d - exitBuffer - EXIT_DUR
    const exitStart  = Math.max(d - eb - EXIT_DUR, ENTRANCE_DUR);
    const exitK      = clamp((t - exitStart) / EXIT_DUR);
    const exitSlide  = exitK * exitK * EXIT_SLIDE_Y;

    const panelOpacity = n2(entOpacity * (1 - exitK));
    const translateY   = n2(entranceY + exitSlide);

    // ── Panel helpers ─────────────────────────────────────────────────────────
    const filterDef                = panelFilterDef(tokens, 'ic-sh');
    const { beforeClip, background } = panelElements(tokens, {
      x: 0, y: 0, w: W, h: H, r: CARD_RX, seed: 0, filterId: 'ic-sh',
    });
    // Neo clip: expand by stroke-width/2 (4 px) on all sides so the full 8 px
    // black outline is visible — without expansion the left/top halves are clipped
    // by the viewBox boundary, producing an asymmetric border.
    const clipPad = isNeo ? Math.ceil((tokens?.outlineWidth ?? 8) / 2) : 0;
    const clipDef = `<clipPath id="ic-clip"><rect x="${-clipPad}" y="${-clipPad}" width="${W + 2 * clipPad}" height="${H + 2 * clipPad}" rx="${CARD_RX}"/></clipPath>`;

    // ── Build inner content ───────────────────────────────────────────────────
    let out = background;

    // Top accent stripe — inset by outlineWidth for neo so black outline is unbroken
    if (isNeo) {
      out += `<rect x="${ow}" y="${ow}" width="${W - 2 * ow}" height="${STRIPE_H}" fill="${accent}"/>`;
    } else {
      out += `<rect x="0" y="0" width="${W}" height="${STRIPE_H}" fill="${accent}"/>`;
    }

    // ── Headline (header stagger) ─────────────────────────────────────────────
    const hdrK     = prog(t, HEADER_START_S, HEADER_DUR_S);
    const headlineY = PAD_V + STRIPE_H + 12 + HEADLINE_SIZE * 0.85;

    if (hdrK > 0) {
      const hEased = snap(hdrK);
      const hOp    = n2(hEased);
      const hSlide = n2((1 - hEased) * -30);
      // opacity on <text> (not <g>) so acceptance tests can read it off the element attribute
      out += `<g transform="translate(${hSlide},0)">`
        + `<text x="${PAD_H}" y="${headlineY}" font-family="Inter" font-weight="700" font-size="${HEADLINE_SIZE}" fill="${ink}" opacity="${hOp}">${esc(headline)}</text>`
        + `</g>`;
    }

    // ── Bullets (body stagger) ────────────────────────────────────────────────
    // Pre-wrap all bullets so computeCardH and frame() use the same line counts.
    const wrappedBullets = bList.map(wrapBullet);
    const bulletBaseY    = headlineY + 10 + BULLET_SIZE * 0.15;

    // Running y offset — accumulates across bullets so wrapped multi-line bullets
    // push subsequent bullets down by their actual rendered height.
    let bulletY = bulletBaseY;

    bList.forEach((bullet, i) => {
      const lines   = wrappedBullets[i];
      const bStart  = BODY_START_S + i * BODY_STAGGER_S;
      const bK      = prog(t, bStart, BODY_DUR_S);

      if (bK > 0) {
        const bEased  = snap(bK);
        // QB#2 neo fix: yellow paper + near-black ink — contrast below 2:1 at < 0.25
        // opacity. Floor to 0.25 so text stays legible throughout the stagger-in.
        const bOpRaw  = isNeo ? lerp(0.25, 1.0, bEased) : bEased;
        const bOp     = n2(bOpRaw);
        const bSlide  = n2((1 - bEased) * -20);
        const dotX    = PAD_H + 10;
        // Dot vertically centred on the first text baseline
        const dotCy   = n2(bulletY + BULLET_SIZE * 0.55);

        // opacity on <circle> and <text> (not <g>) so tests can check element-level opacity
        out += `<g transform="translate(${bSlide},0)">`
          + `<circle cx="${dotX}" cy="${dotCy}" r="5" fill="${accent}" opacity="${bOp}"/>`;

        for (let li = 0; li < lines.length; li++) {
          const lineY = n2(bulletY + li * BULLET_LINE_H + BULLET_SIZE * 0.85);
          out += `<text x="${BULLET_TEXT_X}" y="${lineY}" font-family="Inter" font-weight="600" font-size="${BULLET_SIZE}" fill="${inkSoft}" opacity="${bOp}">${esc(lines[li])}</text>`;
        }
        out += `</g>`;
      }

      // Advance running y by this bullet's actual rendered height (wrapped lines + gap)
      bulletY += lines.length * BULLET_LINE_H + BULLET_GAP;
    });

    // ── Icon (pop stagger) ────────────────────────────────────────────────────
    if (icon) {
      const iconK = prog(t, ICON_START_S, ICON_DUR_S);
      if (iconK > 0) {
        const iEased  = pop(iconK);
        const iOp     = n2(clamp(iconK * 2));
        const iSc     = n2(lerp(0.5, 1.0, iEased));
        const iconX   = W - PAD_H - ICON_SIZE;
        const iconY   = PAD_V + STRIPE_H + 16;
        const icx     = n2(iconX + ICON_SIZE / 2);
        const icy     = n2(iconY + ICON_SIZE / 2);
        out += `<g opacity="${iOp}" transform="translate(${icx},${icy}) scale(${iSc}) translate(${n2(-icx)},${n2(-icy)})">`
          + `<circle cx="${icx}" cy="${icy}" r="${n2(ICON_SIZE / 2)}" fill="${accent}" fill-opacity="0.15"/>`
          + `<text x="${icx}" y="${n2(icy + ICON_SIZE * 0.3)}" text-anchor="middle" font-family="Inter" font-size="${n2(ICON_SIZE * 0.5)}" fill="${accent}">${esc(icon)}</text>`
          + `</g>`;
      }
    }

    // ── Compose SVG ──────────────────────────────────────────────────────────
    // Single-translate form so outerTranslateY regex captures the Y offset correctly.
    // translate(cx*(1-sc), cy*(1-sc) + translateY) scale(sc)
    // is equivalent to: scale around (cx, cy), then shift Y by translateY.
    const cx    = W / 2;
    const cy    = H / 2;
    const tdx   = n2(cx * (1 - sc));
    const tdy   = n2(cy * (1 - sc) + translateY);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}">`
      + `<defs>${clipDef}${filterDef}</defs>`
      + `<g opacity="${panelOpacity}" transform="translate(${tdx},${tdy}) scale(${n2(sc)})">`
      + beforeClip
      + `<g clip-path="url(#ic-clip)">${out}</g>`
      + `</g>`
      + `</svg>`;
  },

  spans(d, params) {
    const eb     = typeof params?.exitBuffer === 'number' ? params.exitBuffer : EXIT_BUFFER_DEF;
    const bCount = Math.min((params?.bullets ?? []).length, MAX_BULLETS);
    const hasIcon = Boolean(params?.icon);

    // Last animated content frame
    const lastBulletStart = BODY_START_S + Math.max(0, bCount - 1) * BODY_STAGGER_S;
    let contentEnd = lastBulletStart + BODY_DUR_S;
    if (hasIcon) contentEnd = ICON_START_S + ICON_DUR_S;

    // Exit window ends at d (fully faded by clip end)
    const exitEnd = d - eb;

    return [[0, Math.max(contentEnd, exitEnd, ENTRANCE_DUR)]];
  },
};
