// M1 Lane B — kinetic captions: one Dialogue event per heard word with a pop-in animation,
// per-word Devanagari font switch, key-word accent italic serif, and a grey "next word" preview.
// Contract: buildKineticAss(cues, opts) → { ass, issues }  — same shape as buildAss().
import { W, H } from '../media/slides.js';
import { hasDevanagari } from '../media/fonts.js';
import { assTime, assColour, assEscape, CAPTION_OUTLINE, CAPTION_SHADOW, CAPTION_SPACING } from '../media/captions.js';
import { cardStyleId, cardStyle } from '../media/card-style.js';

// Words shorter than this (display window, start → next-word-start) merge into the next event.
export const MIN_WORD_DISPLAY_S = 0.18;

// ── helpers ──────────────────────────────────────────────────────────────────────────────────────

const splitWords = (t) => String(t ?? '').split(/\s+/).filter(Boolean);
const keyNorm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const isNumber = (t) => /\p{N}/u.test(t);

/**
 * Resolve the accent colour for a kinetic render.
 * accent = 'cardStyle' → use the render's already-resolved card style (brand.cardStyleResolved,
 *   set by render.js via withCardStyle), or fall back to cardStyleId() for the pkg topic.
 * accent = '#RRGGBB'   → return as-is.
 */
export function resolveAccent(accent, settings, pkg = null) {
  if (accent !== 'cardStyle') return accent;
  // render.js calls withCardStyle() before building captions: prefer the resolved field
  const resolved = settings?.brand?.cardStyleResolved;
  const id = (resolved && ['blue', 'pink', 'neo'].includes(resolved)) ? resolved : cardStyleId(settings, pkg);
  return cardStyle(id).accent;
}

/**
 * Flatten cues into individual words with their display timing.
 * Each word shows from its heard start until the next word's heard start (or cue end).
 * Falls back to even time-slicing when wordTimes is absent.
 */
function flattenWords(cues) {
  const out = [];
  for (const cue of cues) {
    const ws = splitWords(cue.text);
    if (!ws.length) continue;
    if (cue.wordTimes && cue.wordTimes.length === ws.length) {
      for (let i = 0; i < ws.length; i++) {
        const start = cue.wordTimes[i].start;
        const end = i + 1 < ws.length ? cue.wordTimes[i + 1].start : cue.end;
        out.push({ text: ws[i], start, end });
      }
    } else {
      // Estimated: divide cue time evenly over words
      const step = (cue.end - cue.start) / ws.length;
      for (let i = 0; i < ws.length; i++) {
        out.push({ text: ws[i], start: cue.start + i * step, end: cue.start + (i + 1) * step });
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
    if (!current) {
      current = { text: w.text, start: w.start, end: w.end };
    } else {
      // Extend the running group to include w
      current = { text: `${current.text} ${w.text}`, start: current.start, end: w.end };
    }
    if (current.end - current.start >= minDur) {
      result.push(current);
      current = null;
    }
  }

  // Flush the last group — if still short, merge into the previous event
  if (current) {
    if (result.length) {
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
 *   • entrance pop: \fscx70\fscy70 → \fscx100\fscy100 over popMs
 *   • key word (keyTerms / emphasis / number): \fnInstrument Serif\i1\c<accentBgr>
 *   • Devanagari word (per-word, NOT whole-file): \fnNoto Sans Devanagari
 *   • phrase variant: next word in grey (\1a&H99&)
 *   Latin base font is inherited from the Caption style; only deviating words need \fn.
 */
function wordEventText(wordText, nextWordText, { isKey, isDeva, accentBgr, popMs, variant }) {
  const pop = `\\fscx70\\fscy70\\t(0,${popMs},\\fscx100\\fscy100)`;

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
 * Same contract as buildAss(): returns { ass: string, issues: Array }.
 *
 * @param {Array}  cues     - Caption cues (same shape as those passed to buildAss)
 * @param {object} opts
 * @param {object} opts.settings  - Full settings object
 * @param {object} opts.frame     - { w, captionBottom }
 * @param {Set}    [opts.keyTerms] - Normalised key-term set (captionKeyTerms())
 * @param {string} [opts.accent]   - Resolved hex accent colour ('#RRGGBB'); resolved by render.js
 * @param {Array}  [opts.emphasis] - Extra words to treat as key terms (default [])
 */
export function buildKineticAss(cues, { settings, frame, keyTerms = null, accent, emphasis = [] }) {
  const cap = settings.production.captions;
  const kin = cap.kinetic ?? {};
  const variant = kin.variant ?? 'phrase';
  const popMs = Math.max(1, Math.round(kin.popMs ?? 120));

  const marginV = H - frame.captionBottom;
  const marginL = settings.production.safeArea.left;
  const marginR = settings.production.safeArea.right;
  const issues = [];

  // Resolve accent colour — caller may pass a resolved hex; fall back to first-found default
  const accentHex = accent ?? resolveAccent(kin.accent ?? 'cardStyle', settings);
  const accentBgr = assColour(accentHex);

  const empSet = new Set((emphasis ?? []).map(keyNorm).filter(Boolean));
  const isKey = (word) => {
    const k = keyNorm(word);
    return Boolean(
      (keyTerms?.has(k)) ||
      empSet.has(k) ||
      (k.length >= 3 && isNumber(word)),
    );
  };

  // Flatten all words from all cues, then merge short display windows
  const rawWords = flattenWords(cues);
  const events = mergeShortWords(rawWords);

  // Caption style header — use the same font logic as buildAss (whole-file Noto when all Devanagari)
  const anyDeva = cues.some((c) => hasDevanagari(c.text));
  const fontName = anyDeva ? 'Noto Sans Devanagari' : 'Inter ExtraBold';
  const bold = anyDeva ? -1 : 0;
  const textColour = assColour(cap.colors?.text ?? '#FFFFFF');
  const activeColour = assColour(cap.colors?.active ?? '#FFD23F');
  const fontSize = cap.fontSize ?? 76;

  const dialogueLines = events.map((w, idx) => {
    const nextWord = events[idx + 1] ?? null;
    // For merged words (text has a space), use only the first token for key/deva checks
    const firstToken = splitWords(w.text)[0] ?? w.text;
    const text = wordEventText(w.text, nextWord?.text ?? null, {
      isKey: isKey(firstToken),
      isDeva: hasDevanagari(firstToken),
      accentBgr,
      popMs,
      variant,
    });
    return `Dialogue: 0,${assTime(w.start)},${assTime(w.end)},Caption,,0,0,${marginV},,${text}`;
  });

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
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...dialogueLines,
    '',
  ].join('\n');

  return { ass, issues };
}
