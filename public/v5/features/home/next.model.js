// App v5 Home: the one thing now and what comes after it. A stop first, then everything that waits for him (a failure, a check, an approved video), the
// newest first, then the scripts in the order of the status model (the oldest first). Failures used to come first and the oldest check before the newest:
// a film that came in last night was nowhere on Home. What NEEDS him is the Videos tab "Needs you" and nothing else: an approved video is ready to
// post, a script is a next idea. Pure: no DOM, no network, no server text.
import { failures, nextAction, stage as stageOf } from '../../../v2/shared/status-model.js';
import { failingPost, lastChangedFirst, tabOf } from '../videos/videos.model.js';
import { columnOf, linkOf } from './board.model.js';

export const STOPPED_ID = 'stopped'; // the stop has no video: this is its key in the "Later" list

const STOP_ITEM = Object.freeze({ kind: 'stopped', key: STOPPED_ID, id: '', title: '', lang: '', to: '', platform: '', coverUrl: null, frameUrl: null, updatedAt: '' });
const tapOf = (video) => failures(video).find((f) => f.oneTap) ?? null;

function itemOf(video, kind, { to, platform = '', since = '' } = {}) {
  const s = stageOf(video);
  const link = to ?? linkOf(video, columnOf(s));
  return Object.freeze({ kind, key: `${kind}:${platform}:${video.id}${since && `:${since}`}`, id: video.id, title: video.title, lang: video.lang, to: link, platform, coverUrl: video.coverUrl, frameUrl: video.frameUrl, updatedAt: video.updatedAt, editWaits: kind === 'review' && video.editWaits, soundWaits: video.soundWaits, noWords: kind === 'record' ? video.noWords : null });
}

/** A failure: a post opens the Post screen ('check' = only he can say whether the platform has it), a video that could not be made its own screen. */
function failedItem(video, tap) {
  // The key carries when it failed: the same video failing again, after a retry on another screen, is new and not put off.
  if (tap.source === 'render') return itemOf(video, 'failed', { since: video.updatedAt });
  const post = failingPost(video, tap);
  return itemOf(video, tap.fix === 'check' ? 'check' : 'fix', { to: 'post', platform: tap.platform ?? '', since: post?.updatedAt ?? video.updatedAt });
}

const OFFERED = Object.freeze({ needs: 'needs', ready: 'ready', drafts: 'ideas' }); // the Videos tabs Home offers something from -> its own lists

/** One video as an item, or null when it has nothing for him to do (one that is being made waits for the app, not for him). */
export function oneItem(video) {
  if (!OFFERED[tabOf(video)]) return null;
  const tap = tapOf(video);
  if (tap) return tabOf(video) === 'needs' ? failedItem(video, tap) : null; // its script is being written again: it waits for the app
  if (video.planWaits && tabOf(video) === 'needs' && stageOf(video) !== 'review') return itemOf(video, 'plan', { to: 'plan' });
  const { kind } = nextAction({ videos: [video] });
  if (kind === 'none') return null;
  // A check is of one version and one make of it: a video that was made again is new to watch, and so is one he changed in Edit since: an old "Later" does not hide it.
  const since = kind === 'review' ? [video.versionId, video.renderedAt, video.editWaits && 'edit'].filter(Boolean).join('@') : '';
  return itemOf(video, video.state === 'rejected' ? 'rejected' : kind, { since });
}

/** The first `limit` videos of the shared order: nextAction() is asked again without the ones it has already named. */
function inSharedOrder(videos, limit) {
  const take = (rest, found) => {
    const { video } = found.length < limit ? nextAction({ videos: rest }) : { video: null };
    return video ? take(rest.filter((v) => v !== video), [...found, video]) : found;
  };
  return take(videos, []);
}

/** The id of the ready video a free day offers (the first one of the shared order, never one with a failure), or ''. */
export function readyId(videos) {
  const { kind, video } = nextAction({ videos: videos.filter((v) => !tapOf(v)) });
  return kind === 'ready' ? video.id : '';
}

/**
 * The keys he put off that still name something he needs to do. The rest is forgotten: a stop that was released, or a need that is over, is new
 * when it comes back.
 */
export function stillLater(later, { videos = [], stopped = false }) {
  const keys = new Set([...videos.map((v) => oneItem(v)?.key), stopped ? STOPPED_ID : null]);
  return Object.freeze(later.filter((key) => keys.has(key)));
}

/**
 * videos = the snapshot's videos; stopped = all posting is stopped; later = the keys he put off, oldest press first (they come last, in that order).
 * A key is the video AND what it needs, so a video with a new need is not put off. -> up to `limit` items { kind, key, id, title, lang, to, platform, coverUrl, updatedAt }; kind: stopped | check | fix | failed | ready | review | record | rejected.
 */
export function nextItems({ videos = [], stopped = false, later = [], limit = 3 }) {
  const putOff = new Set(later);
  const fresh = videos.filter((v) => { const mine = oneItem(v); return mine && !putOff.has(mine.key); });
  const isScript = (v) => OFFERED[tabOf(v)] === 'ideas';
  const waiting = lastChangedFirst(fresh.filter((v) => !isScript(v)));
  const scripts = inSharedOrder(fresh.filter(isScript), limit);
  const waits = [stopped ? STOP_ITEM : null, ...videos.map(oneItem)].filter(Boolean);
  const last = later.map((key) => waits.find((item) => item.key === key));
  const first = stopped && !putOff.has(STOPPED_ID) ? [STOP_ITEM] : [];
  return Object.freeze([...first, ...[...waiting, ...scripts].map(oneItem), ...last.filter(Boolean)].slice(0, limit));
}

const ROWS = 2; // of each list

/** The first rows of a list; a stop he put off keeps the last one, so it is never cut off. */
function rowsOf(all) {
  const top = all.slice(0, ROWS);
  const stop = all.find((i) => i.kind === 'stopped');
  return Object.freeze(stop && !top.includes(stop) ? [...top.slice(0, ROWS - 1), stop] : top);
}

/**
 * Home's plan: { first, needs, ready, ideas, needsTotal }. first = the card (null when there is nothing to do). Each list = { items (the first
 * two), count (all of that kind but the card's) }. needsTotal = the number on the Videos tab "Needs you"; a stop he put off waits in `needs`
 * and is in its count, but it is no video, so it is not in needsTotal.
 */
export function homePlan({ videos = [], stopped = false, later = [] }) {
  const [first = null] = nextItems({ videos, stopped, later, limit: 1 });
  const stopWaits = stopped && first?.kind !== 'stopped';
  const listOf = (name) => {
    const mine = videos.filter((v) => v.id !== first?.id && OFFERED[tabOf(v)] === name && oneItem(v));
    const stop = name === 'needs' && stopWaits;
    return Object.freeze({ items: rowsOf(nextItems({ videos: mine, stopped: stop, later, limit: mine.length + 1 })), count: mine.length + (stop ? 1 : 0) });
  };
  return Object.freeze({ first, needs: listOf('needs'), ready: listOf('ready'), ideas: listOf('ideas'), needsTotal: videos.filter((v) => tabOf(v) === 'needs').length });
}
