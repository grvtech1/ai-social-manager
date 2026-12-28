// Edit: a change that could not be saved is lost only until the same thing is set again (pure). edit.route.js keeps the failures and asks here.
import { STRINGS } from '../../strings/en.js';

const L = STRINGS.edit.lost;
// Which thing a command is about; its other fields are what it sets there. A cut is about its words, whichever way it goes.
const ABOUT = Object.freeze(['type', 'effect', 'id', 'lineId', 'lineIds', 'takeId', 'fromWord', 'firstWord', 'lastWord', 'ranges']);
const WHAT = Object.freeze([
  [/^words\.cut$|\.decision$/, 'cut'], [/^caption\.line$/, 'caption'], [/^captions?\./, 'captionLook'], [/^effect\./, 'effect'], [/^insert\./, 'over'],
  [/^speed\./, 'speed'], [/^(?:mix|music|sfx)\./, 'sound'], [/^(?:pace|pauses)\./, 'pace'],
]);

/** [{ type, ... }] -> one key for each thing the commands set. */
export function setsOf(commands) {
  return [commands].flat().flatMap((command) => {
    const about = JSON.stringify(ABOUT.map((k) => command[k] ?? null));
    const { params = {}, ...rest } = command;
    const fields = command.type === 'words.cut' || command.type === 'insert.set' ? [] : [...Object.keys(rest).filter((k) => !ABOUT.includes(k)), ...Object.keys(params).map((k) => `params.${k}`)];
    return fields.length ? fields.map((f) => `${about} ${f}`) : [about];
  });
}

/** What he changed, in words: "a cut". */
export const whatOf = (commands) => L[WHAT.find(([re]) => re.test([commands].flat().at(-1)?.type ?? ''))?.[1] ?? 'any'];

/**
 * The failures that still matter after a save. `sets`: setsOf() what was saved. `words`: the words it cut or put back: a failed cut of more words keeps the
 * others, without Retry (that would undo the newer choice). A refused Next or Clean up lost nothing (`notChange`), so it goes.
 */
export function stillLost(fails, { sets = [], words = new Set() }) {
  return fails.filter((f) => !f.notChange && !(f.sets?.length && f.sets.every((x) => sets.includes(x)))).flatMap((f) => {
    const rest = f.words && [...f.words].filter((i) => !words.has(i));
    if (!rest || rest.length === f.words.size) return [f];
    return rest.length ? [{ ...f, task: null, words: new Set(rest) }] : [];
  });
}
