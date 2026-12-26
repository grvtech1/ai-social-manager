// App v5 Ideas: small pieces of text the views share. Pure.
import { fmt } from '../../strings/en.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { ageParts } from './story.model.js';

export const enc = encodeURIComponent;
export const storyHref = (id) => `#/ideas?id=${enc(id)}`;
export const videoHref = (id) => `#/script/${enc(id)}`;
export const viewHref = (view) => (view === 'today' ? '#/ideas' : `#/ideas?view=${view}`);

export const ageText = (hours) => { const { key, n } = ageParts(hours); return fmt(W.age[key], { n }); };
/** "2 hours ago" for a time stamp; '' when there is none. */
export const whenText = (at, now = Date.now()) => {
  const t = Date.parse(at ?? '');
  return Number.isFinite(t) ? ageText(Math.max(0, (now - t) / 3_600_000)) : '';
};
export const reasonText = (key, good) => W.reason[key]?.[good ? 'good' : 'bad'] ?? '';
export const countText = (n, one, many) => fmt(n === 1 ? one : many, { n: Number(n).toLocaleString('en-IN') });
export const langAttr = (story) => (story.lang ? story.lang : null);
