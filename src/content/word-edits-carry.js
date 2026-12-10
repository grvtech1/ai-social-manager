// Pure: his word cuts (takePlan.wordCuts) and inserts (editSettings.inserts) carried onto a newly planned package, kept
// only where the take's words are still the same (same indices, same times). The rest is dropped and named in a plain
// note, never cut in the wrong place. Returns { package, note } (note null when nothing was dropped); no input is changed.
import { fitsWords } from './edit-words.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function carryWordEdits(previous, next, wordsByTake) {
  const fits = (takeId, a, b, from, to) => fitsWords(wordsByTake[takeId], a, b, from, to);
  const oldCuts = previous.takePlan?.wordCuts ?? [];
  const wordCuts = oldCuts
    .map((x) => ({ takeId: x.takeId, ranges: x.ranges.filter((r) => fits(x.takeId, r.firstWord, r.lastWord, r.from, r.to)) }))
    .filter((x) => x.ranges.length);
  const oldInserts = previous.editSettings?.inserts ?? [];
  const inserts = oldInserts.filter((i) => fits(i.takeId, i.fromWord, i.toWord, i.from, i.to));
  const droppedCuts = oldCuts.reduce((n, x) => n + x.ranges.length, 0) - wordCuts.reduce((n, x) => n + x.ranges.length, 0);
  const droppedInserts = oldInserts.length - inserts.length;

  const { wordCuts: _cuts, ...plan } = next.takePlan ?? {};
  const { inserts: _inserts, ...settings } = next.editSettings ?? {};
  const editSettings = inserts.length ? { ...settings, inserts } : settings;
  const { editSettings: _settings, ...rest } = next;
  const pkg = {
    ...rest,
    ...(next.takePlan ? { takePlan: wordCuts.length ? { ...plan, wordCuts } : plan } : {}),
    ...(Object.keys(editSettings).length ? { editSettings } : {}),
  };
  const note = droppedCuts || droppedInserts
    ? `Your words changed, so ${plural(droppedCuts, 'cut')} and ${plural(droppedInserts, 'insert')} were removed. Check the edit.`
    : null;
  return { package: pkg, note };
}
