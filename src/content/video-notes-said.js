// The sentence said at a second of a finished video, for a note about that second (src/content/video-notes.js). Pure.
// Best first: an import's own timed caption words; the caption file; else the point of the script that plays then, by the render's
// scene times (src/content/fb-version-job.js) or an estimate by words (src/content/fb-estimate.js). Nothing to go by: null, never a guess
// from a script that cannot be this video's.
import { cuesIntoWords } from './fb-version-job.js';
import { estimateSceneTimings, speechRateCheck } from './fb-estimate.js';

const SENTENCE_END = /[.?!।…]["'”’)\]]*$/;
const PAUSE_S = 0.7; // captions often have no full stop: a pause this long ends what was said
const NEAR_S = 0.05;
const LEAD_S = 1; // a note this long before the first word is not about that word
const TAIL_S = 2; // and this long after a sentence it is not about that sentence
const MAX_WORDS = 40;
const UNKNOWN = Object.freeze({ said: null, how: null });

const plain = (text) => String(text ?? '').replace(/<[^>]*>/g, ' ');

/** An import's caption lines, each with its own word times: a word lasts until the next one of its line starts. */
const timedWords = (lines) => (Array.isArray(lines) ? lines : []).flatMap((line) => {
  const words = (line?.words ?? []).filter((w) => typeof w?.text === 'string' && w.text && Number.isFinite(w.start));
  return words.map((w, i) => ({ text: w.text, start: w.start, end: words[i + 1]?.start ?? line.end ?? w.start }));
});

const fileWords = (cues) => cuesIntoWords((Array.isArray(cues) ? cues : []).map((c) => ({ ...c, text: plain(c.text) })));

/** The words cut into sentences: at a full stop, at a pause, and where the next point of the video starts. */
function sentencesOf(words, edges) {
  const ends = (w, next) => !next || SENTENCE_END.test(w.text) || next.start - w.end >= PAUSE_S
    || edges.some((edge) => w.start < edge && next.start >= edge - NEAR_S);
  const cuts = words.flatMap((w, i) => (ends(w, words[i + 1]) ? [i + 1] : []));
  return cuts.map((cut, i) => words.slice(cuts[i - 1] ?? 0, cut));
}

/** The sentence that plays at `second`, or the one just said (null long after it); a very long one is cut to the words around the second. */
function fromWords(words, second, edges) {
  const sentences = sentencesOf(words, edges);
  const sentence = sentences.findLast((s) => s[0].start <= second + NEAR_S) ?? sentences[0];
  if (second > sentence.at(-1).end + TAIL_S) return null;
  const at = Math.max(0, sentence.findLastIndex((w) => w.start <= second + NEAR_S));
  const from = Math.max(0, Math.min(at - MAX_WORDS / 2, sentence.length - MAX_WORDS));
  const part = sentence.slice(from, from + MAX_WORDS).map((w) => w.text).join(' ');
  return `${from > 0 ? '…' : ''}${part}${from + MAX_WORDS < sentence.length ? '…' : ''}`;
}

/** The sentence of one point's words at this place in the point, each sentence taking the share of its words. */
function fromScene(narration, part) {
  const sentences = String(narration ?? '').split(/(?<=[.?!।…])\s+/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return null;
  const sizes = sentences.map((s) => s.split(/\s+/).length);
  const spot = Math.min(Math.max(part, 0), 0.999) * sizes.reduce((a, b) => a + b, 0);
  let before = 0;
  return sentences.find((_, i) => { before += sizes[i]; return spot < before; }) ?? sentences.at(-1);
}

function fromScript(pkg, timings, duration, second) {
  const scenes = pkg?.scenes ?? [];
  const timed = timings?.scenes?.length ? timings.scenes : null;
  const places = timed ?? (speechRateCheck(scenes, duration).ok ? estimateSceneTimings(scenes, duration) : []);
  const place = places.findLast((p) => p.start <= second + NEAR_S) ?? places[0];
  if (!place) return null;
  const narration = scenes.find((s) => s.id === place.sceneId)?.narration ?? place.narration;
  const said = fromScene(narration, place.end > place.start ? (second - place.start) / (place.end - place.start) : 0);
  if (!said) return null;
  return { said, how: !timed || timings.timingMethod === 'estimated_from_word_count' ? 'estimated' : 'script' };
}

/**
 * { said, how }: how = 'captions' (the words the captions show then), 'script' (the point that plays then) or 'estimated'
 * (the times themselves are a share by words). timed = timings.importTimeline.captions, cues = the caption file's lines,
 * timings = the render's timings, pkg = the version's package, duration = the video's seconds.
 */
export function sentenceAt({ timed = null, cues = null, pkg = null, timings = null, duration = 0, second }) {
  const words = [timedWords(timed), fileWords(cues)].find((list) => list.length) ?? [];
  if (!words.length) return fromScript(pkg, timings, duration, second) ?? UNKNOWN;
  if (words[0].start > second + LEAD_S) return UNKNOWN; // nothing is said yet: never a sentence from later
  const heard = fromWords(words, second, (timings?.scenes ?? []).slice(1).map((s) => s.start));
  return heard ? { said: heard, how: 'captions' } : UNKNOWN;
}
