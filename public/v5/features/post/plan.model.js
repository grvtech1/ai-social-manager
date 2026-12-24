// UI3 step 5b (F14): the four decisions of the Post screen, each as one line (Where, When, Cover, Caption), and the sentence beside the main
// button that says exactly what will happen. Pure: no DOM, no network. The rules stay in post.model.js; this only says them.
import { buildPublishRequest } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { PLAN as W } from '../../strings/en.post-plan.js';
import { coverChoices } from './cover.model.js';
import { onKeys, whenLabel, whenParts } from './post.model.js';

const P = STRINGS.post;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
export const PLAN_ROWS = Object.freeze(['where', 'when', 'cover', 'caption']);

const listOf = (keys, trial) => LIST.format(keys.map((k) => (k === 'instagram' && trial ? W.trial : P.platform[k])));

/** 'Goes to Instagram and YouTube today, 6:30 pm.' It names what is chosen now, also while something still holds the button. */
export function goLine({ rows, choice, slot, picked, tz, now = Date.now(), trial = null }) {
  const keys = onKeys(rows);
  if (!keys.length) return P.chooseWhere;
  const names = listOf(keys, trial);
  if (choice === 'now') return fmt(W.goNow, { names });
  const at = whenParts((choice === 'slot' ? slot : picked) ?? {}, { now, tz });
  if (!at) return fmt(W.goNoTime, { names });
  return at.near ? fmt(W.goNear, { names, day: at.day.toLowerCase(), time: at.time }) : fmt(W.goOn, { names, day: at.day, time: at.time });
}

/** What the Settings change about that sentence: publishing paused or export-only, and a YouTube video that will not be public. */
export function goNotes({ rows, choice, rules }) {
  const keys = onKeys(rows);
  if (!keys.length) return Object.freeze([]);
  const hidden = keys.includes('youtube') && !(choice !== 'now' && rules.publicOnTime) ? W.youtubeAs[rules.youtubeAs] : '';
  return Object.freeze([rules.exportOnly ? STRINGS.postStates.exportOnly : rules.paused ? STRINGS.postStates.paused : '', hidden ?? ''].filter(Boolean));
}

function whereRow({ rows, trial }) {
  const keys = onKeys(rows);
  return { logos: keys, text: keys.length ? listOf(keys, trial) : W.noWhere, note: rows.some((r) => r.fix) ? W.fbWaits : '', needs: !keys.length };
}

function whenRow({ choice, slot, picked, tz, now }) {
  if (choice === 'now') return { text: W.now, note: '', needs: false };
  const at = choice === 'slot' ? slot : picked;
  const wrong = Boolean(buildPublishRequest({ choice, slot, picked, platforms: ['youtube'], tz, now }).error); // no time, or one that has passed
  return { text: whenLabel(at ?? {}, { now, tz }) || W.noTime, note: choice === 'slot' ? (slot?.planned ? P.plannedNote : P.slotNote) : '', needs: wrong };
}

function coverRow({ covers, coverMaking, coverNeeds }) {
  const { items, aiPick } = coverChoices(covers);
  const at = items.findIndex((c) => c.on);
  const text = coverMaking ? STRINGS.cover.making : at >= 0 ? fmt(W.cover, { n: at + 1, total: items.length }) : items.length ? W.noCoverChosen : W.noCover;
  return { text, note: at >= 0 && aiPick ? W.coverAi : '', thumb: at >= 0 ? items[at].url : '', needs: coverNeeds };
}

function captionRow({ typed, lang, unsaved, captionNeeds }) {
  const words = (typed.instagram.caption || typed.youtube.title || '').replace(/\s+/g, ' ').trim();
  return { text: words || W.noCaption, lang: words ? lang : '', note: unsaved ? W.unsaved : '', needs: captionNeeds || unsaved };
}

/**
 * The four rows: { key, text, note, needs, open, logos, thumb, lang }. open = the row he pressed Change on, and every row that needs him now
 * (an open question, unsaved words, a failure, no time): such a row cannot be folded away.
 */
export function planRows(state) {
  const made = { where: whereRow(state), when: whenRow(state), cover: coverRow(state), caption: captionRow(state) };
  return Object.freeze(PLAN_ROWS.map((key) => Object.freeze({ key, logos: [], thumb: '', lang: '', ...made[key], open: made[key].needs || state.open === key })));
}
