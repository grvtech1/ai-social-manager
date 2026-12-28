// Edit: a change that could not be saved is lost only until the same thing is set again (pure). edit.route.js keeps the failures and asks here.
import { STRINGS } from '../../strings/en.js';

const L = STRINGS.edit.lost;
// Which thing a command is about; its other fields are what it sets there. A cut is about its words, whichever way it goes.
const ABOUT = Object.freeze(['type', 'effect', 'id', 'lineId', 'lineIds', 'takeId', 'fromWord', 'firstWord', 'lastWord', 'ranges']);
const WHAT = Object.freeze([
  [/^words\.cut$|\.decision$/, 'cut'], [/^caption\.line$/, 'caption'], [/^captions?\./, 'captionLook'], [/^effect\./, 'effect'], [/^insert\./, 'over'],
  [/^speed\./, 'speed'], [/^(?:mix|music|sfx)\./, 'sound'], [/^(?:pace|pauses)\./, 'pace'],
]);

// These say it with fewer fields, and what else they carry can change: an effect he has, a file or card at a word, the take of a sentence.
const SPOTS = Object.freeze([[/^effect\./, ['id']], [/^insert\./, ['takeId', 'fromWord']], [/^line\.take$/, ['lineId']]]);
const ALL = ' *'; // a clear: whatever was set there no longer matters

const spotOf = (command) => SPOTS.find(([re, names]) => re.test(command.type) && names.every((k) => command[k] !== undefined));
function aboutOf(command) {
  const spot = spotOf(command);
  return JSON.stringify(spot ? [command.type.split('.')[0], ...spot[1].map((k) => command[k])] : ABOUT.map((k) => command[k] ?? null));
}
function fieldsOf(command) {
  const { type, params = {}, reset = [], why: _why, ...rest } = command;
  const names = spotOf(command)?.[1] ?? ABOUT;
  // A file or card is set whole: on other words it is another change, not a newer value of the same one.
  const own = Object.keys(rest).filter((k) => !names.includes(k)).map((k) => (type === 'insert.set' && k === 'toWord' ? `${k}:${rest[k]}` : k));
  return [...own, ...[...Object.keys(params), ...reset].map((k) => `params.${k}`)];
}

/** [{ type, ... }] -> one key for each thing the commands set: what it is about, a space, the field. */
export function setsOf(commands) {
  const list = [commands].flat();
  // A file moved to other words goes as two commands and is one change: of the file at the old word.
  if (list.length === 2 && list[0].type === 'insert.clear' && list[1].type === 'insert.set') return ['place', `file:${list[1].file?.assetId}`].map((k) => `${aboutOf(list[0])} ${k}`);
  return list.flatMap((command) => {
    const about = aboutOf(command);
    if (/^(?:effect|insert)\.clear$/.test(command.type)) return [about + ALL];
    const fields = fieldsOf(command);
    return fields.length ? fields.map((f) => `${about} ${f}`) : [about];
  });
}

/** Is this key set by a save? By the same thing, by a clear of what it is about; a refused "None" also by another look at that word. */
function settled(key, sets) {
  const all = key.slice(0, key.lastIndexOf(' ')) + ALL;
  return sets.includes(key) || sets.includes(all) || (key === all && key.startsWith('["insert"') && sets.some((x) => x.startsWith(all.slice(0, -1))));
}

/** What he changed, in words: "a cut". */
export const whatOf = (commands) => L[WHAT.find(([re]) => re.test([commands].flat().at(-1)?.type ?? ''))?.[1] ?? 'any'];

/**
 * The failures that still matter after a save. `sets`: setsOf() what was saved. `words`: the words it cut or put back: a failed cut of more words keeps the
 * others, without Retry (that would undo the newer choice). A refused Next or Clean up lost nothing (`notChange`), so it goes.
 */
export function stillLost(fails, { sets = [], words = new Set() }) {
  return fails.filter((f) => !f.notChange && !(f.sets?.length && f.sets.every((x) => settled(x, sets)))).flatMap((f) => {
    const rest = f.words && [...f.words].filter((i) => !words.has(i));
    if (!rest || rest.length === f.words.size) return [f];
    return rest.length ? [{ ...f, task: null, words: new Set(rest) }] : [];
  });
}
