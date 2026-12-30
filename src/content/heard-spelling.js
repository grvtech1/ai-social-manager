// The free AI reads his heard words for wrong spelling before his first edit is made (src/edit/ask-spelling.js), and what stands of its
// answer goes into the saved words of his takes: a word that is taken keeps what was heard beside it (`was`, so he can put it back),
// one that he is asked about only carries the proposal (`maybe`). Without an answer the words stay as the app's own rules left them.
import { askSpelling } from '../edit/ask-spelling.js';
import { inner, phrase, proposed, respell } from '../edit/heard-finish.js';
import { sentencesFromWords } from '../edit/transcript-sentences.js';
import { savedTranscript, parseTranscript } from '../media/transcript.js';
import { parseJson } from '../core/util.js';
import { markedWords, sameTakesCheck } from './his-words.js';
import { typedFor } from './recording-origin.js';
import { putBack } from './word-fixes.js';
import { wordsOf } from '../edit/respelled.js';

/**
 * The sentences of one take: [{ take (its number), from (its first word), text }]; one whose text is not word for word its words is left out, and
 * so is one with a word in a part he marked "do not use" (`marked`).
 */
const sentencesOf = (words, take, isOut) => sentencesFromWords(words).filter((s) => !s.unheard && !words.slice(s.firstWord, s.lastWord + 1).some((_w, i) => isOut(s.firstWord + i)) && wordsOf(s.text).length === s.lastWord - s.firstWord + 1)
  .map((s) => ({ take, from: s.firstWord, text: s.text }));

/** The words with the checked proposals in them. take, ask: [{ first, last, right }] by the numbers of the words. */
export function withProposals(words, { take, ask }) {
  const free = ({ first, last }) => !words.slice(first, last + 1).some((w) => w.was || w.maybe); // the app's own question stands
  const asked = ask.filter(free).reduce((all, { first, last, right }) => [...all.slice(0, first), ...proposed(all.slice(first, last + 1), inner(right)), ...all.slice(last + 1)], words);
  return respell(asked, take.filter(free).map((f) => ({ ...f, right: inner(f.right) })));
}

/** Writes the words of a take, its aligned times beside them, and tells `wrote` of them; words that would not pass the app's own check are not written. */
function save(db, take, heard, proposals, wrote) {
  const meta = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', take.id)?.meta_json, {});
  const aligned = meta.transcriptAligned;
  const words = withProposals(aligned ? heard.map((w, i) => ({ ...w, al: aligned[i] ?? null })) : heard, proposals);
  const checked = parseTranscript({ ...meta.transcript, words: words.map(({ al: _al, ...w }) => w) }, { duration: meta.takeLook?.seconds ?? Infinity });
  const written = { transcript: checked, ...(aligned ? { transcriptAligned: words.map((w) => w.al ?? null) } : {}) };
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, ...written }), take.id);
  wrote(take.id, written);
}

/** The saved words of a take as a recogniser heard them; null for words he saved by hand. */
const heardWords = (take) => (parseJson(take.meta_json, null)?.transcript?.method === 'asr' ? savedTranscript(take)?.words : null);

/** Asks about the takes ([asset rows with heard words]) and writes what stands: { taken, asked }. Never throws. */
export async function spellTakes({ db, secrets, settings, contentId, pkg, takes, jobId = null, check = null, wrote = () => {}, log = () => {}, ask = askSpelling }) {
  try {
    const heard = takes.map((take) => ({ take, words: heardWords(take) })).filter(({ words }) => words?.length);
    const sentences = heard.flatMap(({ take, words }, i) => sentencesOf(words, i, markedWords(parseJson(take.meta_json, {}))));
    if (!sentences.length) return { taken: 0, asked: 0 };
    const typed = typedFor(pkg);
    const sameTakes = sameTakesCheck(db, contentId);
    const answer = await ask({ db, secrets, settings, contentId, jobId, sentences: sentences.map((s) => s.text), typed, check: () => { check?.(); sameTakes(); }, log });
    if (!answer) return { taken: 0, asked: 0 };
    const stays = new Set(putBack(db, contentId));
    const here = (list, i) => list.flatMap((f) => {
      const s = sentences[f.sentence];
      if (s?.take !== i) return [];
      const [first, last] = [s.from + f.first, s.from + f.last];
      return stays.has(phrase(heard[i].words.slice(first, last + 1).map((w) => w.text).join(' '))) ? [] : [{ first, last, right: f.right }]; // he put it back before
    });
    heard.forEach(({ take, words }, i) => {
      const proposals = { take: here(answer.take, i), ask: here(answer.ask, i) };
      if (proposals.take.length + proposals.ask.length) save(db, take, words, proposals, wrote);
    });
    const counts = { taken: answer.take.length, asked: answer.ask.length };
    if (counts.taken + counts.asked) log(`the free AI read the spelling: ${counts.taken} corrected, ${counts.asked} to ask you about`);
    return counts;
  } catch (err) {
    log(`the spelling was not read by the free AI: ${String(err?.message ?? err).slice(0, 200)}`, null, 'warn');
    return { taken: 0, asked: 0 };
  }
}
