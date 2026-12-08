// A video's script -> the numbered script lines and the Devanagari voice units of a Riso reel folder.
// A line is one spoken line of the script; a long one is split, only at sentence ends. A unit is one sentence of a line (the voice
// model says one unit at a time, at most 300 UTF-8 bytes). Pure, except voiceUnits, which asks the AI through the injected `call`.
import { AppError } from '../../core/errors.js';
import { transliterate } from '../../voice/transliterate.js';

const LINE_WORDS = 14; // sentences share a line up to this many words
const TINY_WORDS = 3; // a shorter sentence never stands alone: it goes with its neighbour
const MAX_LINES = 99; // the engine numbers a line's second shot 100 + n
const MAX_UNIT_BYTES = 300;
const FIRST_UNIT = 2000;
const TRIES = 3;

const wordsIn = (text) => text.split(/\s+/).filter(Boolean).length;
const bytes = (text) => Buffer.byteLength(text, 'utf8');

/** Plain typing marks: the transliteration check compares words, so a curly quote or a lone dash would read as a changed word. */
const plain = (text) => String(text ?? '')
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...')
  .replace(/\s+[—–-]+\s+/g, ', ').replace(/[—–]/g, '-')
  .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
  .replace(/\s+/g, ' ').trim();

const sentencesOf = (text) => text.split(/(?<=[.?!।]["')]?)\s+/).filter(Boolean);

/** Puts neighbours together: `joins(group, next)` says whether the next sentence goes into the same group. */
const grouped = (list, joins) => list.reduce((groups, x) => {
  const last = groups.at(-1);
  return last && joins(last, x) ? [...groups.slice(0, -1), [...last, x]] : [...groups, [x]];
}, []);

const isTiny = (text) => wordsIn(text) < TINY_WORDS;
const sameLine = (group, next) => isTiny(next) || isTiny(group.join(' ')) || wordsIn(group.join(' ')) + wordsIn(next) <= LINE_WORDS;

/** The package's spoken lines as [{ n, text, sentences }], n = 1..N. */
export function scriptLines(pkg) {
  const groups = (pkg?.scenes ?? []).flatMap((s) => grouped(sentencesOf(plain(s.narration)), sameLine));
  if (groups.length === 0) throw new AppError('riso_no_script', 'This video has no spoken lines yet. Write the script first.', { status: 409 });
  if (groups.length > MAX_LINES) throw new AppError('riso_script_too_long', `This script has ${groups.length} lines. A Riso reel takes at most ${MAX_LINES}.`, { status: 409 });
  return groups.map((sentences, i) => ({ n: i + 1, text: sentences.join(' '), sentences }));
}

/** research/script_v1.md: the form build-timeline.mjs reads (`N. text`, one line each). */
export const scriptMarkdown = (title, lines) => `## ${plain(title)}\n\n${lines.map((l) => `${l.n}. ${l.text}\n`).join('')}`;

/** A sentence in Devanagari: the AI's words with the script's own pauses (a full stop is a danda). */
function spoken(tokens) {
  const words = tokens.map(({ dev, rom }) => {
    const pause = /[.,!?।]+["')]*$/.exec(rom.trim())?.[0].at(0) ?? '';
    return dev.trim().replace(/[.,!?।"']+$/g, '').replace(/^["']+/g, '') + (pause === '.' ? '।' : pause);
  });
  const text = words.join(' ');
  return /[।!?]$/.test(text) ? text : `${text.replace(/,$/, '')}।`;
}

/** transliterate(), asked again when its answer was refused. The reason goes into the prompt: the same prompt would get the cached answer. */
async function inDevanagari(sentences, call) {
  let reason = '';
  for (let tries = 1; ; tries += 1) {
    const told = reason ? (args) => call({ ...args, user: `${args.user}\n\nYour last answer was refused: ${reason}\nAnswer again, every word exactly as in the script.` }) : call;
    try {
      return await transliterate(sentences, [], { call: told });
    } catch (err) {
      if (!String(err.code).startsWith('transliterate_')) throw err;
      if (tries >= TRIES) throw new AppError(err.code, 'The AI could not write your script in Hindi letters without changing a word. Try again in a minute.', { details: err.message });
      reason = String(err.message).slice(0, 600);
    }
  }
}

/** The voice units of the lines: [{ id, lines: [n], text }], text in Devanagari, one a sentence (a tiny one goes with its neighbour). */
export async function voiceUnits(lines, { call }) {
  const asked = lines.flatMap((l) => l.sentences.map((text) => ({ n: l.n, sceneId: `l${l.n}`, text })))
    .map((s, i) => ({ ...s, id: `u${FIRST_UNIT + i}` }));
  const said = (await inDevanagari(asked, call)).map((s) => ({ n: s.n, roman: s.text, text: spoken(s.tokens) }));
  const long = said.find((s) => bytes(s.text) > MAX_UNIT_BYTES);
  if (long) throw new AppError('riso_sentence_too_long', `This sentence is too long for the voice: "${long.roman}" Split it into two sentences in the script, then try again.`, { status: 409 });
  const tiny = (s) => isTiny(s.roman);
  const joined = (group, next) => group[0].n === next.n && (tiny(next) || group.every(tiny)) && bytes([...group, next].map((s) => s.text).join(' ')) <= MAX_UNIT_BYTES;
  return grouped(said, joined).map((group, i) => ({ id: `u${FIRST_UNIT + i}`, lines: [group[0].n], text: group.map((s) => s.text).join(' ') }));
}
