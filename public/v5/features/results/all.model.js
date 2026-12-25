// Results: the list of all videos and the picking of two of them. Pure.
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { asVideos } from './results.model.js';

export const PAGE = 20;
const PICKS = 2;
/** Newest first; each video once, with the views so far on each platform it is on. */
export function allVideos(posts) {
  const own = posts.filter(p => p.contentId && !p.sample && PLATFORMS.includes(p.platform));
  return asVideos(own).toSorted((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function togglePick(picked, id) {
  if (picked.includes(id)) return picked.filter(x => x !== id);
  return picked.length < PICKS ? [...picked, id] : picked;
}
export const picksFull = picked => picked.length === PICKS;
