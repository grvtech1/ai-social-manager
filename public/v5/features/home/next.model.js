// App v5 Home: what needs him now, in order. A stop first, then the videos with a failure only he can fix (newest first), then the shared
// nextAction() order of the status model (ready, review, record). It used to read the board's columns left to right, so a ready script beat
// a video waiting for his check. Pure: no DOM, no network, no server text.
import { failures, nextAction, newestFirst, stage as stageOf } from '../../../v2/shared/status-model.js';
import { columnOf, linkOf } from './board.model.js';

export const STOPPED_ID = 'stopped'; // the stop has no video: its place in the "Later" list goes by this name

const STOP_ITEM = Object.freeze({ kind: 'stopped', id: '', title: '', lang: '', to: '', platform: '', coverUrl: null, updatedAt: '' });
const tapOf = (video) => failures(video).find((f) => f.oneTap) ?? null;

function itemOf(video, kind, { to, platform = '' } = {}) {
  const s = stageOf(video);
  const link = to ?? linkOf({ stage: s, editable: video.editable, fromRecording: video.fromRecording }, columnOf(s));
  return Object.freeze({ kind, id: video.id, title: video.title, lang: video.lang, to: link, platform, coverUrl: video.coverUrl, updatedAt: video.updatedAt });
}

/** A failure: a post opens the Post screen ('check' = only he can say whether the platform has it), a video that could not be made its own screen. */
function failedItem(video, tap) {
  if (tap.source === 'render') return itemOf(video, 'failed');
  return itemOf(video, tap.fix === 'check' ? 'check' : 'fix', { to: 'post', platform: tap.platform ?? '' });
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
 * videos = the snapshot's videos; stopped = all posting is stopped; later = the ids he put off, oldest press first (they come last, in that order).
 * -> up to `limit` items { kind, id, title, lang, to, platform, coverUrl, updatedAt }; kind: stopped | check | fix | failed | ready | review | record | rejected.
 */
export function nextItems({ videos = [], stopped = false, later = [], limit = 3 }) {
  const putOff = new Set(later);
  const fresh = videos.filter((v) => !putOff.has(v.id));
  const failed = newestFirst(fresh.filter(tapOf));
  const waiting = inSharedOrder(fresh.filter((v) => !tapOf(v)), limit);
  const last = later.map((id) => {
    if (id === STOPPED_ID) return stopped ? STOP_ITEM : null;
    const video = videos.find((v) => v.id === id);
    return video ? oneItem(video) : null;
  });
  const first = stopped && !putOff.has(STOPPED_ID) ? [STOP_ITEM] : [];
  return Object.freeze([...first, ...[...failed, ...waiting].map(oneItem), ...last.filter(Boolean)].slice(0, limit));
}
