// Speech in a take that its transcript has no words for. Whisper can jump over a stretch of what he said (20 Oct 2026:
// 7.2 s of one take, two script lines), and AI Edit, which finds his lines by their words, would then cut that speech
// out of the video. Measured on this PC from the take's own sound (10 ms levels on the file's clock, the parts he left
// out silent: src/edit/levels.js) against the transcript's words moved onto the same clock.
import { takeLevels, transcriptShift } from './levels.js';

// A 10 ms window this loud (dBFS) is his voice (his real pauses measure about -60).
const SPEECH_DB = -32;
// A word covers its sound this far either side (word times are approximate).
const COVER_SECONDS = 0.15;
// Quiet windows a stretch of speech may hold (consonants, a short breath) before it ends.
const BRIDGE_WINDOWS = 5;
// A shorter stretch is a breath, a click or the edge of a word.
export const UNHEARD_MIN_SECONDS = 0.6;
// This much speech without words is worth a second look (and stops AI Edit running by itself).
export const UNHEARD_ALERT_SECONDS = 1.5;

/** The windows (10 ms each) some word covers, as a Uint8Array over `count` windows. */
function coveredWindows(words, count) {
  const covered = new Uint8Array(count);
  for (const w of words) {
    const a = Math.max(0, Math.floor((w.start - COVER_SECONDS) * 100));
    const b = Math.min(count, Math.ceil((w.end + COVER_SECONDS) * 100));
    if (b > a) covered.fill(1, a, b);
  }
  return covered;
}

/** Stretches of speech ({ from, to } seconds) no word covers: 10 ms `levels` (dB) and `words` on the same clock. */
export function unheardStretches(levels, words, { minSeconds = UNHEARD_MIN_SECONDS } = {}) {
  const covered = coveredWindows(words, levels.length);
  const out = [];
  let start = -1;
  let quiet = 0;
  for (let i = 0; i <= levels.length; i += 1) {
    const open = i < levels.length && !covered[i];
    if (open && levels[i] >= SPEECH_DB) {
      if (start < 0) start = i;
      quiet = 0;
    } else if (start >= 0 && open && quiet < BRIDGE_WINDOWS) {
      quiet += 1;
    } else if (start >= 0) {
      const end = i - quiet;
      if ((end - start) / 100 >= minSeconds) out.push({ from: Math.round(start) / 100, to: Math.round(end) / 100 });
      start = -1;
      quiet = 0;
    }
  }
  return out;
}

/**
 * A take's speech without words: { seconds, stretches: [{ from, to }] } on the take file's clock. `take` is the asset
 * row with its meta parsed; `levels` is for the tests.
 */
export async function unheardSpeech(take, transcript, { levels = takeLevels } = {}) {
  const shift = await transcriptShift(take, transcript);
  const words = transcript.words.map((w) => ({ start: w.start + shift, end: w.end + shift }));
  const lv = await levels(take.path, { exclude: take.meta?.exclude ?? [], seconds: take.meta?.takeLook?.seconds ?? null });
  const stretches = unheardStretches(lv, words);
  const seconds = Math.round(stretches.reduce((t, s) => t + (s.to - s.from), 0) * 10) / 10;
  return { seconds, stretches: stretches.slice(0, 20) };
}
