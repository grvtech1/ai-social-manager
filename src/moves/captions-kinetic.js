// M1 Lane B — kinetic captions: one Dialogue event per heard word with a pop-in animation,
// per-word Devanagari font switch, key-word accent italic serif, and a grey "next word" preview.
// Contract: buildKineticAss(cues, opts) → { ass, issues, headerHeight, fallbacks } — same shape as buildAss().
import { W, H } from '../media/slides.js';
import { hasDevanagari, measure, measureSerif } from '../media/fonts.js';
import { assTime, assColour, assEscape, buildAss, captionFontSize, captionLineWidth, captionPlacement, captionPositionTag, CAPTION_OUTLINE, CAPTION_SHADOW, CAPTION_SPACING } from '../media/captions.js';
import { cardStyleId, cardStyle } from '../media/card-style.js';

// Words shorter than this (display window, start → next-word-start) merge into the next event.
export const MIN_WORD_DISPLAY_S = 0.18;

// ── contrast guard ───────────────────────────────────────────────────────────────────────────────
//
// Caption text with a black outline (7 px) still needs a legible accent colour.
// At threshold 0.35 the contrast ratio against the black outline is (0.35+0.05)/(0+0.05) ≈ 8:1
// — comfortably above WCAG AAA (7:1) for large text and visible on real-world footage.
// All card-style accents (blue #1C36D6 ≈ 0.08, pink #E0186C ≈ 0.18, neo #3D5AFE ≈ 0.15) are
// below this threshold and are lightened toward white while keeping the original hue.
export const LUMINANCE_THRESHOLD = 0.35;

function toLinear(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(r, g, b) {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function hexToRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl(r, g, b) {
  const r1 = r / 255, g1 = g / 255, b1 = b / 255;
  const max = Math.max(r1, g1, b1), min = Math.min(r1, g1, b1);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r1) h = (g1 - b1) / d + (g1 < b1 ? 6 : 0);
  else if (max === g1) h = (b1 - r1) / d + 2;
  else h = (r1 - g1) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2 = (t) => {
    const tx = ((t % 1) + 1) % 1;
    if (tx < 1 / 6) return p + (q - p) * 6 * tx;
    if (tx < 1 / 2) return q;
    if (tx < 2 / 3) return p + (q - p) * (2 / 3 - tx) * 6;
    return p;
  };
  return [Math.round(hue2(h + 1 / 3) * 255), Math.round(hue2(h) * 255), Math.round(hue2(h - 1 / 3) * 255)];
}

/**
 * If the accent colour's relative luminance is below LUMINANCE_THRESHOLD (0.35), lighten it
 * toward white in HSL — keeping the hue and saturation — until it clears the threshold.
 * Returns the original hex unchanged when it already passes.
 * Applied to every accent colour, including explicit hex values from settings.
 */
export function lightenForContrast(hex) {
  const [r, g, b] = hexToRgb(hex);
  if (relativeLuminance(r, g, b) >= LUMINANCE_THRESHOLD) return hex;
  const [h, s, l0] = rgbToHsl(r, g, b);
  // Binary search over HSL lightness until luminance clears the threshold (24 iterations → ~60 nbit precision)
  let lo = l0, hi = 1.0;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const [nr, ng, nb] = hslToRgb(h, s, mid);
    if (relativeLuminance(nr, ng, nb) >= LUMINANCE_THRESHOLD) hi = mid;
    else lo = mid;
  }
  const [nr, ng, nb] = hslToRgb(h, s, hi);
  return rgbToHex(nr, ng, nb);
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────────

const splitWords = (t) => String(t ?? '').split(/\s+/).filter(Boolean);
const keyNorm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const isNumber = (t) => /\p{N}/u.test(t);

/**
 * Resolve the accent colour for a kinetic render, then apply the contrast guard.
 * accent = 'cardStyle' → use the render's already-resolved card style (brand.cardStyleResolved,
 *   set by render.js via withCardStyle), or fall back to cardStyleId() for the pkg topic.
 * accent = '#RRGGBB'   → use as-is, still guarded for contrast.
 */
export function resolveAccent(accent, settings, pkg = null) {
  const raw = (() => {
    if (accent !== 'cardStyle') return accent;
    // render.js calls withCardStyle() before building captions: prefer the resolved field
    const resolved = settings?.brand?.cardStyleResolved;
    const id = (resolved && ['blue', 'pink', 'neo', 'dark'].includes(resolved)) ? resolved : cardStyleId(settings, pkg);
    return cardStyle(id).accent;
  })();
  return lightenForContrast(raw);
}

/**
 * Flatten cues into individual words with their display timing.
 * Each word shows from its heard start until the next word's heard start (or cue end).
 * Falls back to even time-slicing when wordTimes is absent.
 */
function flattenWords(cues) {
  const out = [];
  for (const [cueIndex, cue] of cues.entries()) {
    const ws = splitWords(cue.text);
    if (!ws.length) continue;
    if (cue.wordTimes && cue.wordTimes.length === ws.length) {
      for (let i = 0; i < ws.length; i++) {
        const start = cue.wordTimes[i].start;
        const end = i + 1 < ws.length ? cue.wordTimes[i + 1].start : cue.end;
        out.push({ text: ws[i], start, end, cueIndex, marginV: cue.marginV, faceBottom: cue.faceBottom, faceTop: cue.faceTop, upperBandOccupied: cue.upperBandOccupied });
      }
    } else {
      // Estimated: divide cue time evenly over words
      const step = (cue.end - cue.start) / ws.length;
      for (let i = 0; i < ws.length; i++) {
        out.push({ text: ws[i], start: cue.start + i * step, end: cue.start + (i + 1) * step, cueIndex, marginV: cue.marginV, faceBottom: cue.faceBottom, faceTop: cue.faceTop, upperBandOccupied: cue.upperBandOccupied });
      }
    }
  }
  return out;
}

/**
 * Merge consecutive words whose display window is shorter than minDur into the following word,
 * extending the event's text and keeping the first word's start time.
 * A trailing group that is still too short merges back into the preceding event.
 * Returns a new array; never mutates the input.
 */
function mergeShortWords(words, minDur = MIN_WORD_DISPLAY_S) {
  if (!words.length) return [];
  const result = [];
  let current = null;

  for (const w of words) {
    // Never carry a word over a scene cut or across a long silent gap. A split scene and a
    // face scene have different bands, and each keeps the timing of what was actually heard.
    if (current && (current.cueIndex !== w.cueIndex || w.start - current.end > 0.1)) {
      result.push(current);
      current = null;
    }
    if (!current) {
      current = { ...w };
    } else {
      current = { ...current, text: `${current.text} ${w.text}`, end: w.end };
    }
    if (current.end - current.start >= minDur) {
      result.push(current);
      current = null;
    }
  }

  // Flush the last group — if still short, merge into the previous event
  if (current) {
    if (result.length && result.at(-1).cueIndex === current.cueIndex && current.start - result.at(-1).end <= 0.1) {
      const prev = result.at(-1);
      result[result.length - 1] = { ...prev, text: `${prev.text} ${current.text}`, end: current.end };
    } else {
      result.push(current);
    }
  }

  return result;
}

/**
 * Build the ASS text for one word event:
 *   • entrance pop: \fscx70\fscy70 → \fscxSC\fscySC (100 for normal; serifScale*100 for key words)
 *   • key word: \fnInstrument Serif\i1\c<accentBgr> + larger final scale (serifScale)
 *   • Devanagari word (per-word): \fnNoto Sans Devanagari; no serifScale (Noto reads well at 100)
 *   • phrase variant: next word in grey (\1a&H99&)
 */
function wordEventText(wordText, nextWordText, { isKey, isDeva, accentBgr, popMs, variant, endScale }) {
  const pop = `\\fscx70\\fscy70\\t(0,${popMs},\\fscx${endScale}\\fscy${endScale})`;

  let currentTag = pop;
  if (isDeva) {
    currentTag += '\\fnNoto Sans Devanagari';
  } else if (isKey) {
    currentTag += '\\fnInstrument Serif\\i1' + `\\c${accentBgr}`;
  }

  const current = `{${currentTag}}${assEscape(wordText)}{\\r}`;

  const preview = variant === 'phrase' && nextWordText
    ? ` {\\1a&H99&}${assEscape(nextWordText)}{\\r}`
    : '';

  return current + preview;
}

/**
 * Build a complete ASS subtitle file for kinetic captions.
 * One Dialogue event per heard word; merges words whose display window < 0.18 s.
 * Same contract as buildAss(), including any shared header and per-cue fallback diagnostics.
 *
 * @param {Array}  cues           - Caption cues (same shape as those passed to buildAss)
 * @param {object} opts
 * @param {object} opts.settings  - Full settings object
 * @param {object} opts.frame     - { w, captionBottom }
 * @param {Set}    [opts.keyTerms] - Normalised key-term set (captionKeyTerms())
 * @param {string} [opts.accent]  - Pre-resolved hex accent; if omitted, resolved from settings + guard
 * @param {Array}  [opts.emphasis] - Extra words to treat as key terms (default [])
 */
export function buildKineticAss(cues, { settings, frame, keyTerms = null, accent, emphasis = [], headerHeight = 0 }) {
  const cap = settings.production.captions;
  const kin = cap.kinetic ?? {};
  const variant = kin.variant ?? 'phrase';
  const popMs = Math.max(1, Math.round(kin.popMs ?? 120));
  const serifScale = Math.max(0.8, Math.min(2.0, kin.serifScale ?? 1.15));
  const endScaleKey = Math.round(100 * serifScale);   // e.g. 115 for 1.15
  const endScaleNorm = 100;

  const marginV = H - frame.captionBottom;
  const marginL = settings.production.safeArea.left;
  const marginR = settings.production.safeArea.right;
  const issues = [];
  const fallbacks = [];
  // 29 Oct 2026 fix: per-cue placements so render.js QC reads the rendered geometry.
  // Kinetic events are per-word; we track the first word of each cue as the cue's box.
  const placements = [];
  const seenCues = new Set();
  // A creator-authored line break requests a readable block. Keep that layout (and its
  // word highlight) instead of flattening it into kinetic single-word events. The separate
  // style preserves its chosen font size alongside the larger automatic kinetic words.
  const explicitLines = cues.filter(cue => /[\r\n]/.test(cue.text));
  const manual = explicitLines.length ? buildAss(explicitLines, { settings, frame, keyTerms, headerHeight }) : null;
  if (manual) issues.push(...manual.issues);
  if (manual) fallbacks.push(...manual.fallbacks.map(f => ({ ...f, index: cues.indexOf(explicitLines[f.index]) })));
  // Include manual cues' placements (they come from buildAss which already collects them).
  if (manual?.placements) placements.push(...manual.placements.map(p => ({ ...p, index: cues.indexOf(explicitLines[p.index]) })));

  // Resolve and guard accent colour
  const accentHex = accent != null ? lightenForContrast(accent) : resolveAccent(kin.accent ?? 'cardStyle', settings);
  const accentBgr = assColour(accentHex);

  const empSet = new Set((emphasis ?? []).map(keyNorm).filter(Boolean));
  const isKeyFn = (word) => {
    const k = keyNorm(word);
    return Boolean((keyTerms?.has(k)) || empSet.has(k) || (k.length >= 3 && isNumber(word)));
  };

  // Flatten all words from all cues, then merge short display windows
  const rawWords = cues.flatMap((cue, cueIndex) => /[\r\n]/.test(cue.text) ? [] : flattenWords([cue]).map(word => ({ ...word, cueIndex })));
  const events = mergeShortWords(rawWords);

  // Caption style header — same font logic as buildAss (whole-file Noto when all Devanagari)
  const anyDeva = cues.some((c) => hasDevanagari(c.text));
  const fontName = anyDeva ? 'Noto Sans Devanagari' : 'Inter ExtraBold';
  const bold = anyDeva ? -1 : 0;
  const textColour = assColour(cap.colors?.text ?? '#FFFFFF');
  const activeColour = assColour(cap.colors?.active ?? '#FFD23F');
  // One/two-word captions have room to read larger than a multi-word chunk. Their final
  // event is still fitted to the safe width and the measured face band below.
  const fontSize = captionFontSize(settings, 1.2);
  const maxWidth = captionLineWidth(settings, frame);

  const dialogueLines = events.map((w, idx) => {
    const next = events[idx + 1] ?? null;
    const nextWord = next?.cueIndex === w.cueIndex ? next : null;
    const firstToken = splitWords(w.text)[0] ?? w.text;
    const keyWord = isKeyFn(firstToken);
    const devaWord = hasDevanagari(firstToken);
    const endScale = keyWord && !devaWord ? endScaleKey : endScaleNorm;

    const preview = variant === 'phrase' && kin.previewNext !== false ? nextWord?.text ?? null : null;
    const widthAtSize = size => (keyWord && !devaWord ? measureSerif(w.text, size * serifScale) : measure(w.text, size, 800)) + (preview ? measure(` ${preview}`, size, 800) : 0) + Math.max(0, w.text.length + (preview?.length ?? -1)) * CAPTION_SPACING;
    const requestedWidth = widthAtSize(fontSize);
    const fittedSize = Math.min(fontSize, Math.floor(fontSize * maxWidth / Math.max(1, requestedWidth)));
    if (fittedSize < Math.min(48, fontSize)) issues.push({ text: w.text, reason: 'kinetic phrase width cannot fit the safe area at a readable size; use a shorter caption chunk' });
    const placement = captionPlacement(w, { settings, frame, fontSize: Math.max(1, fittedSize), scale: keyWord && !devaWord ? serifScale : 1, widthAtSize, headerHeight });
    if (placement.fallback) fallbacks.push({ index: w.cueIndex, mode: placement.fallback, headerHeight: placement.headerHeight, top: placement.bottom - placement.height, bottom: placement.bottom, fontSize: placement.fontSize });
    // Record the first word's placement for each cue as the cue-level box for QC overlap check.
    if (!seenCues.has(w.cueIndex)) { seenCues.add(w.cueIndex); placements.push({ index: w.cueIndex, bottom: placement.bottom, height: placement.height, faceTop: w.faceTop, faceBottom: w.faceBottom }); }
    const text = wordEventText(w.text, preview, {
      isKey: keyWord,
      isDeva: devaWord,
      accentBgr,
      popMs,
      variant,
      endScale,
    });
    // The reset inside wordEventText also resets size before a grey preview. Apply the fitted
    // size again to that preview, so a long phrase cannot escape its measured width.
    const sized = `${captionPositionTag(placement)}{\\fs${placement.fontSize}}${text}`.replace(/\{\\r\}/g, `{\\r\\fs${placement.fontSize}}`);
    return `Dialogue: 0,${assTime(w.start)},${assTime(w.end)},Caption,,0,0,${placement.marginV},,${sized}`;
  });

  const requiredHeader = Math.max(headerHeight, manual?.headerHeight || 0, ...fallbacks.map(f => f.headerHeight || 0));
  if (requiredHeader > headerHeight) return buildKineticAss(cues, { settings, frame, keyTerms, accent, emphasis, headerHeight: requiredHeader });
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
    `Style: Caption,${fontName},${fontSize},${textColour},${activeColour},&H00000000,&H64000000,${bold},0,0,0,100,100,${CAPTION_SPACING},0,1,${CAPTION_OUTLINE},${CAPTION_SHADOW},2,${marginL},${marginR},${marginV},1`,
    ...(manual ? manual.ass.split('\n').filter(line => line.startsWith('Style: Caption,')).map(line => line.replace('Style: Caption,', 'Style: CaptionManual,')) : []),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...dialogueLines,
    ...(manual ? manual.ass.split('\n').filter(line => line.startsWith('Dialogue:')).map(line => line.replace(',Caption,', ',CaptionManual,')) : []),
    '',
  ].join('\n');

  return { ass, issues, headerHeight, fallbacks, placements };
}
