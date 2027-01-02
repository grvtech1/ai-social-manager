// UI3 step 5b (F14): the four decisions of the Post screen, each as one line (Where, When, Cover, Caption), and the sentence beside the main
// button that says exactly what will happen. Pure: no DOM, no network. The rules stay in post.model.js; this only says them.
import { buildPublishRequest, uploadsEarly, zonedMs, localParts } from '../../../js/publish-spacing.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { CHECK_POST } from '../../strings/en.check-post.js';
import { PLAN as W } from '../../strings/en.post-plan.js';
import { captionIssue } from './caption.model.js';
import { coverChoices } from './cover.model.js';
import { onKeys, whenLabel, whenParts } from './post.model.js';
import { canStill } from './states.model.js';

const P = STRINGS.post;
const NAMES = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });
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

const zoneName = (timeZone, at) => new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(at).find((p) => p.type === 'timeZoneName').value;

/**
 * What the sentence leaves out: publishing paused or export-only, a YouTube video that will not be public (the server's own rule: private
 * until its time only when it is uploaded early), and a time that is not in the time zone of this computer (localTz).
 */
export function goNotes({ rows, choice, slot, picked, tz, now = Date.now(), localTz = tz, rules, waits = {} }) {
  const keys = onKeys(rows);
  if (!keys.length) return Object.freeze([]);
  const when = choice === 'now' ? null : choice === 'slot' ? slot : picked;
  const at = when ? zonedMs(when.date, when.time, tz) : now;
  // a platform whose limit has not started again by then cannot take it at that time
  const early = keys.filter((k) => waits[k] > at).map((k) => fmt(CHECK_POST.limit.early, { name: P.platform[k], when: whenLabel(localParts(waits[k], tz), { now, tz }).replace(/^(Today|Tomorrow)\b/, (day) => day.toLowerCase()) }));
  const opens = Number.isNaN(at) ? rules.publicOnTime : uploadsEarly(rules.publicOnTime, at, now);
  const hidden = keys.includes('youtube') && !opens ? W.youtubeAs[rules.youtubeAs] : '';
  const zone = when && zoneName(tz, now) !== zoneName(localTz, now) ? fmt(W.otherZone, { zone: zoneName(tz, now) }) : '';
  return Object.freeze([rules.exportOnly ? STRINGS.postStates.exportOnly : rules.paused ? STRINGS.postStates.paused : '', ...early, hidden ?? '', zone].filter(Boolean));
}

const WAITS = Object.freeze({ facebook: W.fbWaits, youtube: W.ytWaits });

/** It stands open while YouTube waits for his answer: he would plan the video without it and not notice. */
function whereRow({ rows, trial }) {
  const keys = onKeys(rows);
  const waits = rows.filter((r) => r.fix);
  return { logos: keys, text: keys.length ? listOf(keys, trial) : W.noWhere, note: waits.map((r) => WAITS[r.key]).join(' · '), needs: !keys.length || waits.some((r) => r.fix === 'repeat') };
}

function whenRow({ choice, slot, picked, tz, now }) {
  if (choice === 'now') return { text: W.now, note: '', needs: false };
  const at = choice === 'slot' ? slot : picked;
  const wrong = Boolean(buildPublishRequest({ choice, slot, picked, platforms: ['youtube'], tz, now }).error); // no time, or one that has passed
  const why = slot?.after ? fmt(CHECK_POST.limit.moved, { names: slot.after }) : slot?.planned ? P.plannedNote : P.slotNote;
  return { text: whenLabel(at ?? {}, { now, tz }) || W.noTime, note: choice === 'slot' ? why : '', needs: wrong };
}

/** A row he may not change: its choice still reads, with why, and there is no Change button. */
const still = (row, why) => ({ ...row, note: why, needs: false, fixed: true });

/**
 * { caption, cover }: why both stay as they are, or null. Once the video is out somewhere it cannot be approved again, so a new
 * caption or cover would end the OK that the posts still to come need. With nothing left to send, nothing is locked.
 */
export function outLocks(itemState, states = [], rows = []) {
  const sent = states.filter((s) => s.sent).map((s) => s.key);
  const left = states.some((s) => !s.sent) || canStill(rows);
  if (itemState !== 'published' || !sent.length || !left) return null;
  const values = { names: NAMES.format(sent.map((k) => P.platform[k])) };
  return Object.freeze({ caption: fmt(CHECK_POST.lock.caption, values), cover: fmt(CHECK_POST.lock.cover, values) });
}

function coverRow({ covers, coverMaking, coverNeeds, noVideo = false }) {
  if (noVideo) return { text: CHECK_POST.head.coverLater, note: '', needs: false, fixed: true }; // nothing to choose yet
  const { items, aiPick } = coverChoices(covers);
  const at = items.findIndex((c) => c.on);
  const text = coverMaking ? STRINGS.cover.making : at >= 0 ? fmt(W.cover, { n: at + 1, total: items.length }) : items.length ? W.noCoverChosen : W.noCover;
  return { text, note: at >= 0 && aiPick ? W.coverAi : '', thumb: at >= 0 ? items[at].url : '', needs: coverNeeds };
}

/** The words of the platforms that are on (all of them while none is), and what is wrong with any of those. Facebook takes the Instagram words. */
function captionRow({ rows, typed, lang, unsaved, captionNeeds }) {
  const keys = onKeys(rows);
  const reel = keys.find((k) => k !== 'youtube');
  const uses = (key) => !keys.length || keys.includes(key);
  const words = ((reel || !keys.length ? typed.instagram.caption : '') || (uses('youtube') ? typed.youtube.title : '')).replace(/\s+/g, ' ').trim();
  const issues = [[reel, 'instagram'], [keys.includes('youtube') && 'youtube', 'youtube']].filter(([key]) => key)
    .map(([key, from]) => [key, captionIssue(from, typed[from])]).filter(([, issue]) => issue).map(([key, issue]) => `${P.platform[key]}: ${issue}`);
  return { text: words || W.noCaption, lang: words ? lang : '', note: [unsaved ? W.unsaved : '', ...issues].filter(Boolean).join(' · '), needs: captionNeeds || unsaved };
}

/**
 * The four rows: { key, text, note, needs, open, logos, thumb, lang }. open = the row he pressed Change on, and every row that needs him now
 * (an open question, unsaved words, a failure, no time): such a row cannot be folded away.
 */
export function planRows(state) {
  const made = { where: whereRow(state), when: whenRow(state), cover: coverRow(state), caption: captionRow(state) };
  const { locked } = state;
  if (locked) Object.assign(made, { cover: still(made.cover, locked.cover), caption: still(made.caption, locked.caption) });
  return Object.freeze(PLAN_ROWS.map((key) => Object.freeze({ key, logos: [], thumb: '', lang: '', ...made[key], open: !made[key].fixed && (made[key].needs || state.open === key) })));
}
