// What the app learned: the answer of /api/analytics/why-views turned into what the page says. Pure.
// The server gives one reason per video (verdict.key); here they are counted, biggest group first. Videos with views only ('early')
// or with nothing ('none') do not count as numbers.
import { LEARN as L } from '../../strings/en.learned.js';
import { ageRange, agoOf, fill } from './age.js';

const T = L.lead;
/** Also the order between groups of the same size: what to mend comes before what held. */
export const KEYS = Object.freeze(['opening', 'middle', 'mixed', 'good']);
export const PRINTS = 6;
const SPEAKERS = Object.freeze(['face', 'voice', 'ai']);

const round = (x) => Math.round(x);
const num = (x) => x.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** The watching numbers one platform gave for a video, in words. */
function watchFacts(platform, stats) {
  const facts = [];
  if (platform === 'instagram' && Number.isFinite(stats.skip)) facts.push(fill(L.video.skip, { n: round(stats.skip) }));
  if (platform === 'youtube' && Number.isFinite(stats.stayed)) facts.push(fill(L.video.stayed, { n: round(stats.stayed) }));
  if (platform !== 'facebook' && Number.isFinite(stats.share)) facts.push(fill(L.video.share, { n: round(stats.share * 100) }));
  else if (platform !== 'facebook' && Number.isFinite(stats.avgS)) facts.push(fill(L.video.seconds, { n: round(stats.avgS) }));
  return facts;
}

const watchTimes = (video) => Object.values(video.platforms ?? {}).map((p) => p?.watchAt).filter(Boolean);

/** One video as the page shows it: its numbers per platform, the age of the oldest of them, its picture. */
export function videoItem(video, { covers, now }) {
  const lines = Object.entries(video.platforms ?? {})
    .map(([platform, stats]) => ({ platform: L.platform[platform] ?? platform, facts: watchFacts(platform, stats) }))
    .filter((line) => line.facts.length);
  const times = watchTimes(video);
  const oldest = times.length ? times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
  const cover = Object.values(video.platforms ?? {}).map((p) => covers?.get(p?.postId)).find(Boolean) ?? null;
  return { id: video.contentId, title: video.title || L.video.noTitle, lines, age: agoOf(oldest, now), cover };
}

function sentence(groups, total) {
  const [first, second] = groups;
  const phrase = (group) => (group.items.length === 1 ? T.whatOne : T.what)[group.key];
  return second && second.items.length === first.items.length
    ? fill(T.tie, { n: first.items.length, total, what: phrase(first), other: phrase(second) })
    : fill(T.sentence, { n: first.items.length, total, what: phrase(first) });
}

function basis(judged, total, now) {
  const range = ageRange(judged.flatMap(watchTimes), now);
  if (!range) return '';
  if (total === 1) return fill(T.basisSingle, { old: range.oldest });
  return range.same ? fill(T.basisOne, { total, old: range.oldest }) : fill(T.basis, { total, old: range.oldest, new: range.newest });
}

function tooFew(videos, have, min) {
  if (!videos) return fill(T.noVideos, { min });
  if (!have) return fill(T.fewNone, { min });
  return fill(have === 1 ? T.fewSome : T.fewMany, { have, min, need: min - have });
}

/** The first thing on the page, and the groups under it. */
export function whyModel(why, { now = Date.now(), covers = null } = {}) {
  const videos = why.videos;
  const min = why.rules?.minGroup ?? 3;
  const judged = videos.filter((v) => KEYS.includes(v.verdict?.key));
  const groups = KEYS
    .map((key) => ({ key, items: judged.filter((v) => v.verdict.key === key).map((v) => videoItem(v, { covers, now })) }))
    .filter((group) => group.items.length)
    .sort((a, b) => b.items.length - a.items.length);
  const enough = judged.length >= min;
  const count = (key) => videos.filter((v) => v.verdict?.key === key).length;
  const lead = enough
    ? { enough, sentence: sentence(groups, judged.length), next: T.next[groups[0].key], basis: basis(judged, judged.length, now), items: groups[0].items, key: groups[0].key }
    : {
      enough, sentence: tooFew(videos.length, judged.length, min), next: '', basis: basis(judged, judged.length, now), key: null,
      items: judged.map((v) => videoItem(v, { covers, now })),
      viewsOnly: count('early'), noNumbers: count('none'),
    };
  return { lead, min, groups: enough ? groups : [] };
}

function speakerColumn(kind, row, min, own) {
  // The server's middle value is of the videos that HAVE that number: when they are few, the cell says how few.
  const cell = (x, unit, platform, key) => {
    if (!Number.isFinite(x)) return { text: L.speak.none, from: '' };
    const n = own.filter((v) => Number.isFinite(v.platforms?.[platform]?.[key])).length;
    return { text: fill(unit, { n: num(Math.round(x * 10) / 10) }), from: n >= min || n === (row?.videos ?? 0) ? '' : n === 1 ? L.speak.fromOne : fill(L.speak.from, { n }) };
  };
  return {
    kind, label: L.speak.kind[kind] ?? kind, videos: row?.videos ?? 0, early: (row?.videos ?? 0) < min,
    skip: cell(row?.igSkip, L.speak.percent, 'instagram', 'skip'), watched: cell(row?.igAvgS, L.speak.seconds, 'instagram', 'avgS'),
    yt: cell(row?.ytViews, '{n}', 'youtube', 'views'), ig: cell(row?.igViews, '{n}', 'instagram', 'views'),
  };
}

/** His face, his voice and an AI voice side by side (and any other kind that has a video). */
export function speakModel(why, { now = Date.now() } = {}) {
  const min = why.rules?.minGroup ?? 3;
  const rows = why.bySpeaker ?? [];
  const extra = rows.map((r) => r.kind).filter((kind) => !SPEAKERS.includes(kind));
  const times = why.videos.flatMap((v) => Object.values(v.platforms ?? {}).flatMap((p) => [p?.at, p?.watchAt])).filter(Boolean);
  const range = ageRange(times, now);
  const ages = !range ? '' : range.same ? fill(L.speak.age, { old: range.oldest }) : fill(L.speak.ages, { old: range.oldest, new: range.newest });
  return { min, ages, columns: [...SPEAKERS, ...extra].map((kind) => speakerColumn(kind, rows.find((r) => r.kind === kind), min, why.videos.filter((v) => v.speaker === kind))) };
}

/** Post id -> picture address, from /api/my-videos (app videos and his own files that name a post). */
export function coversByPost(myVideos) {
  return new Map((myVideos ?? []).flatMap((v) => (v.coverUrl ? (v.posts ?? []).map((p) => [p.id, v.coverUrl]) : [])));
}
