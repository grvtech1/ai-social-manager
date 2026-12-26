// Made-up data for the footage-fx tests: a 15 s upright video, a word every 0.3 s, one change of picture at 10 s.
export const clip = (extra = {}) => ({ frames: 450, cuts: [300], ...extra });

/** Word k starts at k * 0.3 s (frame 9 * k) and lasts 0.2 s (6 frames). */
export const WORDS = Array.from({ length: 50 }, (_, k) => ({ takeId: 'tk_a', index: k, sceneId: 's1', start: k * 0.3, end: k * 0.3 + 0.2 }));

export const anchor = (firstWord, lastWord = firstWord, extra = {}) => ({
  sceneId: 's1', takeId: 'tk_a', firstWord, lastWord, from: firstWord * 0.3, to: lastWord * 0.3 + 0.2, heard: 'word', lead: 0, lag: 0, ...extra,
});

const effect = (name) => (id, firstWord, lastWord = firstWord, size = 'medium', params = {}) => ({ id, effect: name, v: 1, anchor: anchor(firstWord, lastWord), params: { size, ...params }, by: 'owner' });
export const zoom = effect('zoom');
export const push = effect('push');
export const snap = effect('snap');
export const whip = (id, firstWord, lastWord = firstWord, params = {}) => ({ id, effect: 'whip', v: 1, anchor: anchor(firstWord, lastWord), params, by: 'owner' });

export const PAGE = Object.freeze({ width: 1800, height: 1800 });

/**
 * A passage as the app gives it: word boxes of a printed page, `lines` as [words, word width]. `lengths` shortens a line
 * (a heading or a paragraph end) by keeping that share of the widest line's words narrower.
 */
export function passageOf(lines, { lengths = [], h = 36, pitch = 53, gap = 12, x = 260, y = 900 } = {}) {
  const words = lines.flatMap(([count, width], row) => Array.from({ length: count }, (_, i) => {
    const w = Math.round(width * (lengths[row] ?? 1));
    return { x: x + i * (w + gap), y: y + row * pitch, w, h };
  }));
  const right = Math.max(...words.map((b) => b.x + b.w));
  return { passage: { x, y, w: right - x, h: (lines.length - 1) * pitch + h }, words };
}

/** What the app hands in with a printed effect: the page and its boxes, or boxes on the picture itself. */
export const ON_PAGE = Object.freeze({ page: { ref: 'report', ...PAGE }, box: passageOf([[9, 130], [8, 130], [3, 130]]) });
export const ON_SCREEN = Object.freeze({ box: { words: [{ x: 240, y: 520, w: 260, h: 70 }, { x: 520, y: 520, w: 310, h: 70 }] } });
export const given = (name) => ({ page: ON_PAGE, wallpage: ON_PAGE, marker: ON_SCREEN, circle: ON_SCREEN }[name] ?? {});
