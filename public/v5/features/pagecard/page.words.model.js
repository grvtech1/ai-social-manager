// The words of a captured page, as GET /api/assets/:id/page gives them: [text, x, y, width, height, block] in page CSS px.
// The twin of src/media/page-text.js: the server looks for a mark's words again, so both must compare words alike. Pure.

const QUOTES = /[‘’‚‛′`]/g;
const DQUOTES = /[“”„‟″«»]/g;
const DASHES = /[‐‑‒–—―−]/g;
const LEAD = /^[^\p{L}\p{N}$₹€£#@]+/u;
const TRAIL = /[^\p{L}\p{N}%]+$/u;

export const normToken = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(QUOTES, "'").replace(DQUOTES, '"').replace(DASHES, '-').replace(LEAD, '').replace(TRAIL, '');
const tokensOf = (text) => String(text ?? '').split(/\s+/).map(normToken).filter(Boolean);

/** { start, end } (word numbers, end not included) of `text` on the page: the place nearest to `near`, else the first; null = not there. */
export function findOnPage(words, text, near = null) {
  const want = tokensOf(text);
  if (!want.length) return null;
  const have = words.map((w, i) => ({ t: normToken(w[0]), i })).filter((w) => w.t);
  const hits = [];
  for (let j = 0; j + want.length <= have.length; j += 1) {
    if (want.every((t, k) => have[j + k].t === t)) hits.push({ start: have[j].i, end: have[j + want.length - 1].i + 1 });
  }
  if (!hits.length) return null;
  return Number.isFinite(near) ? hits.reduce((best, h) => (Math.abs(h.start - near) < Math.abs(best.start - near) ? h : best)) : hits[0];
}

/** One box [x, y, w, h] per printed line for the words start..end, as the video draws the marker. */
export function lineRects(words, start, end) {
  const lines = [];
  for (const [, x, y, w, h] of words.slice(start, end)) {
    const middle = y + h / 2;
    const at = lines.length - 1;
    const line = lines[at];
    if (line && Math.abs(middle - line.middle) <= Math.max(h, line.h) * 0.5 && x >= line.lastX - 2) {
      lines[at] = { ...line, x1: Math.max(line.x1, x + w), y0: Math.min(line.y0, y), y1: Math.max(line.y1, y + h), lastX: x };
    } else {
      lines.push({ x0: x, y0: y, x1: x + w, y1: y + h, middle, h, lastX: x });
    }
  }
  return lines.map((l) => [l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0]);
}

/** The number of the word under a press at (x, y), else of the nearest one within `reach` px; -1 when the press was on blank page. */
export function wordAt(words, x, y, reach = 30) {
  let best = -1;
  let bestAt = reach;
  words.forEach(([, wx, wy, ww, wh], i) => {
    const d = Math.hypot(Math.max(wx - x, 0, x - (wx + ww)), Math.max(wy - y, 0, y - (wy + wh)) * 2);
    if (d < bestAt) {
      best = i;
      bestAt = d;
    }
  });
  return best;
}

/** The page's own words from one word to another, in either order. */
export function textBetween(words, a, b) {
  const [from, to] = a <= b ? [a, b] : [b, a];
  return { start: from, text: words.slice(from, to + 1).map((w) => w[0]).join(' ').trim() };
}

/** The words of a spoken line that a mark can be drawn at, each once, without the marks of writing around them. */
export const spokenWords = (line) => Object.freeze([...new Set(String(line ?? '').split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '')).filter((w) => w.length > 1 && w.length <= 40))]);
