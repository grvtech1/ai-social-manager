// The heard-text check of a made voice (W0.3): what a local speech-to-text hears in each made line, against the text that was
// spoken to the voice. Both sides are normalised first (marks, the nukta dot, spacing, and Latin or Hindi-letters spellings of
// the same word) so the score counts real misreadings, not spelling styles. Pure: no files, no speech-to-text.

/** Groups of spellings that are one word. The first is what they all become. Extend it with --aliases <json file>. */
export const ALIASES = Object.freeze([['ai', 'एआई', 'ए आई']]);
export const MAX_ERROR_PCT = 5;

const MARKS = /[।॥.,!?;:"'()[\]{}\-_–—…]/g; // the danda, double danda and the usual marks
const NUKTA = /़/g;

const canonical = (aliases) => aliases.flatMap(([head, ...rest]) => rest.map((alt) => [normaliseSpelling(alt), head.toLowerCase()]))
  .sort((a, b) => b[0].length - a[0].length);

/** Lower-case, one form of every letter with a dot below (decomposed, dot dropped), no marks, single spaces. */
export function normaliseSpelling(text) {
  return String(text ?? '').normalize('NFD').replace(NUKTA, '').normalize('NFC').toLowerCase().replace(MARKS, ' ').replace(/\s+/g, ' ').trim();
}

/** The words of a text after normalising, with every alias group turned into its first spelling. */
export function heardWords(text, aliases = ALIASES) {
  let s = ` ${normaliseSpelling(text)} `;
  // Twice: two aliases side by side share the space between them, so one pass leaves the second.
  for (const [alt, head] of canonical(aliases)) s = s.replaceAll(` ${alt} `, ` ${head} `).replaceAll(` ${alt} `, ` ${head} `);
  return s.split(' ').filter(Boolean);
}

/** The number of word changes (swap, drop, add) that turn `heard` into `spoken`. */
export function editDistance(spoken, heard) {
  let prev = Array.from({ length: heard.length + 1 }, (_, j) => j);
  for (let i = 1; i <= spoken.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= heard.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (spoken[i - 1] === heard[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[heard.length];
}

/**
 * files: made wav paths; lines: the text spoken to each (same order); transcribe(file) -> the text heard.
 * Returns { words, errors, wer (percent, one decimal), perLine: [{ words, errors }], pass }.
 */
export async function heardCheck({ files, lines, transcribe, aliases = ALIASES, maxPct = MAX_ERROR_PCT }) {
  if (!files.length) throw new Error('There are no made lines to check');
  if (files.length !== lines.length) throw new Error(`${files.length} made line(s) but ${lines.length} spoken text line(s): they must match one to one`);
  const perLine = [];
  for (const [i, file] of files.entries()) {
    const spoken = heardWords(lines[i], aliases);
    const heard = heardWords(await transcribe(file), aliases);
    perLine.push({ words: spoken.length, errors: editDistance(spoken, heard) });
  }
  const words = perLine.reduce((n, l) => n + l.words, 0);
  const errors = perLine.reduce((n, l) => n + l.errors, 0);
  const wer = words ? Math.round((1000 * errors) / words) / 10 : 100;
  return { words, errors, wer, perLine, pass: words > 0 && wer <= maxPct };
}

/**
 * The heard text from the faster-whisper worker's answer. Only the words count here: the caption cleaner refuses lines whose
 * fast words come back with zero-length times, but the word error needs the text, not the times.
 */
export function workerText(stdout) {
  let out = null;
  try { out = JSON.parse(stdout); } catch { /* handled below */ }
  if (!out || typeof out.text !== 'string') throw new Error('The offline speech model did not answer with text');
  if (out.text.includes('�')) throw new Error('The offline speech model answered with broken letters');
  return out.text.trim();
}

/** Which speech-to-text to use: the offline faster-whisper when it is set up, else the app's whisper only when its model is already there. */
export const pickEngine = ({ fasterReady, whisperReady }) => (fasterReady ? 'faster-whisper' : whisperReady ? 'whisper' : null);
