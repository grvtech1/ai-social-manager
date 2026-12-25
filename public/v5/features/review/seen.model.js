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

const CARD = Object.freeze({ clip: 'picture', page: 'picture', motion: 'card', insert: 'card' });

function sentence(f, date) {
  if (f.kind === 'start') return fmt(f.also ? T.startTitle : T.start, { date });
  if (f.kind === 'title') return fmt(T.titleLine, { date });
  const noun = CARD[f.card] ?? 'picture';
  if (f.kind === 'card') return fmt(T.card[noun], { date });
  if (f.here.at === null || f.there.at === null) return T.twiceNoTime[noun];
  const forms = f.times > 2 ? T.times : T.twice;
  return fmt(forms[noun], { n: f.times, a: clock(f.here.at), b: clock(f.there.at) });
}

function wordLines(f) {
  if (f.kind === 'start' || f.kind === 'title') return [fmt(T.nowWords, { words: f.here.words }), fmt(T.thenWords, { words: f.there.words })];
  return f.here.words ? [fmt(T.cardWords, { words: f.here.words })] : [];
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
    ...(time ? press(time) : {}),
  };
}

function item(f, { contentId, now, madeAt, makeFirst }) {
  const inside = f.there.contentId === contentId;
  const date = inside ? '' : day(f.there.date, now);
  const olderHref = inside ? null : `#/post/${encodeURIComponent(f.there.contentId)}${f.there.at === null ? '' : `?at=${Math.floor(f.there.at)}`}`;
  const seek = (side) => (time) => ({ seek: side.at, name: fmt(T.playHere, { time }) });
  const open = (time) => ({ href: olderHref, name: fmt(T.openThere, { date, time }) });
  return {
    say: sentence(f, date),
    lines: [...wordLines(f), ...(f.more ? [many(f.more, T.also)] : [])],
    now: print(f.here, { old: false, makeFirst, label: T.now, date: day(madeAt, now), press: makeFirst ? () => ({}) : seek(f.here) }),
    then: inside
      ? print(f.there, { old: false, makeFirst, label: T.again, date: '', press: seek(f.there) })
      : print(f.there, { old: true, makeFirst, label: date, date: '', press: open }),
    link: inside ? null : { href: olderHref, text: T.open, name: fmt(T.openName, { title: f.there.title }), title: f.there.title },
  };
}

export function seenModel(answer, { contentId, now }) {
  const items = answer.findings.map((f) => item(f, { contentId, now, madeAt: answer.madeAt, makeFirst: answer.makeFirst }));
  const found = items.length > 0;
  const nothing = answer.compared ? many(answer.compared, T.none) : T.nothingYet;
  return {
    found,
    summary: found ? many(items.length, T.found) : nothing,
    open: items.slice(0, OPEN),
    folded: items.slice(OPEN),
    items,
    foldText: items.length > OPEN ? many(items.length - OPEN, T.more) : '',
    notes: [
      ...(answer.makeFirst ? [T.makeFirst] : []),
      ...(answer.moreRepeats ? [many(answer.moreRepeats, T.moreRepeats)] : []),
      ...(answer.unread ? [many(answer.unread, T.unread)] : []),
      ...(answer.drawings ? [T.drawings] : []),
    ],
  };
}

export const picturesWanted = (answer) => answer.findings.some((f) => f.here.picture.state === 'later' || f.there.picture.state === 'later');

/** The same answer when the pictures could not be asked for: every print still waiting says so. */
export function picturesFailed(answer) {
  const side = (s) => (s.picture.state === 'later' ? { ...s, picture: { state: 'failed', url: null } } : s);
  return { ...answer, findings: answer.findings.map((f) => ({ ...f, here: side(f.here), there: side(f.there) })) };
}
