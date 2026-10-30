// Card-panel SVG helpers — single source of truth for style-fidelity rendering.
// Browser + Node safe: no Date / Math.random / fetch / @keyframes / animation: / foreignObject.
// No imports from src/media — every move and preview.js can use this directly.
// Relative imports only (nothing from outside src/moves).

// Neo-Pop constants (must match card-style.js):
//   ink: '#111111' — black outline and offset shadow
//   outlineWidth: 8 px
//   offsetSize: 18 px
const NEO_INK       = '#111111';
const NEO_OUTLINE   = 8;
const NEO_OFFSET_PX = 18;

const n2 = (v) => Math.round(v * 100) / 100;

// ── Helpers ───────────────────────────────────────────────────────────────────

/** L1: Validate that filterId contains only [A-Za-z0-9_-] to prevent SVG id/url() injection. */
function assertSafeFilterId(filterId) {
  if (!/^[A-Za-z0-9_-]+$/.test(filterId)) {
    throw new Error(`filterId must match [A-Za-z0-9_-]+; got: "${filterId}"`);
  }
}

// ── Exports ───────────────────────────────────────────────────────────────────

/**
 * How many extra canvas pixels the given token set needs on the right and
 * bottom edges to fit the neo hard-offset shadow rect.
 *
 * @param {object|null} tokens  Token set from styleTokens().
 * @returns {number}  18 for neo ('outline-offset'), 0 for all other styles.
 */
export function panelPad(tokens) {
  return tokens?.panelKind === 'outline-offset' ? NEO_OFFSET_PX : 0;
}

/**
 * SVG `<filter>` definition string for the panel's drop shadow.
 * Returns an empty string for neo (it uses a hard-offset rect, not a filter).
 *
 * The shadow geometry (dx/dy/stdDeviation) is taken from the pre-merged
 * `shadowSpec` — typically `tokens.mainCardShadow` or `tokens.accentShadow`.
 * The flood-color and flood-opacity are overridden with the style's own
 * shadow colours when present.
 *
 * @param {object} tokens    Token set from styleTokens().
 * @param {string} filterId  Unique id for the `<filter>` element in this SVG.
 * @param {object|null} [shadowSpec]  Shadow geometry to use; defaults to
 *                                    tokens.mainCardShadow.
 * @returns {string}
 */
export function panelFilterDef(tokens, filterId, shadowSpec = null) {
  assertSafeFilterId(filterId);
  if (!tokens || tokens.panelKind === 'outline-offset') return '';
  const spec = shadowSpec ?? tokens.mainCardShadow;
  if (!spec) return '';
  const color   = tokens.shadow?.color   ?? spec.color   ?? '#000000';
  const opacity = tokens.shadow?.opacity ?? spec.opacity ?? 0.3;
  return `<filter id="${filterId}" x="-20%" y="-40%" width="140%" height="200%">`
    + `<feDropShadow dx="${spec.dx}" dy="${spec.dy}" stdDeviation="${spec.stdDeviation}" `
    + `flood-color="${color}" flood-opacity="${opacity}"/>`
    + `</filter>`;
}

/**
 * SVG elements for a card panel background.
 *
 * Returns `{ beforeClip: string, background: string }`:
 *   beforeClip  — elements drawn BEFORE the clip group (neo's hard offset
 *                 shadow rect, or an empty string for other styles).
 *   background  — the panel face rect drawn INSIDE the clip group.
 *
 * For `outline-offset` (neo):
 *   - `beforeClip`: a solid black rect at (x+18, y+18) — the hard shadow.
 *   - `background`: a seeded-paper-coloured rect with an 8px black outline.
 *
 * For `soft` (blue) and `gradient` (pink):
 *   - `beforeClip`: '' (shadow comes from a CSS filter, not a rect).
 *   - `background`: white (tokens.panel) rect, optionally with filter attr.
 *
 * @param {object} tokens     Token set from styleTokens().
 * @param {object} opts
 * @param {number} [opts.x=0]
 * @param {number} [opts.y=0]
 * @param {number} opts.w
 * @param {number} opts.h
 * @param {number} opts.r          Corner radius.
 * @param {number} [opts.seed=0]   Paper seed; drives neo paper selection.
 * @param {string} [opts.filterId='psh']  Filter id for soft/gradient styles.
 * @returns {{ beforeClip: string, background: string }}
 */
export function panelElements(tokens, { x = 0, y = 0, w, h, r, seed = 0, filterId = 'psh' }) {
  assertSafeFilterId(filterId);
  if (tokens?.panelKind === 'outline-offset') {
    // Neo-Pop: hard offset shadow (black rect behind) + seeded bright paper + black outline.
    const papers = tokens.papers ?? ['#FFFFFF'];
    const idx    = Math.abs(Math.trunc(Number(seed) || 0)) % papers.length;
    const paper  = papers[idx];
    return {
      beforeClip: `<rect x="${n2(x + NEO_OFFSET_PX)}" y="${n2(y + NEO_OFFSET_PX)}" width="${n2(w)}" height="${n2(h)}" rx="${n2(r)}" fill="${NEO_INK}"/>`,
      background: `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${n2(r)}" fill="${paper}" stroke="${NEO_INK}" stroke-width="${NEO_OUTLINE}"/>`,
    };
  }

  // Soft (blue) or gradient (pink): white panel, optional feDropShadow filter.
  const panelFill  = tokens?.panel ?? '#FFFFFF';
  const filterAttr = tokens?.mainCardShadow ? ` filter="url(#${filterId})"` : '';
  return {
    beforeClip: '',
    background: `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${n2(r)}" fill="${panelFill}"${filterAttr}/>`,
  };
}
