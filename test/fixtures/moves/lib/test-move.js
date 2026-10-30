// Fixture move for testing P4 scene cards.
// Implements the full move contract so all contract tests pass without the real moves library.
// NOT for production use.
//
// Contract: { id, version, defaults, validate(params), size(params), frame(t, d, params, style), spans(d, params) }
//   frame(t, d, params, style) → SVG string  (pure, deterministic, no Math.random, no Date)

const DEFAULT_PARAMS = {
  heading: 'Test',
  items: [],
};

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const move = {
  id: 'test-move',
  version: '1.0.0',

  defaults: { ...DEFAULT_PARAMS },

  validate(params) {
    const value = { ...DEFAULT_PARAMS, ...params };
    if (typeof value.heading !== 'string') {
      return { ok: false, issues: ['heading must be a string'] };
    }
    if (!Array.isArray(value.items)) {
      return { ok: false, issues: ['items must be an array'] };
    }
    return { ok: true, value };
  },

  size(_params) {
    return { w: 900, h: 400 };
  },

  /**
   * Pure SVG generator. No Math.random, no Date, no external refs — fully deterministic.
   * @param {number} t       Elapsed time in this scene (seconds from scene start)
   * @param {number} d       Scene duration (seconds)
   * @param {object} params  { heading, items }
   * @param {object} style   { primary, ink, paper }
   * @returns {string}       SVG markup
   */
  frame(t, d, params, style) {
    const p = d > 0 ? Math.min(1, t / d) : 0;
    const heading = esc(params?.heading ?? DEFAULT_PARAMS.heading);
    const items = Array.isArray(params?.items) ? params.items : [];
    const primary = esc(style?.primary ?? '#1C36D6');
    const ink = esc(style?.ink ?? '#161616');

    // Fade in over first 0.3 s of the scene
    const opacity = d > 0 ? Math.min(1, t / Math.min(0.3, d)) : 1;

    // Build item rows deterministically (items are laid out at fixed y offsets)
    const itemRows = items.map((item, i) => {
      const shown = p >= (i + 1) / (items.length + 1);
      const itemOpacity = shown ? 1 : 0;
      return `<text x="60" y="${240 + i * 56}" font-size="36" font-weight="700" fill="${ink}" opacity="${itemOpacity.toFixed(3)}">${esc(item)}</text>`;
    }).join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400" viewBox="0 0 900 400"><rect width="900" height="400" rx="20" fill="${primary}" opacity="${opacity.toFixed(3)}"/><text x="60" y="100" font-size="52" font-weight="900" fill="#ffffff">${heading}</text>${itemRows}</svg>`;
  },

  spans(d, params) {
    const items = Array.isArray(params?.items) ? params.items : [];
    if (!items.length) return [{ start: 0, end: Math.min(d, d), label: params?.heading ?? '' }];
    // One span per item, evenly distributed
    const step = d / (items.length + 1);
    return items.map((item, i) => ({
      start: step * (i + 1),
      end: Math.min(d, step * (i + 2)),
      label: item,
    }));
  },
};
