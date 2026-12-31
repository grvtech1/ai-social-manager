// Where a caption of the video stands, how large its letters are and how wide its lines, which short ones are joined, and how they are divided on the seam while
// his clip or picture stands above him. The render (src/media/captions.js, over-captions.js) and the caption on the player of the Edit screen (cap.sample.js,
// cap.cues.js) both ask here, so what he sees is what is made. Pure; px of the 1080x1920 video, the width of a text comes in from outside.
// Where a caption ends and the next begins: cap.breaks.js.
import { ENDS, FLASH } from './cap.breaks.js';

const [W, H] = [1080, 1920];

// A caption shorter than this cannot be read ("Theek hai?" flashing by): it is joined to a neighbour.
export const MIN_CUE = 0.8;

// The edge round the letters, their shadow and the space between two of them.
export const CAPTION_OUTLINE = 7;
export const CAPTION_SHADOW = 3;
export const CAPTION_SPACING = 1;
export const CAPTION_POP = 1.08; // captions that pop need this much more room
const lineRoom = (w) => w * 0.97;

// Editor canvas controls use final-output coordinates, independent of proxy resolution.
// x is the text block's centre; y is its bottom. Scale changes the font before wrapping.
export function captionCanvasPosition(settings) {
  const position = settings.production.captions.position;
  // Setup's legacy named band remains supported. Only an editor object opts into coordinates.
  if (position === undefined || position === 'lower' || position === 'middle') return null;
  if (!position || !Number.isFinite(position.x) || position.x < 0 || position.x > 1 || !Number.isFinite(position.y) || position.y < 0 || position.y > 1 || !Number.isFinite(position.scale) || position.scale < 0.5 || position.scale > 1.5) throw new Error('Caption position needs x/y from 0 to 1 and scale from 0.5 to 1.5');
  return position;
}

export const captionFontSize = (settings, multiplier = 1) => Math.round(settings.production.captions.fontSize * multiplier * (captionCanvasPosition(settings)?.scale ?? 1));
export const captionLineWidth = (settings, frame) => Math.min(lineRoom(frame.w), captionCanvasPosition(settings) ? W - settings.production.safeArea.left - settings.production.safeArea.right - 2 * (CAPTION_OUTLINE + CAPTION_SHADOW) : Infinity);

/** How wide the app makes the lines of a caption it breaks itself: at a place he chose, only as wide as keeps the letters at their size (captionPlacement makes a wider caption smaller). */
export function captionRoom(settings, frame) {
  const room = captionLineWidth(settings, frame);
  return captionCanvasPosition(settings) ? room / (settings.production.captions.popScale ? CAPTION_POP : 1) - 20 * CAPTION_SPACING : room;
}

/**
 * A split video (splitFrame): does the chosen caption place reach into your half? Your face is there and is not
 * measured. Judged on one line of the video's own size, so a bigger key word does not sit at another height.
 */
export function reachesYourHalf(settings, frame) {
  const position = captionCanvasPosition(settings);
  if (!frame.seamY || !position) return false;
  const block = Math.ceil(captionFontSize(settings) * 1.3 + CAPTION_OUTLINE * 2 + CAPTION_SHADOW);
  return frame.order === 'clipTop' ? position.y * H > frame.captionBottom : position.y * H - block < frame.captionTop;
}

/**
 * Place the complete glyph block below a measured neck/chin, in output pixels. The render
 * supplies faceBottom after its crop/zoom; source-space coordinates must never be guessed here.
 * A cue's own placement wins (mixed split/full-frame scenes use different bands). When the
 * lower band cannot hold readable text, use a measured above-head band or reserve a header.
 * The latter must be applied to the complete picture by the final compositor.
 */
export function captionPlacement(cue, { settings, frame, fontSize, lineCount = 1, scale = 1, widthAtSize = null, headerHeight = 0, block = null }) {
  const explicit = Number.isFinite(cue?.marginV) && cue.marginV > 0 ? H - cue.marginV : frame.captionBottom;
  const faceBottom = cue?.faceBottom ?? frame.faceBottom;
  const requested = Number.isFinite(fontSize) ? fontSize : settings.production.captions.fontSize;
  const position = captionCanvasPosition(settings);
  const factor = Math.max(1, lineCount) * 1.3 * Math.max(1, scale);
  // A moving look (capfx) brings its own block: how high and wide it stands at a size, its paper, box and rise counted. It is made smaller until it
  // fits. On the seam it is never taller than the plain captions are there: the band for one line, their own height for more.
  const heightOf = (size) => (block ? Math.ceil(block.height(size)) : Math.ceil(size * factor + CAPTION_OUTLINE * 2 + CAPTION_SHADOW));
  const onSeam = Boolean(frame.seamY) || (Number.isFinite(cue?.marginV) && cue.marginV > 0);
  const band = block && onSeam ? (frame.seamY ? frame.captionBottom - frame.captionTop : Math.round(captionFontSize(settings) * 1.3 + 44)) : Infinity;
  const plain = captionFontSize(settings) * Math.max(1, lineCount) * 1.3 * (settings.production.captions.popScale ? CAPTION_POP : 1);
  const seamRoom = Math.max(band, Math.ceil(plain + CAPTION_OUTLINE * 2 + CAPTION_SHADOW));
  // Too wide makes it smaller only down to the plain captions' own floor: one very long word (a link) runs over and is said not to fit, as there.
  const fitted = (most, room) => {
    let size = most;
    const tooWide = () => size > Math.min(48, most) && block.width(size) > W - settings.production.safeArea.left - settings.production.safeArea.right;
    while (size > 0 && (heightOf(size) > Math.min(room, seamRoom) || tooWide())) size -= 1;
    return size;
  };
  if (!Number.isFinite(faceBottom) && !position && !headerHeight) {
    // Simple placement (no face, no canvas position, no header): derive bottom/height from the
    // same formula fitBand uses so callers (placements array, QC check) always get finite values.
    const size = block ? fitted(requested, Infinity) : requested;
    return { marginV: Math.round(H - explicit), fontSize: size, adjusted: size !== requested, positioned: false, bottom: explicit, height: heightOf(size) };
  }
  if (Number.isFinite(faceBottom) && (faceBottom < 0 || faceBottom >= H)) throw new Error('The measured face boundary is outside the output frame');
  if (position && requested < 24) throw new Error('Caption scale makes the text smaller than 24 output pixels; increase the size or scale');
  const safeTop = settings.production.safeArea.top;
  const safeBottom = H - settings.production.safeArea.bottom;
  // a place that reaches into your half of a split video stays on the seam (the screen half takes any place)
  const reaches = reachesYourHalf(settings, frame) || Boolean(block && position && frame.seamY && frame.order !== 'clipTop' && position.y * H - heightOf(requested) < frame.captionTop);
  const seamLocked = reaches || (Number.isFinite(cue?.marginV) && cue.marginV > 0);
  const bottomLimit = position && seamLocked ? Math.min(safeBottom, explicit) : safeBottom;
  const gap = 18 + CAPTION_OUTLINE + CAPTION_SHADOW;
  const lowerBoundary = Number.isFinite(faceBottom) ? Math.max(safeTop, faceBottom + gap) : safeTop;
  const safeLeft = settings.production.safeArea.left;
  const safeRight = W - settings.production.safeArea.right;
  const edge = CAPTION_OUTLINE + CAPTION_SHADOW;
  const fitBand = (top, limit, wantedBottom, fallback = null, reserved = 0) => {
    let size = block ? fitted(requested, limit - top) : Math.min(requested, Math.floor((limit - top - CAPTION_OUTLINE * 2 - CAPTION_SHADOW) / factor));
    // Fallback bands are concrete positioned blocks, with the same real glyph measurement
    // as a canvas position. Never move a too-wide block outside the safe edges.
    if (!block && (position || fallback) && widthAtSize) while (size > 0 && widthAtSize(size) + edge * 2 > safeRight - safeLeft) size -= 1;
    if (size < Math.min(reserved ? 24 : 48, requested)) return null;
    const height = heightOf(size);
    const bottom = Math.min(limit, Math.max(wantedBottom, top + height));
    const width = block ? block.width(size) - edge * 2 : widthAtSize ? widthAtSize(size) : frame.w;
    const halfWidth = Math.min(safeRight - safeLeft, width + edge * 2) / 2;
    const wantedX = position ? position.x * W : (safeLeft + safeRight) / 2;
    const x = Math.min(safeRight - halfWidth, Math.max(safeLeft + halfWidth, wantedX));
    return { marginV: Math.round(H - bottom), fontSize: size, adjusted: bottom !== explicit || size !== requested, positioned: Boolean(position || fallback), x: Math.round(x * 10) / 10, bottom: Math.round(bottom * 10) / 10, width, height, seamLocked, ...(fallback ? { fallback, headerHeight: reserved, bandTop: top, bandBottom: limit } : {}) };
  };
  const reserveForBlock = () => Math.min(H - 320, Math.ceil((safeTop + heightOf(requested) + gap + 24) / 2) * 2);
  if (headerHeight) {
    // Another cue may have requested the initial header with fewer lines or a smaller
    // kinetic scale. Promote the shared header to the largest requested readable block.
    const reserved = Math.max(headerHeight, reserveForBlock());
    const placed = fitBand(safeTop, reserved - gap, reserved - gap, 'header', reserved);
    if (!placed) throw new Error('The configured caption safe area cannot hold readable text in the reserved header');
    return placed;
  }
  // Keep safe seams and creator positions when they fit. In particular, a normal split
  // caption does not jump into its presenter half because another band is available.
  const below = fitBand(lowerBoundary, bottomLimit, position && !seamLocked ? position.y * H : explicit);
  if (below) return below;
  const faceTop = cue?.faceTop ?? frame.faceTop;
  if (!seamLocked && !(cue?.upperBandOccupied ?? frame.upperBandOccupied) && Number.isFinite(faceTop) && faceTop >= 0 && faceTop < faceBottom) {
    const above = fitBand(safeTop, faceTop - gap, faceTop - gap, 'above-head');
    if (above) return above;
  }
  // No reliable empty band: contain the whole composition under a readable caption header.
  // The builders promote this to ALL cues, so none retain pre-transform face coordinates.
  const reserved = reserveForBlock();
  const placed = fitBand(safeTop, reserved - gap, reserved - gap, 'header', reserved);
  if (!placed) throw new Error('The configured caption safe area cannot hold readable text in the reserved header');
  return placed;
}

/**
 * Captions on screen too briefly to read (under MIN_CUE) take the next caption along, or join the
 * one before, when the two still fit (`fits(text)`), sit at the same height, follow on within
 * `maxGap` seconds and are one sentence; otherwise they stay (QC still names a caption too fast to read). A new list.
 */
export function mergeShortCues(cues, { fits, minSeconds = MIN_CUE, maxGap = 0.3 } = {}) {
  const short = (c) => c.end - c.start < minSeconds;
  // Never across a change of height, nor between a caption he moved in time and one that stays (edit/captions.js markShifts).
  // Two sentences stand together only when one of them is over in a flash.
  const one = (a, b) => !ENDS.test(a.text) || Math.min(a.end - a.start, b.end - b.start) < FLASH;
  const can = (a, b) => b.start - a.end <= maxGap && one(a, b) && (a.marginV ?? null) === (b.marginV ?? null) && (a.shift ?? 0) === (b.shift ?? 0) && fits(`${a.text} ${b.text}`);
  const join = (a, b) => {
    const { wordTimes: _w, ...rest } = a;
    const wordTimes = a.wordTimes && b.wordTimes ? [...a.wordTimes, ...b.wordTimes] : null;
    return { ...rest, end: Math.max(a.end, b.end), text: `${a.text} ${b.text}`, ...(wordTimes ? { wordTimes } : {}) };
  };
  const out = [];
  // A short caption that could not take the next one along joins the one before it.
  const settleLast = () => {
    if (out.length >= 2 && short(out.at(-1)) && can(out.at(-2), out.at(-1))) out.splice(-2, 2, join(out.at(-2), out.at(-1)));
  };
  for (const cue of cues) {
    const prev = out.at(-1);
    if (prev && short(prev) && can(prev, cue)) {
      out[out.length - 1] = join(prev, cue);
      continue;
    }
    settleLast();
    out.push(cue);
  }
  settleLast();
  return out;
}

// ---- the captions while his clip or picture stands above him ----
const AT_LEAST = 0.1; // seconds each part of a divided caption stays
const tokens = (text) => String(text).split(/\s+/).filter(Boolean);

/** The words of a caption with their times: as measured, else its time shared out by their length. */
function timedWords(cue) {
  const texts = tokens(cue.text);
  if (cue.wordTimes?.length === texts.length) return texts.map((text, i) => ({ text, start: cue.wordTimes[i].start, end: cue.wordTimes[i].end }));
  const share = texts.map((t) => t.length + 2);
  const each = (cue.end - cue.start) / (share.reduce((a, b) => a + b, 0) || 1);
  const at = (i) => cue.start + share.slice(0, i).reduce((a, b) => a + b, 0) * each;
  return texts.map((text, i) => ({ text, start: at(i), end: at(i + 1) }));
}

/** The stretch the second `t` lies in: one of `spans` (its number), or the time between two of them (null). */
function stretchAt(spans, t) {
  const n = spans.findIndex(([a, b]) => t >= a && t < b);
  if (n >= 0) return { n, from: spans[n][0], to: spans[n][1] };
  return { n: null, from: Math.max(-Infinity, ...spans.map(([, b]) => b).filter((b) => b <= t)), to: Math.min(Infinity, ...spans.map(([a]) => a).filter((a) => a > t)) };
}

const within = (t, from, to) => Math.min(Math.max(t, from), to);
/** `words` as one caption from `start` to `end`. */
const captionOf = (words, start, end, timed) => ({
  start, end, text: words.map((w) => w.text).join(' '), ...(timed ? { wordTimes: words.map((w) => ({ start: within(w.start, start, end), end: within(w.end, start, end) })) } : {}),
});

/**
 * One caption divided at the edges of the stretches: [{ n, cue }]. A word counts at its middle, held inside the caption's own
 * time: a caption he moved (captions.js moveShifted) can be over before its last word is said.
 */
function divided(cue, spans, chunksOf) {
  const edge = Math.min(AT_LEAST, (cue.end - cue.start) / 2); // of a caption of a moment: its middle
  const inside = (t) => within(t, cue.start + edge, cue.end - edge);
  const groups = timedWords(cue).reduce((all, word) => {
    const stretch = stretchAt(spans, inside((word.start + word.end) / 2));
    const last = all.at(-1);
    return last?.stretch.n === stretch.n && last.stretch.from === stretch.from ? [...all.slice(0, -1), { ...last, words: [...last.words, word] }] : [...all, { stretch, words: [word] }];
  }, []);
  const timed = Boolean(cue.wordTimes);
  const firstOf = (group) => inside(group.words[0].start);
  return groups.flatMap(({ stretch: { n, from, to }, words }, g) => {
    const end = Math.min(to, groups[g + 1] ? firstOf(groups[g + 1]) : cue.end);
    const start = Math.max(from, g ? Math.min(firstOf(groups[g]), end - AT_LEAST) : cue.start);
    if (n === null) return [{ n, cue: { ...cue, wordTimes: undefined, ...captionOf(words, start, end, timed) } }];
    const lines = chunksOf(words).map((line) => line.length);
    const firsts = lines.map((_, i) => lines.slice(0, i).reduce((a, b) => a + b, 0));
    const least = Math.min(AT_LEAST, (end - start) / lines.length);
    const starts = firsts.map((first, i) => (i ? Math.min(Math.max(words[first].start, start + least * i), end - least * (lines.length - i)) : start));
    return lines.map((count, i) => ({ n, cue: captionOf(words.slice(firsts[i], firsts[i] + count), starts[i], starts[i + 1] ?? end, timed) }));
  });
}

/** A caption that waits until the file above him has come in, and goes before it leaves: `first` and `last` seconds of the stretch without one. */
function held(cue, [from, to, marginV, [first, last] = [0, 0]]) {
  const start = Math.max(cue.start, Math.min(from + first, cue.end - AT_LEAST));
  const end = Math.min(cue.end, Math.max(to - last, start + AT_LEAST));
  return { ...cue, marginV, start, end, ...(cue.wordTimes ? { wordTimes: cue.wordTimes.map((w) => ({ start: within(w.start, start, end), end: within(w.end, start, end) })) } : {}) };
}

/**
 * `cues` with those inside `spans` ([start, end, marginV, hold], seconds, in order) under the file above him: `marginV` px from the bottom, one line each;
 * hold (over.shape.js holdOf): how long none stands there at its start and its end.
 * chunksOf(words) -> the words of each caption of one row; fits(text): it is one row. The same list when there is no span.
 */
export function seamCues(cues, spans, { chunksOf, fits }) {
  if (!spans.length) return cues;
  const parts = cues.flatMap((cue) => (spans.some(([a, b]) => a < cue.end && b > cue.start) ? divided(cue, spans, chunksOf) : [{ n: null, cue }]));
  const runs = parts.reduce((all, part) => {
    const last = all.at(-1);
    return last && part.n !== null && last.n === part.n ? [...all.slice(0, -1), { ...last, cues: [...last.cues, part.cue] }] : [...all, { n: part.n, cues: [part.cue] }];
  }, []);
  return runs.flatMap((run) => (run.n === null ? run.cues : mergeShortCues(run.cues.map((cue) => ({ ...cue, marginV: spans[run.n][2] })), { fits }).map((cue) => held(cue, spans[run.n]))));
}
