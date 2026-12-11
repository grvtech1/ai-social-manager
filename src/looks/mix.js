// "Mix looks for me" and "One look for all": the pure rules of the Make screen (P1D plan, PR D1). No database, no files, no random
// numbers: the same input gives the same answer. Inputs are never changed; answers are new frozen objects.
//   mixLooks({ lines, looks, availability, locked, limits, madeAs })
//     lines: [{ lineId, role, look?, source?, not? }] in script order; `look` with source 'ai' is the script plan's choice;
//       `not` = look keys this line must not get (Real screen on a line with no page to show).
//     locked: [{ lineId, look }] his own picks, kept as they are (a line with source 'owner' and a look counts as locked too).
//     availability: looksAvailability()'s answer; only a look with available === true can be picked.
//   -> { assignments: [{ lineId, look, reason }] (the mixed lines only), skipped: [{ look, reason }], notes: [string] }
import { LOOKS } from './catalog.js';
import { CLIPS_PER_MIX } from './limits.js';
import { searchLooks } from './mix-search.js';
import { AppError } from '../core/errors.js';

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze(x)));
const ranks = (...keys) => Object.freeze(keys);

/** What each kind of line likes best, in order (plan rule 3). A role not listed here falls back to the catalog order. */
export const ROLE_PREFERENCES = Object.freeze({
  hook: ranks('face', 'clip', '3d'),
  context: ranks('clip', '3d', 'face'),
  demo: ranks('screen', '3d'),
  explanation: ranks('3d', 'screen', 'text'),
  takeaway: ranks('text', '3d', 'face'),
  cta: ranks('face', 'text'),
});

const FACE = 'face';

/** The role list of a line; a role that is not one of ours (even a built-in object name) has none. */
const prefsOf = (role) => {
  const name = typeof role === 'string' ? role.toLowerCase() : '';
  return Object.hasOwn(ROLE_PREFERENCES, name) ? ROLE_PREFERENCES[name] : [];
};
/** The look keys a line must not get; anything that is not a list of names is no ban. */
const notOf = (line) => (Array.isArray(line.not) ? line.not.filter((k) => typeof k === 'string') : []);
const entryOf = (item) => (typeof item === 'string' ? LOOKS.find((l) => l.key === item) : item);
const labelFor = (key) => LOOKS.find((l) => l.key === key)?.label ?? key;
const lcFirst = (text) => (/^[A-Z][a-z]/.test(text) ? `${text[0].toLowerCase()}${text.slice(1)}` : text);
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
const leftOut = (label, reason) => `${label} left out: ${lcFirst(sentence(reason || 'it could not be checked'))}`;
const listNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Which mixable looks can be picked, and the ones left out with their reason (plan rules 1 and 6). */
function candidatesOf({ looks, availability, madeAs }) {
  const mixable = (looks ?? LOOKS).map(entryOf).filter((l) => l?.mixable);
  const noFace = (l) => l.key === FACE && madeAs === 'ai';
  const candidates = mixable.filter((l) => !noFace(l) && availability?.[l.key]?.available === true);
  const skipped = mixable.filter((l) => !candidates.includes(l)).map((l) => ({
    look: l.key,
    reason: leftOut(l.label, noFace(l) ? 'this video has no face video' : availability?.[l.key]?.reason),
  }));
  return { candidates, skipped };
}

/** His picks by line id: lines marked as his, then the `locked` list (which wins). */
function lockedByLine(lines, locked) {
  const picked = (k) => typeof k?.look === 'string' && k.look !== ''; // an entry with no look is not a pick
  const own = lines.filter((l) => l.source === 'owner' && picked(l)).map((l) => [l.lineId, l.look]);
  return new Map([...own, ...(locked ?? []).filter(picked).map((k) => [k.lineId, k.look])]);
}

/** Look keys in the order a line would like them: the plan's look, its role list, then the rest (all of them can be made). */
function rankFor(line, candidateKeys) {
  const wanted = [line.source === 'ai' ? line.look : null, ...prefsOf(line.role), ...candidateKeys];
  return [...new Set(wanted)].filter((k) => candidateKeys.includes(k));
}

function whyPicked({ look, line, label, forced }) {
  if (forced) return `${label} was the best look left for this line.`;
  if (line.source === 'ai' && line.look === look) return 'Kept the look from the script plan.';
  if (prefsOf(line.role).includes(look)) return `${label} suits this ${line.role} line.`;
  return `${label} keeps this line different from the lines next to it.`;
}

/** The exact search (mix-search.js) over the whole video; the answer lists the mixed lines only. */
function walk({ lines, candidates, locked, cap }) {
  const keys = candidates.map((l) => l.key);
  const fixed = lines.map((l) => locked.get(l.lineId) ?? null);
  const found = searchLooks({ fixed, ranked: lines.map((l) => rankFor(l, keys)), keys, cap, banned: lines.map(notOf) });
  const assignments = lines.flatMap((line, i) => (fixed[i] || !found.looks[i] ? [] : [{
    lineId: line.lineId, look: found.looks[i], reason: whyPicked({ look: found.looks[i], line, label: labelFor(found.looks[i]), forced: found.forced[i] }),
  }]));
  return { assignments, causes: found.causes, unassigned: found.unassigned };
}

/** One note for each cause that is true: his picks, the clip limits, or too few looks that can be made. */
function notesFor({ keptCount, candidates, causes, unassigned }) {
  const names = listNames(candidates.map((l) => l.label));
  return [
    ...(keptCount > 0 ? [`Kept ${keptCount} you chose.`] : []),
    ...(unassigned > 0 && !candidates.length ? ['No look can be made right now, so no line was changed.'] : []),
    ...(unassigned > 0 && candidates.length ? ['Some lines were left as they are because no look could be put there.'] : []),
    ...(causes.locked ? ['A few neighbouring shots match because of the looks you chose.'] : []),
    ...(causes.clips ? ['A few neighbouring shots match because AI clips are limited.'] : []),
    ...(causes.fewLooks ? [`Only ${names} can be made now, so some neighbouring shots look the same.`] : []),
  ];
}

/** Mix: every line he did not pick gets a look; no two neighbours the same when that can be done; never Paper drawing. */
export function mixLooks({ lines, looks, availability, locked, limits, madeAs }) {
  const lineList = lines ?? [];
  const { candidates, skipped } = candidatesOf({ looks, availability, madeAs });
  const lockedMap = lockedByLine(lineList, locked);
  const { assignments, causes, unassigned } = walk({ lines: lineList, candidates, locked: lockedMap, cap: limits?.CLIPS_PER_MIX ?? CLIPS_PER_MIX });
  const keptCount = lineList.filter((l) => lockedMap.has(l.lineId)).length;
  const notes = notesFor({ keptCount, candidates, causes, unassigned });
  return Object.freeze({ assignments: freezeAll(assignments), skipped: freezeAll(skipped), notes: Object.freeze(notes) });
}

function unavailable(look, entry, noFace) {
  const reason = noFace ? 'This video has no face video, so Your face cannot be used.' : (entry?.reason || 'This look is not known.');
  const fix = noFace ? 'Choose another look.' : (entry?.fix || 'Choose one of the looks in the list.');
  return new AppError('look_unavailable', reason, { status: 409, hint: fix, details: { look, reason, fix } });
}

/** One look for every line, his picks included (the owner's explicit choice, so Paper drawing is allowed when it can be made). */
export function oneLook({ lines, look, availability, madeAs }) {
  const entry = availability?.[look];
  const noFace = look === FACE && madeAs === 'ai';
  if (noFace || entry?.available !== true) throw unavailable(look, entry, noFace);
  const reason = `You chose ${labelFor(look)} for every shot.`;
  return Object.freeze({ assignments: freezeAll((lines ?? []).map((l) => ({ lineId: l.lineId, look, reason }))), skipped: Object.freeze([]), notes: Object.freeze([]) });
}
