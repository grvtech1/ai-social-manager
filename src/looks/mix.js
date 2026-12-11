// "Mix looks for me" and "One look for all": the pure rules of the Make screen (P1D plan, PR D1). No database, no files, no random
// numbers: the same input gives the same answer. Inputs are never changed; answers are new frozen objects.
//   mixLooks({ lines, looks, availability, locked, limits, madeAs })
//     lines: [{ lineId, role, look?, source? }] in script order; `look` with source 'ai' is the script plan's choice.
//     locked: [{ lineId, look }] his own picks, kept as they are (a line with source 'owner' and a look counts as locked too).
//     availability: looksAvailability()'s answer; only a look with available === true can be picked.
//   -> { assignments: [{ lineId, look, reason }] (the mixed lines only), skipped: [{ look, reason }], notes: [string] }
import { LOOKS } from './catalog.js';
import { CLIPS_PER_MIX } from './limits.js';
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

const CLIP = 'clip';
const FACE = 'face';
const CLIP_WINDOW = 4; // at most one AI clip in any 4 lines in a row
// The relaxations of the neighbour rule, tried in order when a line has no look left: [ignore next locked, ignore previous].
const RELAX_STEPS = Object.freeze([[false, false], [true, false], [true, true]]);

/** The role list of a line; a role that is not one of ours (even a built-in object name) has none. */
const prefsOf = (role) => {
  const name = typeof role === 'string' ? role.toLowerCase() : '';
  return Object.hasOwn(ROLE_PREFERENCES, name) ? ROLE_PREFERENCES[name] : [];
};
const entryOf =(item) => (typeof item === 'string' ? LOOKS.find((l) => l.key === item) : item);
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

function pickLeastUsed(top, used) {
  return top.reduce((best, key) => ((used.get(key) ?? 0) < (used.get(best) ?? 0) ? key : best));
}

/** Rule 4: not the previous look, not the next locked look, clip limits; of the top two the least used. */
function choose({ ranked, prev, nextLocked, clipOk, used }) {
  for (const [dropNext, dropPrev] of RELAX_STEPS) {
    const options = ranked.filter((k) => (dropPrev || k !== prev) && (dropNext || k !== nextLocked) && (k !== CLIP || clipOk));
    if (options.length) return pickLeastUsed(options.slice(0, 2), used);
  }
  return null;
}

function whyPicked({ look, line, label, forced }) {
  if (forced) return `${label} was the best look left for this line.`;
  if (line.source === 'ai' && line.look === look) return 'Kept the look from the script plan.';
  if (prefsOf(line.role).includes(look)) return `${label} suits this ${line.role} line.`;
  return `${label} keeps this line different from the lines next to it.`;
}

function walk({ lines, candidates, locked, cap }) {
  const keys = candidates.map((l) => l.key);
  const final = lines.map((l) => locked.get(l.lineId) ?? null);
  const used = new Map();
  const assignments = [];
  let clips = 0;
  let forcedAny = false;
  lines.forEach((line, i) => {
    if (final[i]) { used.set(final[i], (used.get(final[i]) ?? 0) + 1); return; }
    const ranked = rankFor(line, keys);
    const around = [...final.slice(Math.max(0, i - CLIP_WINDOW + 1), i), ...final.slice(i + 1, i + CLIP_WINDOW)];
    const prev = final[i - 1] ?? null;
    const nextLocked = locked.get(lines[i + 1]?.lineId) ?? null;
    const look = choose({ ranked, prev, nextLocked, clipOk: clips < cap && !around.includes(CLIP), used });
    if (!look) return;
    const forced = look === prev || look === nextLocked;
    forcedAny ||= forced;
    final[i] = look;
    used.set(look, (used.get(look) ?? 0) + 1);
    clips += look === CLIP ? 1 : 0;
    assignments.push({ lineId: line.lineId, look, reason: whyPicked({ look, line, label: labelFor(look), forced }) });
  });
  return { assignments, forcedAny };
}

function notesFor({ keptCount, candidates, forcedAny, anyFree }) {
  const labels = candidates.map((l) => l.label);
  return [
    ...(keptCount > 0 ? [`Kept ${keptCount} you chose.`] : []),
    ...(!labels.length && anyFree ? ['No look can be made right now, so no line was changed.'] : []),
    ...(forcedAny && labels.length <= 2 ? [`Only ${listNames(labels)} can be made now, so some neighbouring shots look the same.`] : []),
    ...(forcedAny && labels.length > 2 ? ['A few neighbouring shots match because of the looks you chose.'] : []),
  ];
}

/** Mix: every line he did not pick gets a look; no two neighbours the same when that can be done; never Paper drawing. */
export function mixLooks({ lines, looks, availability, locked, limits, madeAs }) {
  const lineList = lines ?? [];
  const { candidates, skipped } = candidatesOf({ looks, availability, madeAs });
  const lockedMap = lockedByLine(lineList, locked);
  const { assignments, forcedAny } = walk({ lines: lineList, candidates, locked: lockedMap, cap: limits?.CLIPS_PER_MIX ?? CLIPS_PER_MIX });
  const keptCount = lineList.filter((l) => lockedMap.has(l.lineId)).length;
  const notes = notesFor({ keptCount, candidates, forcedAny, anyFree: keptCount < lineList.length });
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
