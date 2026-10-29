// Geometry-only fixture move for the pixel-match test.
//
// Uses only axis-aligned rectangles — no text, no rounded corners, no curves.
// Axis-aligned rects produce zero anti-aliased edge pixels, so the rendered output is
// expected to be bit-exact in both Resvg (server-side engine) and Chrome (browser canvas).
//
// Layout (192 × 80 pixels):
//   [           blue background (full)           ]
//   [    white inner-left    | (gap) | orange inner-right ]
//     x:16-80, y:16-64           x:112-176, y:16-64
//
// Opacity fades in over the first 0.15 s and fades out over the last 0.15 s.

export const move = {
  id: 'pixel-match-move',
  version: 1,
  defaults: {},
  validate(_params) { return { ok: true }; },
  /** Fixed 192 × 80 px box — integer dimensions prevent SVG ↔ PNG rounding drift. */
  size(_params) { return { w: 192, h: 80 }; },
  /**
   * Three solid rects at the requested opacity.
   * @param {number} t  seconds since move start (0 … d)
   * @param {number} d  total move duration in seconds
   */
  frame(t, d, _params, _style = {}) {
    const alpha = Math.min(1, Math.min(t / 0.15, (d - t) / 0.15));
    const opacity = Math.max(0, alpha).toFixed(3);
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" width="192" height="80" viewBox="0 0 192 80">' +
      `<rect x="0" y="0" width="192" height="80" fill="#1C36D6" opacity="${opacity}"/>` +
      `<rect x="16" y="16" width="64" height="48" fill="white" opacity="${opacity}"/>` +
      `<rect x="112" y="16" width="64" height="48" fill="#FF6B2B" opacity="${opacity}"/>` +
      '</svg>'
    );
  },
  spans(d, _params) { return [{ start: 0, end: d }]; },
};
