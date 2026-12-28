// Speech in a take that its transcript has no words for. Whisper can jump over a stretch of what he said (20 Oct 2026:
// 7.2 s of one take, two script lines), and AI Edit, which finds his lines by their words, would then cut that speech
// out of the video. Measured on this PC from the take's own sound (10 ms levels on the file's clock, the parts he left
// out silent: src/edit/levels.js) against the transcript's words moved onto the same clock. A recogniser that jumps
// over speech also stretches a word over it (28 Dec 2026: one short word lasted 13.9 s): such a word covers only what
// its letters need, at its start and at its end.
import { voiceLevel } from '../media/asr-recipe.js';
import { expectedOf, speechGate, stretched } from './cut.js';
import { takeLevels, transcriptShift } from './levels.js';

// A word covers its sound this far either side (word times are approximate).
const COVER_SECONDS = 0.15;
// His voice dips between syllables and he rests 0.7 to 0.9 s between two phrases (measured on his takes): a stretch of
// speech goes on over a pause this long, so that one lost sentence is one stretch and not six crumbs.
const PAUSE_WINDOWS = 100;
// A shorter stretch is a breath, a click or the edge of a word; so is one with less of his full voice in it than this.
export const UNHEARD_MIN_SECONDS = 0.6;
const VOICE_WINDOWS = 40;
// This much speech without words is worth a second look (and stops AI Edit running by itself).
export const UNHEARD_ALERT_SECONDS = 1.5;
// A stretch this long that has no words after both hearings stands in his text, where he can listen to it: an entry of the
// transcript, { text: UNHEARD_TEXT, start, end, unheard: true }. It has words, so it can be a line of the script.
export const UNHEARD_LINE_SECONDS = 1;
export const UNHEARD_TEXT = '(not understood)';
/** Whether a line of the script is such an entry (a sentence ends in a stop). */
export const isUnheardLine = (text) => text === `${UNHEARD_TEXT}.`;

/** Whether the recogniser stretched a word over more than its own sound (src/edit/cut.js). */
export const isStretched = (w) => stretched({ text: w.text, s: w.start, e: w.end });

/** Where a word's own sound is, [[from, to]]: its whole time; its two ends when the recogniser stretched it. */
export function ownSound(w) {
  if (!isStretched(w)) return [[w.start, w.end]];
  const need = expectedOf(w);
  return [[w.start, w.start + need], [w.end - need, w.end]];
}

/** The windows (10 ms each) some word covers, as a Uint8Array over `count` windows. */
function coveredWindows(words, count) {
  const covered = new Uint8Array(count);
  for (const [from, to] of words.flatMap(ownSound)) {
    const a = Math.max(0, Math.floor((from - COVER_SECONDS) * 100));
    const b = Math.min(count, Math.ceil((to + COVER_SECONDS) * 100));
    if (b > a) covered.fill(1, a, b);
  }
  return covered;
}

/** Stretches of speech ({ from, to } seconds) no word covers: 10 ms `levels` (dB) and `words` on the same clock. */
export function unheardStretches(levels, words, { minSeconds = UNHEARD_MIN_SECONDS } = {}) {
  const covered = coveredWindows(words, levels.length);
  const gate = speechGate(levels);
  const full = Math.max(gate, voiceLevel(levels, 0.01));
  const out = [];
  let start = -1;
  let last = -1;
  let voice = 0;
  const end = () => {
    if (start >= 0 && (last + 1 - start) / 100 >= minSeconds && voice >= VOICE_WINDOWS) out.push({ from: start / 100, to: (last + 1) / 100 });
    start = -1;
    voice = 0;
  };
  for (let i = 0; i < levels.length; i += 1) {
    if (covered[i] || (start >= 0 && i - last > PAUSE_WINDOWS)) end();
    if (covered[i] || levels[i] < gate) continue;
    if (start < 0) start = i;
    last = i;
    if (levels[i] >= full) voice += 1;
  }
  end();
  return out;
}

/**
 * A take's speech without words: { seconds, stretches: [{ from, to }] } on the take file's clock. `take` is the asset
 * row with its meta parsed; `levels` is for the tests.
 */
export async function unheardSpeech(take, transcript, { levels = takeLevels } = {}) {
  const shift = await transcriptShift(take, transcript);
  const words = transcript.words.filter((w) => !w.unheard).map((w) => ({ text: w.text, start: w.start + shift, end: w.end + shift }));
  const lv = await levels(take.path, { exclude: take.meta?.exclude ?? [], seconds: take.meta?.takeLook?.seconds ?? null });
  const stretches = unheardStretches(lv, words);
  const seconds = Math.round(stretches.reduce((t, s) => t + (s.to - s.from), 0) * 10) / 10;
  return { seconds, stretches: stretches.slice(0, 20) };
}
