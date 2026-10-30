// A minimal test-fixture move that satisfies the move contract without depending on any engine module.
// Used in tests for Slice 8 (api-moves, preview overlay) instead of the real lib/*.js moves.

export const move = {
  id: 'fixture-chip',
  version: 1,

  /** Param schema — same shape that a real move exports. */
  defaults: {
    text: { type: 'text', default: 'Hello', label: 'Label' },
    size: { type: 'number', default: 48, min: 16, max: 120, label: 'Size' },
    color: { type: 'select', default: 'blue', options: ['blue', 'green', 'red'], label: 'Color' },
  },

  /** Returns { ok } or throws with a message. */
  validate(params) {
    if (typeof params.text !== 'string' || params.text.length === 0) {
      throw new Error('text must be a non-empty string');
    }
    if (typeof params.size !== 'number' || params.size < 16 || params.size > 120) {
      throw new Error('size must be 16–120');
    }
    const colors = ['blue', 'green', 'red'];
    if (!colors.includes(params.color)) {
      throw new Error(`color must be one of ${colors.join(', ')}`);
    }
    return { ok: true };
  },

  /** Bounding box of the overlay in the 1080×1920 canvas. */
  size(params) {
    const s = params.size ?? move.defaults.size.default;
    return { w: s * 4, h: s * 1.6 };
  },

  /**
   * frame(t, d, params, style) → SVG string for one video frame.
   * t  = seconds since move start (0 … d)
   * d  = total move duration in seconds
   * params = validated params object
   * style  = { accent: string } from card style
   */
  frame(t, d, params, style = {}) {
    const text = params.text ?? move.defaults.text.default;
    const size = params.size ?? move.defaults.size.default;
    const color = style.accent ?? '#1C36D6';
    const alpha = Math.min(1, Math.min(t / 0.15, (d - t) / 0.15));
    const opacity = Math.max(0, Math.min(1, alpha)).toFixed(3);
    const { w, h } = move.size(params);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<rect x="0" y="0" width="${w}" height="${h}" rx="8" fill="${color}" opacity="${opacity}"/>` +
      `<text x="${w / 2}" y="${h * 0.65}" text-anchor="middle" font-size="${size}" fill="white" opacity="${opacity}">${text}</text>` +
      `</svg>`;
  },

  /**
   * spans(d, params) → [{ start, end }] — the time windows this move is active.
   * For this fixture: always active for the full duration.
   */
  spans(d, _params) {
    return [{ start: 0, end: d }];
  },
};
