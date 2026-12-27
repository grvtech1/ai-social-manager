// Would a stretch of a take's words hold one script line? Asked before the press on "Use these words" (Takes screen), with
// the same rule the `line.take` command uses (edit-project.js). Writes nothing.
import { chooseStoryFromTranscripts } from '../edit/choose.js';
import { tokenSim, tokensOf } from '../edit/tokens.js';
import { invalid, notFound } from '../core/errors.js';
import { editorTakeWords, getEditorDraft } from './edit-drafts.js';

const SAME_WORD = 0.8;

/** The places (split on spaces) of the line's words that are not heard, in order, among the chosen words. */
function notHeard(text, selected) {
  const said = selected.flatMap((w) => tokensOf(w.text));
  let from = 0;
  return String(text).split(/\s+/).filter(Boolean).flatMap((word, place) => {
    const missing = tokensOf(word).some((token) => {
      const at = said.findIndex((other, i) => i >= from && tokenSim(token, other) >= SAME_WORD);
      if (at < 0) return true;
      from = at + 1;
      return false;
    });
    return missing ? [place] : [];
  });
}

/** -> { holds, notHeard: [word places of the line], measured }. */
export function lineWords(db, id, { lineId, takeId, firstWord, lastWord }) {
  const line = getEditorDraft(db, id).project.package.takePlan?.lines?.find((l) => l.id === lineId);
  if (!line) throw notFound('Line');
  const words = editorTakeWords(db, id).find((t) => t.id === takeId)?.words;
  if (!words || !Number.isInteger(firstWord) || !Number.isInteger(lastWord) || lastWord < firstWord || !words[firstWord] || !words[lastWord]) {
    throw invalid('Choose a measured range of source words for this line');
  }
  const selected = words.slice(firstWord, lastWord + 1);
  const measured = !selected.some((w) => w.est);
  const candidate = chooseStoryFromTranscripts([{ ...line, tokens: tokensOf(line.text) }], [{ id: takeId, words: selected }], tokensOf).lines[0];
  const holds = measured && candidate?.status === 'kept' && candidate.end > candidate.start;
  return { holds, measured, notHeard: holds ? [] : notHeard(line.text, selected) };
}
