// Pure: his word cuts (takePlan.wordCuts), speed ranges (takePlan.speedRanges) and inserts (editSettings.inserts) carried onto a newly planned package, kept
// only where the take's words are still the same (same indices, same times). The rest is dropped and named in a plain
// note, never cut in the wrong place. Effects (editSettings.effects) are never dropped: they move with their sentence or are marked. Returns { package, note } (note null when nothing was dropped); no input is changed.
import { fitsWords, insideLine } from './edit-words.js';
import { replannedEffects } from './edit-effects-follow.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const total = ({ cuts, inserts, speeds = 0 }) => cuts + inserts + speeds;

/** "1 cut was removed", "2 inserts were removed", "1 cut and 2 inserts were removed": only the counts that are not zero. */
function removed({ cuts, inserts, speeds = 0 }, suffix = '') {
  const parts = [...(cuts ? [plural(cuts, 'cut')] : []), ...(inserts ? [plural(inserts, 'insert')] : []), ...(speeds ? [plural(speeds, 'speed change')] : [])];
  return `${parts.join(' and ')}${suffix} ${total({ cuts, inserts, speeds }) === 1 ? 'was' : 'were'} removed`;
}

/** The note for what was dropped: words changed on a take that is still there, or a take that is gone. null when nothing. */
function noteOf(changed, gone, goneTakes) {
  const sentences = [
    ...(total(changed) ? [`Your words changed, so ${removed(changed)}.`] : []),
    ...(total(gone) ? [`${goneTakes === 1 ? 'The take was' : `${goneTakes} takes were`} removed, so ${removed(gone, goneTakes === 1 ? ' on it' : ' on them')} too.`] : []),
  ];
  return sentences.length ? `${sentences.join(' ')} Check the edit.` : null;
}

/** wordsByTake: { [takeId]: words } of the takes with words; takeIds: every take the video still has (with words or not). */
export function carryWordEdits(previous, next, wordsByTake, takeIds = Object.keys(wordsByTake)) {
  const fits = (takeId, a, b, from, to) => fitsWords(wordsByTake[takeId], a, b, from, to);
  const isGone = (takeId) => !takeIds.includes(takeId);
  const oldCuts = previous.takePlan?.wordCuts ?? [];
  const wordCuts = oldCuts
    .map((x) => ({ takeId: x.takeId, ranges: x.ranges.filter((r) => fits(x.takeId, r.firstWord, r.lastWord, r.from, r.to)) }))
    .filter((x) => x.ranges.length);
  const oldInserts = previous.editSettings?.inserts ?? [];
  // A plan made line by line also keeps an insert only while its sentence is still kept (on the same take).
  const nextLines = next.takePlan?.engine === 'lines' && Array.isArray(next.takePlan.lines) ? next.takePlan.lines : null;
  const onKeptLine = (i) => !nextLines || nextLines.some((l) => l.status === 'kept' && l.takeId === i.takeId && l.end > l.start && insideLine({ start: i.from, end: i.to }, l));
  const inserts = oldInserts.filter((i) => fits(i.takeId, i.fromWord, i.toWord, i.from, i.to) && onKeptLine(i));

  const droppedCuts = oldCuts.flatMap((x) => x.ranges.filter((r) => !fits(x.takeId, r.firstWord, r.lastWord, r.from, r.to)).map(() => x.takeId));
  const droppedInserts = oldInserts.filter((i) => !inserts.includes(i)).map((i) => i.takeId);
  const oldSpeeds = previous.takePlan?.speedRanges ?? [];
  const speedRanges = oldSpeeds.filter((r) => fits(r.takeId, r.firstWord, r.lastWord, r.from, r.to));
  const droppedSpeeds = oldSpeeds.filter((r) => !speedRanges.includes(r)).map((r) => r.takeId);
  const count = (ids, gone) => ids.filter((takeId) => isGone(takeId) === gone).length;
  const changed = { cuts: count(droppedCuts, false), inserts: count(droppedInserts, false), speeds: count(droppedSpeeds, false) };
  const gone = { cuts: count(droppedCuts, true), inserts: count(droppedInserts, true), speeds: count(droppedSpeeds, true) };
  const goneTakes = new Set([...droppedCuts, ...droppedInserts, ...droppedSpeeds].filter(isGone)).size;

  const { wordCuts: _cuts, speedRanges: _speeds, ...bare } = next.takePlan ?? {};
  const plan = speedRanges.length ? { ...bare, speedRanges } : bare;
  const { inserts: _inserts, effects: _effects, ...settings } = next.editSettings ?? {};
  const effects = replannedEffects(previous, next, wordsByTake);
  const editSettings = { ...settings, ...(inserts.length ? { inserts } : {}), ...(effects.length ? { effects } : {}) };
  const { editSettings: _settings, ...rest } = next;
  const pkg = {
    ...rest,
    ...(next.takePlan ? { takePlan: wordCuts.length ? { ...plan, wordCuts } : plan } : {}),
    ...(Object.keys(editSettings).length ? { editSettings } : {}),
  };
  return { package: pkg, note: noteOf(changed, gone, goneTakes) };
}
