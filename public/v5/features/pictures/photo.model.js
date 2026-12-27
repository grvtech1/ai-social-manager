// A real photo, or his own picture, on a slide: what the app takes and what is sent. Pure: values in, values out. The limits are the server's own
// (api-imageposts.js shotBody and photoBody, api-content.js the asset kinds).
import { LIMITS, ownFile, safeLink } from '../../../v2/features/posts/posts.api.js';
import { fmt } from '../../strings/en.js';
import { MORE } from '../../strings/en.pictures-more.js';

const P = MORE.photo;
export const FILE_MAX = 15 * 1024 * 1024;
export const Q_MIN = 2;
export const HEADING_MAX = 60;
export const CREDIT_MAX = 90;
const TYPES = new Set(['image/png', 'image/jpeg']);
const NAME = /\.(png|jpe?g)$/i;
export const USAGE = Object.freeze(['owned', 'cc', 'licensed']);

/** The line under a picture is longer in the new looks than in Classic. */
export const captionMax = (raw) => ((raw?.template ?? 'classic') === 'classic' ? 120 : 200);

/** Why no slide can be added ('' = one can). */
export const fullReason = (doc) => ((doc?.slides?.length ?? 0) >= LIMITS.slidesMax ? fmt(P.full, { max: LIMITS.slidesMax }) : '');

/** Where a new slide can go: after the cover and after every slide but the last. The value is the server's `after`. */
export const afterChoices = (doc) => (doc?.slides ?? []).slice(0, -1).map((_, i) => Object.freeze({ value: i, label: i === 0 ? P.afterCover : fmt(P.after, { n: i + 1 }) }));

/** His pick, or the slide in his hand: always a place the post has. */
export const afterOf = (doc, picked, at = 0) => Math.max(0, Math.min(picked ?? at, (doc?.slides?.length ?? 2) - 2));

/** Why this picture cannot go yet ('' = it can). `tick` = he looked for private details; `rights` = he may use the photo. */
export function ownProblem({ file, kind, tick, credit, rights }) {
  if (!file) return P.needFile;
  if (!(TYPES.has(file.type) || (!file.type && NAME.test(file.name ?? '')))) return P.badType;
  if (file.size > FILE_MAX) return P.tooBig;
  if (kind === 'photo') {
    if (!String(credit ?? '').trim()) return P.needCredit;
    return rights ? '' : P.needRights;
  }
  return tick ? '' : P.needTick;
}

/** The query of POST /api/assets for this picture. A pasted picture has no name of its own. */
export function uploadQuery({ file, kind, credit, usage }) {
  const ext = file.type === 'image/jpeg' ? 'jpg' : 'png';
  const filename = NAME.test(file.name ?? '') ? file.name : `${kind === 'photo' ? 'photo' : 'screen'}.${ext}`;
  if (kind !== 'photo') return { kind: 'screenshot', usage_rights: 'owned', filename };
  return { kind: 'image', usage_rights: USAGE.includes(usage) ? usage : 'owned', filename, attribution: String(credit).trim().slice(0, CREDIT_MAX), rights_note: 'Real photo on an image post, credit shown on the slide' };
}

const words = (text, max) => String(text ?? '').trim().slice(0, max) || null;

export const shotBody = ({ assetId, kind, heading, line, credit, after }, max) => ({
  assetId, heading: words(heading, HEADING_MAX), caption: words(line, max), after,
  ...(kind === 'photo' ? { credit: words(credit, CREDIT_MAX) } : {}),
});

export const photoBody = ({ title, use, heading, line, after }, max) => (use === 'cover'
  ? { title, use }
  : { title, use, after, heading: words(heading, HEADING_MAX), caption: words(line, max) });

/** Enter in the search box is the Search press (a key held down, or one that only ends a composed word, is not). */
export const isSearchKey = (ev) => ev.key === 'Enter' && !ev.repeat && !ev.isComposing && ev.target?.id === 'pic-ph-q';

/** The answer of the search as rows the page may show: only our own small pictures and https pages. */
export const photoRows = (answer) => Object.freeze((Array.isArray(answer?.results) ? answer.results : []).filter((r) => typeof r?.title === 'string' && r.title.startsWith('File:')).map((r) => Object.freeze({
  title: r.title,
  name: String(r.title).replace(/^File:/, '').replace(/\.[A-Za-z]{2,4}$/, ''),
  credit: String(r.credit ?? ''),
  license: String(r.license ?? ''),
  restrictions: String(r.restrictions ?? ''),
  thumb: ownFile(r.thumb) ? r.thumb : null,
  page: safeLink(r.page),
})));

/** What the search box starts with: the words the AI noted for a photo, or the story's title. Nothing is sent until he presses Search. */
export const firstQuery = (raw) => String(raw?.spec?.photoQuery ?? (raw?.kind === 'news' ? raw?.title ?? '' : '')).slice(0, 100);

/** Did the picture arrive although the reply was lost? A screen picture or photo of his own is found by its file. */
export const hasAsset = (doc, assetId) => (doc?.slides ?? []).some((s) => s.assetId === assetId || s.photo?.assetId === assetId);

/** How many pictures of his own stand in the post: it grows when a photo arrived. */
export const pictureSignature = (doc) => JSON.stringify((doc?.slides ?? []).map((s) => [s.type, s.assetId ?? null, s.photo ?? null]));
