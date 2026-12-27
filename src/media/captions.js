// Captions: short burned-in chunks (ASS, positioned in the caption safe zone) plus
// sentence-level SRT/VTT files for platform upload and accessibility.
import { measure, wrapText, hasDevanagari } from './fonts.js';
import { W, H } from './slides.js';

// Invalidates masters made before measured face clearance and scaled glyph-block fitting.
export const CAPTION_LAYOUT_VERSION = 3;

const words = (t) => String(t).split(/\s+/).filter(Boolean);
// A caption shorter than this cannot be read ("Theek hai?" flashing by): it is joined to a neighbour.
export const MIN_CUE = 0.8;
// Reading speed above which a caption is named as too fast (characters a second, spaces aside):
// the script's own pace; captions of measured speech follow the voice, which may run faster.
const MAX_CPS = { estimated: 21, measured: 28 };
const keyOf = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The caption face (24 Oct: his words read weakly under the bold cards): Inter ExtraBold with a 7 px black outline, a
// 3 px shadow and 1 px letter spacing, so they read on the light card papers as well as over his face. Devanagari keeps
// Noto Sans Devanagari Bold. Lines are measured in the same weight, with room left for the letter spacing.
const CAPTION_WEIGHT = 800;
export const CAPTION_OUTLINE = 7;
export const CAPTION_SHADOW = 3;
export const CAPTION_SPACING = 1;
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

const SENTENCE_END = /[.!?…]["'’)]*$/;

/**
 * Split narration into display chunks of ≤ maxWords words. With `fitsLine`, a chunk is closed
 * before it would wrap, so burned-in captions stay on one line whenever a word allows it.
 * Chunks follow the sentences: a sentence end always closes the chunk, and the word that ends
 * a sentence may join a full chunk (one extra word, if it fits) rather than open the next
 * caption on its own in front of another sentence.
 */
export function chunkNarration(narration, { maxWords, maxCharsPerLine, maxLines, fitsLine = null }) {
  const out = [];
  let current = [];
  const fits = (text) => (fitsLine ? fitsLine(text) : text.length <= maxCharsPerLine * maxLines);
  const flush = () => {
    if (current.length) out.push(current.join(' '));
    current = [];
  };
  for (const w of words(narration)) {
    const candidate = [...current, w].join(' ');
    const tooWide = !fits(candidate);
    const closes = SENTENCE_END.test(w);
    if (current.length && (current.length >= maxWords + (closes ? 1 : 0) || tooWide)) flush();
    current.push(w);
    if (closes || (/[:;,]$/.test(w) && current.length >= 2)) flush();
  }
  flush();
  // A sentence's last word alone on screen flashes by and reads as a fragment ("milega."): it
  // takes the word before it along, when that word is in the same sentence and the pair fits.
  return out.reduce((acc, chunk) => {
    const prev = acc.at(-1);
    const prevWords = prev ? prev.split(' ') : [];
    const lone = !chunk.includes(' ') && SENTENCE_END.test(chunk);
    if (!lone || prevWords.length < 2 || SENTENCE_END.test(prev) || /[:;,]$/.test(prev)) return [...acc, chunk];
    const pair = `${prevWords.at(-1)} ${chunk}`;
    return fits(pair) ? [...acc.slice(0, -1), prevWords.slice(0, -1).join(' '), pair] : [...acc, chunk];
  }, []);
}

/** true when `text` fits the caption area in at most `maxLines` lines (as buildAss wraps it). */
export const cueFitter = (settings, frame, maxLines) => (text) => !wrapText(text, { size: captionFontSize(settings), weight: CAPTION_WEIGHT, maxWidth: captionLineWidth(settings, frame), maxLines }).overflow;

export function lineFitter(settings, frame) {
  const size = captionFontSize(settings);
  const max = Math.min(captionLineWidth(settings, frame), settings.production.captions.maxCharsPerLine * size * 0.62);
  return (text) => measure(text, size, CAPTION_WEIGHT) <= max;
}

/** Distribute a scene's speech time over chunks by character weight (plus a per-word beat). */
export function timeChunks(chunks, start, speechDuration) {
  const weights = chunks.map((c) => c.replace(/\s/g, '').length + words(c).length * 2);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let t = start;
  return chunks.map((text, i) => {
    const d = (speechDuration * weights[i]) / total;
    const cue = { start: t, end: t + d, text };
    t += d;
    return cue;
  });
}

/**
 * Caption chunks timed by real word timestamps (one entry per script word of the scene).
 * Each cue carries its words' times so the highlight follows the voice exactly.
 */
export function wordTimedCues(chunks, sceneWords, sceneEnd) {
  const cues = [];
  let k = 0;
  for (const text of chunks) {
    const n = words(text).length;
    const ws = sceneWords.slice(k, k + n);
    k += n;
    if (!ws.length) continue;
    cues.push({ start: ws[0].start, end: ws.at(-1).end, text, wordTimes: ws.map((w) => ({ start: w.start, end: w.end })) });
  }
  // Each cue stays up until the next one starts (no flicker in short pauses).
  for (let i = 0; i < cues.length; i += 1) cues[i].end = Math.max(cues[i].end, i + 1 < cues.length ? cues[i + 1].start : Math.min(sceneEnd, cues[i].end + 0.6));
  return cues;
}

/**
 * Captions on screen too briefly to read (under MIN_CUE) take the next caption along, or join the
 * one before, when the two still fit (`fits(text)`), sit at the same height and follow on within
 * `maxGap` seconds; otherwise they stay (QC still names a caption too fast to read). A new list.
 */
export function mergeShortCues(cues, { fits, minSeconds = MIN_CUE, maxGap = 0.3 } = {}) {
  const short = (c) => c.end - c.start < minSeconds;
  // Never across a change of height, nor between a caption he moved in time and one that stays (edit/captions.js markShifts).
  const can = (a, b) => b.start - a.end <= maxGap && (a.marginV ?? null) === (b.marginV ?? null) && (a.shift ?? 0) === (b.shift ?? 0) && fits(`${a.text} ${b.text}`);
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

/**
 * The words a caption colours as key terms: the script's pop-up words (each beat's word) and every
 * number, compared without case or punctuation. An empty set when there are none.
 */
export function captionKeyTerms(pkg) {
  const beatWords = (pkg.scenes ?? []).flatMap((s) => (s.beats ?? []).flatMap((b) => words(b.word ?? '')));
  const numbers = (pkg.scenes ?? []).flatMap((s) => words(s.narration ?? '').filter((w) => /\p{N}/u.test(w)));
  return new Set([...beatWords.filter((w) => keyOf(w).length >= 3), ...numbers].map(keyOf).filter(Boolean));
}

/** One entry per whitespace-separated token (a heard "word" can occasionally hold two). */
export function expandWords(ws) {
  return ws.flatMap((w) => {
    const parts = words(w.text);
    if (parts.length <= 1) return parts.length ? [{ text: parts[0], start: w.start, end: w.end }] : [];
    const step = (w.end - w.start) / parts.length;
    return parts.map((text, i) => ({ text, start: w.start + i * step, end: w.start + (i + 1) * step }));
  });
}

const LINE_CHARS = 42;
const joinText = (ws) => ws.map((x) => x.text).join(' ');

/**
 * ASS tags for the currently spoken word.
 * With popScale on: scale up to 108 % instantly, then ease back to 100 % in 80 ms — the
 * viewer's eye catches the word without it feeling jarring. The trailing reset (fscx100/fscy100
 * plus the normal colour) keeps every word that follows unaffected.
 * With popScale off: the current single-colour wrap, byte-identical to the pre-pop output.
 */
export function activeWordTag(word, active, normal, popScale) {
  if (popScale) {
    return `{\\fscx108\\fscy108\\t(0,80,\\fscx100\\fscy100)\\c${active}}${word}{\\fscx100\\fscy100\\c${normal}}`;
  }
  return `{\\c${active}}${word}{\\c${normal}}`;
}

// Highlight styles that draw a box use their own ASS style (BorderStyle 3 = opaque box, padded by Outline), switched
// in with \r for the spoken word and back with {\r}. \r also resets the font size, so the event's size is repeated.
const BOX_STYLES = { highlighter: 'Highlight', box: 'WordBox' };
const BOX_PAD = 10;

/** The spoken word, marked the way captions.highlightStyle says (colour = activeWordTag, unchanged). */
export function highlightTag(style, word, { active, normal, popScale, fontSize = null }) {
  const pop = popScale ? '\\fscx108\\fscy108\\t(0,80,\\fscx100\\fscy100)' : '';
  const fs = fontSize ? `\\fs${fontSize}` : '';
  if (style === 'underline') return `{${pop}\\u1\\c${active}}${word}{\\u0${popScale ? '\\fscx100\\fscy100' : ''}\\c${normal}}`;
  if (Object.hasOwn(BOX_STYLES, style)) return `{\\r${BOX_STYLES[style]}${fs}${pop}}${word}{\\r${fs ? `}{${fs}` : ''}}`;
  return activeWordTag(word, active, normal, popScale);
}

// The underline look writes each line twice: every letter's black edge is drawn over the underline of the letter before it, so the same line stands once more on
// the layer above, without edges. There the spoken word has a hairline of its own colour, which closes the 1 px (CAPTION_SPACING) between two letters.
const UNDERLINE_JOIN = 0.75;
const withoutEdges = (text, active) => `{\\bord0\\shad0}${text.replace('\\u1', `\\u1\\bord${UNDERLINE_JOIN}\\3c${active}`).replace('\\u0', '\\u0\\bord0')}`;

/** The ASS style lines a highlight style needs besides Caption (none for colour, underline and none). */
function highlightStyleLines(style, { fontName, fontSize, bold, active, marginL, marginR, marginV }) {
  const common = (name, text, box) => `Style: ${name},${fontName},${fontSize},${text},${text},${box},&H00000000,${bold},0,0,0,100,100,${CAPTION_SPACING},0,3,${BOX_PAD},0,2,${marginL},${marginR},${marginV},1`;
  if (style === 'highlighter') return [common('Highlight', '&H00111111', active)];            // dark text on the marker colour
  if (style === 'box') return [common('WordBox', '&H00FFFFFF', '&H33000000')];               // white text on an 80 % dark box
  return [];
}

/** Wrap words into lines of ≤ 42 characters (a single longer word gets its own line). */
const wrapLines = (ws) => ws.reduce((lines, w) => {
  const last = lines.at(-1);
  return last && joinText([...last, w]).length <= LINE_CHARS ? [...lines.slice(0, -1), [...last, w]] : [...lines, [w]];
}, []);

/**
 * SRT/VTT cues from what was actually said, the way a subtitler breaks them: at most two lines
 * of 42 characters, a new cue at each sentence end, and at a comma once a cue is half full —
 * so no cue overflows into a one-word orphan. Every word is kept.
 */
export function spokenSentenceCues(spokenScenes) {
  const toCue = (group) => ({ start: group[0].start, end: group.at(-1).end, text: wrapLines(group).map(joinText).join('\n') });
  return spokenScenes.flatMap((ws) => {
    const groups = ws.reduce((acc, w) => {
      const open = acc.at(-1);
      // Start a new cue when the open one is closed, or when this word would need a third line.
      const group = open && !open.closed && wrapLines([...open.words, w]).length <= 2 ? { words: [...open.words, w] } : null;
      const next = group ?? { words: [w] };
      const closed = /[.!?…]["'’)]*$/.test(w.text) || (/[,;:]$/.test(w.text) && joinText(next.words).length >= 35);
      return [...(group ? acc.slice(0, -1) : acc), { ...next, closed }];
    }, []);
    return groups.map((g) => toCue(g.words));
  });
}

function srtTime(s) {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = String(Math.floor(ms / 3_600_000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0');
  const sec = String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${sec},${String(ms % 1000).padStart(3, '0')}`;
}

export function toSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

export function toVtt(cues) {
  return `WEBVTT\n\n${cues.map((c) => `${srtTime(c.start).replace(',', '.')} --> ${srtTime(c.end).replace(',', '.')}\n${c.text}\n`).join('\n')}`;
}

/** Sentence-level cues (≤ 2 lines of 42 chars) for SRT/VTT export. */
export function sentenceCues(sceneTimings) {
  const cues = [];
  for (const sc of sceneTimings) {
    const sentences = (sc.narration.match(/[^.!?]+[.!?]*/g) ?? [sc.narration]).map((s) => s.trim()).filter(Boolean);
    const pieces = sentences.flatMap((s) => (s.length <= 84 ? [s] : chunkNarration(s, { maxWords: 14, maxCharsPerLine: 42, maxLines: 2 })));
    for (const cue of timeChunks(pieces, sc.start, sc.speech)) {
      const lines = [];
      let line = '';
      for (const w of words(cue.text)) {
        if ((line + ' ' + w).trim().length > 42 && line) {
          lines.push(line);
          line = w;
        } else line = `${line} ${w}`.trim();
      }
      lines.push(line);
      cues.push({ ...cue, text: lines.slice(0, 2).join('\n') });
    }
  }
  return cues;
}

export const assTime = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, '0')}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

export const assColour = (hex, alpha = '00') => `&H${alpha}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();
export const assEscape = (t) => String(t).replace(/\\/g, '＼').replace(/[{}]/g, '');

/**
 * Normalise a cue's text for use as an anchor: lowercase, collapse whitespace, trim, cap at 80 chars.
 * Used both when storing an override (to record the source cue's identity) and when matching
 * (to find the same cue after cue regeneration shifted indexes).
 */
export const normalizeAnchor = (text) =>
  String(text).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);

/**
 * Slice 4 (M2): Apply per-cue time and text overrides to a cues array.
 *
 * Matching strategy (resilient to cue regeneration):
 *   - NEW format (anchorText present): find the cue whose normalised text equals anchorText.
 *     If several match, pick the one whose start is nearest to anchorStartMs.
 *     If none match, skip with a Hinglish QC warning — the script or voice changed.
 *   - OLD format (no anchorText): fall back to index-based matching, but only apply if the
 *     cue at cueIndex still has the same normalised text as the override text (timing-only
 *     change). If the text at that index differs, the cue has shifted — skip with QC warning.
 *
 * Contract:
 *   - When overrides is falsy or empty the original cues array reference is returned unchanged,
 *     so buildAss/buildKineticAss output is byte-identical to a no-override call.
 *   - Never mutates the input array or any cue object (immutability rule).
 */
export function applyCaptionOverride(cues, overrides, issues = null) {
  if (!overrides?.length) return cues;

  const STALE_MSG = 'Caption edit is stale — the script or voice changed; redo the edit';
  // Map from resolved cue index → override entry
  const matched = new Map();

  for (const o of overrides) {
    if (o.anchorText) {
      // New format: match by anchor text, tie-break by distance from anchorStartMs.
      const candidates = [];
      for (let i = 0; i < cues.length; i++) {
        if (normalizeAnchor(cues[i].text) === o.anchorText) {
          candidates.push({ i, dist: Math.abs(Math.round(cues[i].start * 1000) - (o.anchorStartMs ?? 0)) });
        }
      }
      if (!candidates.length) {
        console.warn(`[QC] ${STALE_MSG} (anchor "${o.anchorText.slice(0, 30)}")`);
        issues?.push({ text: `Caption edit #${o.cueIndex + 1} not applied — script or voice changed; redo the edit`, severity: 'warn', reason: `anchor "${o.anchorText.slice(0, 30)}" not found` });
        continue;
      }
      candidates.sort((a, b) => a.dist - b.dist);
      matched.set(candidates[0].i, o);
    } else {
      // Old format (no anchor): apply only if the text at cueIndex still matches the override text
      // (i.e., it was a timing-only change when saved and the cue hasn't shifted since).
      const sourceCue = cues[o.cueIndex];
      if (!sourceCue) {
        console.warn(`[QC] ${STALE_MSG} (cueIndex ${o.cueIndex} out of range)`);
        issues?.push({ text: `Caption edit #${o.cueIndex + 1} not applied — script or voice changed; redo the edit`, severity: 'warn', reason: `cueIndex ${o.cueIndex} out of range` });
        continue;
      }
      if (normalizeAnchor(sourceCue.text) !== normalizeAnchor(o.text)) {
        console.warn(`[QC] ${STALE_MSG} (cueIndex ${o.cueIndex})`);
        issues?.push({ text: `Caption edit #${o.cueIndex + 1} not applied — script or voice changed; redo the edit`, severity: 'warn', reason: `text at cueIndex ${o.cueIndex} changed` });
        continue;
      }
      matched.set(o.cueIndex, o);
    }
  }

  if (!matched.size) return cues;
  return cues.map((cue, i) => {
    const o = matched.get(i);
    if (!o) return cue;
    // Normalise newlines then apply ASS escaping so override text cannot inject tags or control sequences.
    const normalised = String(o.text).replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return { ...cue, start: o.startMs / 1000, end: o.endMs / 1000, text: assEscape(normalised) };
  });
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
export function captionPlacement(cue, { settings, frame, fontSize, lineCount = 1, scale = 1, widthAtSize = null, headerHeight = 0 }) {
  const explicit = Number.isFinite(cue?.marginV) && cue.marginV > 0 ? H - cue.marginV : frame.captionBottom;
  const faceBottom = cue?.faceBottom ?? frame.faceBottom;
  const requested = Number.isFinite(fontSize) ? fontSize : settings.production.captions.fontSize;
  const position = captionCanvasPosition(settings);
  if (!Number.isFinite(faceBottom) && !position && !headerHeight) {
    // Simple placement (no face, no canvas position, no header): derive bottom/height from the
    // same formula fitBand uses so callers (placements array, QC check) always get finite values.
    const simpleHeight = Math.ceil(requested * Math.max(1, lineCount) * 1.3 * Math.max(1, scale) + CAPTION_OUTLINE * 2 + CAPTION_SHADOW);
    return { marginV: Math.round(H - explicit), fontSize: requested, adjusted: false, positioned: false, bottom: explicit, height: simpleHeight };
  }
  if (Number.isFinite(faceBottom) && (faceBottom < 0 || faceBottom >= H)) throw new Error('The measured face boundary is outside the output frame');
  if (position && requested < 24) throw new Error('Caption scale makes the text smaller than 24 output pixels; increase the size or scale');
  const safeTop = settings.production.safeArea.top;
  const safeBottom = H - settings.production.safeArea.bottom;
  // a place that reaches into your half of a split video stays on the seam (the screen half takes any place)
  const seamLocked = reachesYourHalf(settings, frame) || (Number.isFinite(cue?.marginV) && cue.marginV > 0);
  const bottomLimit = position && seamLocked ? Math.min(safeBottom, explicit) : safeBottom;
  const gap = 18 + CAPTION_OUTLINE + CAPTION_SHADOW;
  const lowerBoundary = Number.isFinite(faceBottom) ? Math.max(safeTop, faceBottom + gap) : safeTop;
  const factor = Math.max(1, lineCount) * 1.3 * Math.max(1, scale);
  const safeLeft = settings.production.safeArea.left;
  const safeRight = W - settings.production.safeArea.right;
  const edge = CAPTION_OUTLINE + CAPTION_SHADOW;
  const fitBand = (top, limit, wantedBottom, fallback = null, reserved = 0) => {
    let size = Math.min(requested, Math.floor((limit - top - CAPTION_OUTLINE * 2 - CAPTION_SHADOW) / factor));
    // Fallback bands are concrete positioned blocks, with the same real glyph measurement
    // as a canvas position. Never move a too-wide block outside the safe edges.
    if ((position || fallback) && widthAtSize) while (size > 0 && widthAtSize(size) + edge * 2 > safeRight - safeLeft) size -= 1;
    if (size < Math.min(48, requested)) return null;
    const height = Math.ceil(size * factor + CAPTION_OUTLINE * 2 + CAPTION_SHADOW);
    const bottom = Math.min(limit, Math.max(wantedBottom, top + height));
    const width = widthAtSize ? widthAtSize(size) : frame.w;
    const halfWidth = Math.min(safeRight - safeLeft, width + edge * 2) / 2;
    const wantedX = position ? position.x * W : (safeLeft + safeRight) / 2;
    const x = Math.min(safeRight - halfWidth, Math.max(safeLeft + halfWidth, wantedX));
    return { marginV: Math.round(H - bottom), fontSize: size, adjusted: bottom !== explicit || size !== requested, positioned: Boolean(position || fallback), x: Math.round(x * 10) / 10, bottom: Math.round(bottom * 10) / 10, width, height, seamLocked, ...(fallback ? { fallback, headerHeight: reserved, bandTop: top, bandBottom: limit } : {}) };
  };
  const reserveForBlock = () => Math.min(H - 320, Math.ceil((safeTop + Math.ceil(requested * factor + CAPTION_OUTLINE * 2 + CAPTION_SHADOW) + gap + 24) / 2) * 2);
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

export const captionPositionTag = (placement) => placement.positioned ? `{\\an2\\pos(${placement.x},${placement.bottom})}` : '';

/**
 * Build the ASS file. Each chunk is pre-wrapped with our own measurement so the layout is
 * exactly what QC checked; `keyTerms` (captionKeyTerms()) are coloured in the captions' key
 * colour, the word being spoken in their active colour. Returns {ass, issues} where issues lists
 * chunks that do not fit.
 */
export function buildAss(cues, { settings, frame, keyTerms = null, headerHeight = 0 }) {
  const cap = settings.production.captions;
  const capColors = cap.colors;
  const fontSize = captionFontSize(settings);
  const maxWidth = captionLineWidth(settings, frame);
  const issues = [];
  const fallbacks = [];
  // 29 Oct 2026 fix: per-cue placement boxes returned so QC reads the rendered placement
  // (including any promoted headerHeight) instead of re-calling captionPlacement separately.
  const placements = [];
  const anyDeva = cues.some((c) => hasDevanagari(c.text));
  // "Inter ExtraBold" is its own family (not bold); Devanagari's bold face is chosen by the Bold flag.
  const fontName = anyDeva ? 'Noto Sans Devanagari' : 'Inter ExtraBold';
  const bold = anyDeva ? -1 : 0;
  const active = assColour(capColors.active);
  const normal = assColour(capColors.text);
  const key = assColour(capColors.key);
  const highlight = cap.highlightStyle ?? 'colour';
  const shown = (t) => (keyTerms?.has(keyOf(t)) ? `{\\c${key}}${assEscape(t)}{\\c${normal}}` : assEscape(t));
  const events = cues.flatMap((c, i) => {
    const wrapped = wrapText(c.text, { size: fontSize, weight: CAPTION_WEIGHT, maxWidth, maxLines: cap.maxLines });
    if (/[\r\n]/.test(c.text) && String(c.text).split(/\r?\n/).some(line => !line.trim())) issues.push({ index: i, text: c.text, reason: 'an explicit caption line is empty; remove the extra line break' });
    if (wrapped.overflow) issues.push({ index: i, text: c.text, reason: 'does not fit the caption area' });
    // Measured speech (your recordings) is allowed to run a little faster than estimated chunks.
    const tooFast = c.text.replace(/\s/g, '').length / Math.max(0.01, c.end - c.start) > (c.wordTimes ? MAX_CPS.measured : MAX_CPS.estimated);
    if (tooFast) issues.push({ index: i, text: c.text, reason: 'on screen too briefly to read comfortably', severity: 'warn' });
    const widest = Math.max(...wrapped.lines.map((l) => measure(l, fontSize, CAPTION_WEIGHT)));
    if (widest > maxWidth) issues.push({ index: i, text: c.text, reason: 'wider than the safe area' });
    const lineWords = wrapped.lines.map((l) => words(l));
    const all = lineWords.flat();
    // A caption may sit at its own height (a split point in a face-first video: on the seam); 0 = the style's.
    const visualScale = cap.popScale ? 1.08 : 1;
    const widthAtSize = size => Math.max(...wrapped.lines.map(line => (measure(line, size, CAPTION_WEIGHT) + Math.max(0, line.length - 1) * CAPTION_SPACING) * visualScale));
    const placement = captionPlacement(c, { settings, frame, fontSize, lineCount: wrapped.lines.length, scale: visualScale, widthAtSize, headerHeight });
    if (placement.fallback) fallbacks.push({ index: i, mode: placement.fallback, headerHeight: placement.headerHeight, top: placement.bottom - placement.height, bottom: placement.bottom, fontSize: placement.fontSize });
    placements.push({ index: i, bottom: placement.bottom, height: placement.height, faceTop: c.faceTop, faceBottom: c.faceBottom });
    const mv = Number.isFinite(c.marginV) || placement.adjusted ? placement.marginV : 0;
    const sizeTag = `${captionPositionTag(placement)}${placement.fontSize !== fontSize ? `{\\fs${placement.fontSize}}` : ''}`;
    if (!cap.highlightWord || highlight === 'none' || all.length < 2) {
      return [`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,${mv},,${sizeTag}${lineWords.map((lw) => lw.map(shown).join(' ')).join('\\N')}`];
    }
    // One event per spoken word: the same text, with the current word in the accent colour.
    // Real word times when the voice was measured (your recordings); otherwise estimated.
    const word = c.wordTimes?.length === all.length
      ? c.wordTimes.map((w, wi) => ({ start: w.start, end: wi + 1 < all.length ? c.wordTimes[wi + 1].start : c.end }))
      : timeChunks(all, c.start, c.end - c.start);
    const popScale = Boolean(cap.popScale);
    return word.flatMap((w, wi) => {
      let n = -1;
      const textOut = lineWords
        .map((lw) => lw.map((t) => {
          n += 1;
          return n === wi ? highlightTag(highlight, assEscape(t), { active, normal, popScale, fontSize: placement.fontSize !== fontSize ? placement.fontSize : null }) : shown(t);
        }).join(' '))
        .join('\\N');
      const event = (layer, text) => `Dialogue: ${layer},${assTime(w.start)},${assTime(w.end)},Caption,,0,0,${mv},,${sizeTag}${text}`;
      return highlight === 'underline' ? [event(0, textOut), event(1, withoutEdges(textOut, active))] : [event(0, textOut)];
    });
  });
  const requiredHeader = Math.max(headerHeight, ...fallbacks.map(f => f.headerHeight || 0));
  if (requiredHeader > headerHeight) return buildAss(cues, { settings, frame, keyTerms, headerHeight: requiredHeader });
  const marginV = H - frame.captionBottom; // split screens: the caption sits on the seam
  const marginL = settings.production.safeArea.left;
  const marginR = settings.production.safeArea.right;
  const ass = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Caption,${fontName},${fontSize},${assColour(capColors.text)},${assColour(capColors.active)},&H00000000,&H64000000,${bold},0,0,0,100,100,${CAPTION_SPACING},0,1,${CAPTION_OUTLINE},${CAPTION_SHADOW},2,${marginL},${marginR},${marginV},1`,
    ...highlightStyleLines(highlight, { fontName, fontSize, bold, active, marginL, marginR, marginV }),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
  return { ass, issues, headerHeight, fallbacks, placements };
}
