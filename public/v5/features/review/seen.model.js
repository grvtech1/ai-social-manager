// "Have I shown this before?": the server's answer (src/content/seen-videos.js) turned into the words and the two prints of each
// finding. Pure.
import { fmt } from '../../strings/en.js';
import { SEEN as T } from '../../strings/en.seen.js';
import { ownPath } from '../../core/own-path.js';

/** Findings shown open; the rest fold away so the checks and the OK stay near. */
export const OPEN = 2;

const many = (n, forms) => fmt(n === 1 ? forms.one : forms.many, { n });

export const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "12 Dec", with the year when it is not this one. */
export function day(iso, now) {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' };
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...year }).format(date);
}

const CARD = Object.freeze({ clip: 'picture', page: 'picture', motion: 'card', insert: 'card', card: 'card' });

const whenOf = (there) => (there.waiting ? 'waiting' : there.added ? 'added' : 'posted');

function sentence(f, date) {
  const on = T.on[whenOf(f.there)];
  if (f.kind === 'start') return fmt(f.also ? on.startTitle : on.start, { date });
  if (f.kind === 'title') return fmt(on.title, { date });
  const noun = CARD[f.card] ?? 'picture';
  if (f.kind === 'card') return fmt(on[noun], { date });
  if (f.here.at === null || f.there.at === null) return T.twiceNoTime[noun];
  const forms = f.times > 2 ? T.times : T.twice;
  return fmt(forms[noun], { n: f.times, a: clock(f.here.at), b: clock(f.there.at) });
}

function wordLines(f) {
  if (f.kind === 'start' || f.kind === 'title') return [fmt(T.nowWords, { words: f.here.words }), fmt(T.thenWords, { words: f.there.words })];
  return f.here.words ? [fmt(T.cardWords, { words: f.here.words })] : [];
}

/** What was found in so many older videos that it is no finding: openings first, then the cards as one sentence. */
function usualSentences(usual) {
  const openings = usual.filter((u) => u.kind !== 'card').map((u) => fmt(T.usual[u.kind], { n: u.count, words: u.words }));
  const cards = usual.filter((u) => u.kind === 'card');
  if (!cards.length) return openings;
  if (cards.length > 1) return [...openings, fmt(T.usual.many, { n: cards.length })];
  const [{ card, count, words }] = cards;
  const form = CARD[card] !== 'card' ? 'picture' : words ? 'card' : 'cardBare';
  return [...openings, fmt(T.usual[form], { n: count, words })];
}

/** Why a print has no picture, in its frame. */
function missing(side, { old, makeFirst }) {
  const state = side.picture.state === 'ready' ? 'gone' : side.picture.state;
  if (state === 'later') return T.loading;
  if (state === 'failed') return T.noMake;
  if (state === 'gone') return old ? T.gone : T.goneHere;
  return makeFirst && !old ? T.notMade : T.noTime;
}

function print(side, { old, makeFirst, label, date, press }) {
  const url = side.picture.state === 'ready' ? ownPath(side.picture.url, ['/files/']) : null;
  const time = side.at === null ? '' : clock(side.at);
  return {
    label, date, url,
    at: time ? fmt(T.at, { time }) : '',
    note: url ? '' : missing(side, { old, makeFirst }),
    failed: side.picture.state === 'failed',
    ...(time ? press(time) : {}),
  };
}

function item(f, { contentId, now, madeAt, makeFirst, player }) {
  const inside = f.there.contentId === contentId;
  const { waiting, changed } = f.there;
  const date = inside || waiting ? '' : day(f.there.date, now);
  // Post plays the current version: a time from another cut would open the wrong moment.
  const time = f.there.at === null || changed ? '' : `?at=${Math.floor(f.there.at)}`;
  const olderHref = inside ? null : `#/post/${encodeURIComponent(f.there.contentId)}${time}`;
  const seek = (side) => (at) => (player && !makeFirst ? { seek: side.at, name: fmt(T.playHere, { time: at }) } : {});
  const openName = waiting ? (changed ? T.openWaitingChanged : T.openWaiting) : (changed ? T.openChanged : T.openThere);
  const open = (at) => ({ href: olderHref, name: fmt(openName, { date, time: at }) });
  // under the older print, as under "Now": one word, then the day it went out or was added
  const label = waiting ? T.waiting : f.there.added ? T.added : T.then;
  return {
    say: sentence(f, date),
    lines: [...wordLines(f), ...(changed ? [T.changed] : []), ...(f.more ? [many(f.more, T.also)] : [])],
    now: print(f.here, { old: false, makeFirst, label: T.now, date: day(madeAt, now), press: seek(f.here) }),
    then: inside
      ? print(f.there, { old: false, makeFirst, label: T.again, date: '', press: seek(f.there) })
      : print(f.there, { old: true, makeFirst, label, date, press: open }),
    link: inside ? null : { href: olderHref, text: T.open, name: fmt(T.openName, { title: f.there.title }), title: f.there.title },
  };
}

/** The one line shown when there is no finding. It says "nothing like this" only when everything was compared and nothing left out. */
function calmLine(answer, usual) {
  if (!answer.compared) return answer.unread ? T.noneCompared : T.nothingYet;
  if (!answer.comparable) return T.noWords;
  if (usual.length) return fmt(T.usualLine, { usual: usual[0] });
  if (answer.unread || answer.drawings || answer.makeFirst || answer.noWords) return T.partial;
  return many(answer.compared, answer.waiting ? T.noneWaiting : T.none);
}

/** `player`: Check shows a player for this video, so a print of it can be pressed to jump there. */
export function seenModel(answer, { contentId, now, player = true }) {
  const items = answer.findings.map((f) => item(f, { contentId, now, madeAt: answer.madeAt, makeFirst: answer.makeFirst, player }));
  const found = items.length > 0;
  const usual = usualSentences(answer.usual ?? []);
  const summary = found ? many(items.length, T.found) : calmLine(answer, usual);
  const saidAbove = !found && usual.length && summary.endsWith(usual[0]);
  return {
    found,
    summary,
    short: !found && usual.length ? T.noNew : summary,
    said: saidAbove ? usual[0] : '', // the usual the long sentence holds: in the fold when the closed line is the short one
    usualNotes: found ? 0 : usual.length - (saidAbove ? 1 : 0),
    open: items.slice(0, OPEN),
    folded: items.slice(OPEN),
    items,
    foldText: items.length > OPEN ? many(items.length - OPEN, T.more) : '',
    onlyApp: answer.waiting ? T.onlyAppWaiting : T.onlyApp,
    retryPictures: items.some((i) => i.now.failed || i.then.failed),
    notes: [
      ...(saidAbove ? usual.slice(1) : usual),
      ...(answer.makeFirst ? [T.makeFirst] : []),
      ...(answer.noWords && answer.comparable ? [T.noSpoken] : []),
      ...(answer.moreRepeats ? [many(answer.moreRepeats, T.moreRepeats)] : []),
      ...(answer.unread ? [many(answer.unread, T.unread)] : []),
      ...(answer.drawings ? [T.drawings] : []),
    ],
  };
}

export const picturesWanted = (answer) => answer.findings.some((f) => f.here.picture.state === 'later' || f.there.picture.state === 'later');

/** The same answer with every print in one state turned into another. */
function withState(answer, from, to) {
  const side = (s) => (s.picture.state === from ? { ...s, picture: { state: to, url: null } } : s);
  return { ...answer, findings: answer.findings.map((f) => ({ ...f, here: side(f.here), there: side(f.there) })) };
}

/** When the pictures could not be asked for: every print still waiting says so. */
export const picturesFailed = (answer) => withState(answer, 'later', 'failed');

/** When he asks for them again: the failed prints wait again. */
export const picturesAgain = (answer) => withState(answer, 'failed', 'later');
