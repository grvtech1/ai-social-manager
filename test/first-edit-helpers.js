// Made-up takes for the first edit's tests: sentences said one after another with a pause between them, so the app's
// splitter cuts them into exactly these sentences.
const WORD_SECONDS = 0.3;
const WORD_GAP = 0.1;
const SENTENCE_PAUSE = 1;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** In place of a sentence: he speaks this long and nobody understood what (an entry of the transcript, src/edit/unheard.js). */
export const missed = (seconds) => ({ seconds });

/** { id, words: [{ text, start, end }] } from whole sentences. */
export function take(id, sentences, pause = SENTENCE_PAUSE) {
  const words = [];
  let t = 0.4;
  for (const sentence of sentences) {
    if (sentence.seconds) {
      words.push({ text: '(not understood)', start: r3(t), end: r3(t + sentence.seconds), unheard: true });
      t += sentence.seconds + WORD_GAP;
      continue;
    }
    const parts = sentence.split(' ');
    parts.forEach((part, i) => {
      words.push({ text: i === parts.length - 1 && !part.endsWith('…') ? `${part}.` : part, start: r3(t), end: r3(t + WORD_SECONDS) });
      t += WORD_SECONDS + WORD_GAP;
    });
    t += pause;
  }
  return { id, words };
}
