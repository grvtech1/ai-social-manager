// App v5 Home: what needs him now, in order. A stop first, then the videos with a failure only he can fix (newest first), then the shared
// nextAction() order of the status model (ready, review, record). It used to read the board's columns left to right, so a ready script beat
// a video waiting for his check. Pure: no DOM, no network, no server text.
import { failures, nextAction, newestFirst, stage as stageOf } from '../../../v2/shared/status-model.js';
import { columnOf, linkOf } from './board.model.js';

export const STOPPED_ID = 'stopped'; // the stop has no video: this is its key in the "Later" list

const STOP_ITEM = Object.freeze({ kind: 'stopped', key: STOPPED_ID, id: '', title: '', lang: '', to: '', platform: '', coverUrl: null, updatedAt: '' });
const tapOf = (video) => failures(video).find((f) => f.oneTap) ?? null;

function itemOf(video, kind, { to, platform = '', since = '' } = {}) {
  const s = stageOf(video);
  const link = to ?? linkOf({ stage: s, editable: video.editable, fromRecording: video.fromRecording, failed: video.state === 'failed' }, columnOf(s));
  return Object.freeze({ kind, key: `${kind}:${platform}:${video.id}${since && `:${since}`}`, id: video.id, title: video.title, lang: video.lang, to: link, platform, coverUrl: video.coverUrl, updatedAt: video.updatedAt });
}

/** A failure: a post opens the Post screen ('check' = only he can say whether the platform has it), a video that could not be made its own screen. */
function failedItem(video, tap) {
  // The key carries when it failed: the same video failing again, after a retry on another screen, is new and not put off.
  if (tap.source === 'render') return itemOf(video, 'failed', { since: video.updatedAt });
  const post = video.posts.find((p) => p.platform === tap.platform && (tap.fix !== 'check' || p.manualCheck));
  return itemOf(video, tap.fix === 'check' ? 'check' : 'fix', { to: 'post', platform: tap.platform ?? '', since: post?.updatedAt ?? video.updatedAt });
}

/** One video as an item, or null when nothing about it needs him. */
function oneItem(video) {
  const tap = tapOf(video);
  if (tap) return failedItem(video, tap);
  const { kind } = nextAction({ videos: [video] });
  return kind === 'none' ? null : itemOf(video, video.state === 'rejected' ? 'rejected' : kind);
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
  const fresh = videos.filter((v) => !putOff.has(oneItem(v)?.key));
  const failed = newestFirst(fresh.filter(tapOf));
  const waiting = inSharedOrder(fresh.filter((v) => !tapOf(v)), limit);
  const waits = [stopped ? STOP_ITEM : null, ...videos.map(oneItem)].filter(Boolean);
  const last = later.map((key) => waits.find((item) => item.key === key));
  const first = stopped && !putOff.has(STOPPED_ID) ? [STOP_ITEM] : [];
  return Object.freeze([...first, ...[...failed, ...waiting].map(oneItem), ...last.filter(Boolean)].slice(0, limit));
}
