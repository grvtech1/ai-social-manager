// Canvases that only remember what was drawn on them: `drawn` = [{ from, sx, sw, rows, x, to }], which rows of what, and the rows of the canvas they land on.
import assert from 'node:assert/strict';

/** `el` as a canvas that remembers; its pixels are all of one value. */
export function remembering(el) {
  let m = [1, 0, 0, 1, 0, 0];
  const kept = [];
  const move = (x, y) => { m = [m[0], m[1], m[2], m[3], m[4] + m[0] * x, m[5] + m[3] * y]; };
  const ctx = {
    canvas: el, setTransform(...next) { m = next; }, translate: move, scale(x, y) { m = [m[0] * x, 0, 0, m[3] * y, m[4], m[5]]; },
    save() { kept.push(m); }, restore() { m = kept.pop(); }, fillRect() {}, createLinearGradient: () => ({ addColorStop() {} }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }),
    drawImage(from, ...n) {
      const [sx, sy, sw, sh, dx, dy, dw, dh] = n.length === 8 ? n : [0, 0, from.width, from.height, ...n];
      el.drawn.push({ from, sx, sw, rows: [sy, sy + sh], x: [m[0] * dx + m[4], m[0] * (dx + dw) + m[4]], to: [m[3] * dy + m[5], m[3] * (dy + dh) + m[5]] });
    },
  };
  return Object.assign(el, { width: 0, height: 0, drawn: [], getContext: () => ctx });
}

/** Where row `row` of the picture `from` lies on a canvas, in rows of the finished frame. */
export const rowOn = (el, from, row) => el.drawn.filter((d) => d.from === from && row >= Math.min(...d.rows) && row <= Math.max(...d.rows))
  .map((d) => ((d.to[0] + ((row - d.rows[0]) / (d.rows[1] - d.rows[0])) * (d.to[1] - d.to[0])) / el.height) * 1920);
export const near = (got, want) => assert.ok(got.some((y) => Math.abs(y - want) < 0.6), `${got.map((y) => y.toFixed(1))} for ${want}`);
