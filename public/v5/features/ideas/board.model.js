// App v5 Ideas: the order of today's board (the older screen's own queue order: today's picks, big stories, the week's picks, the rest) and what
// is off it: kept for later, or being removed. Pure.
import { buildIdeas } from '../../../v2/features/ideas/ideas.model.js';
import { toStory } from './story.model.js';

export const SECOND = 3; // smaller cuttings beside the big one
export const FIRST = 6; // thin strips at first
export const PART = 12; // thin cuttings drawn at a time

const byId = (topics) => new Map((Array.isArray(topics) ? topics : []).map((t) => [t?.id, t]));

/** topic id -> video id, from the videos the app already holds (their topic_id). */
export const videosByTopic = (videos) => new Map((Array.isArray(videos) ? videos : [])
  .filter((v) => v?.topic_id && v.state !== 'cancelled')
  .map((v) => [v.topic_id, v.id]));

/** { lead, second, rest, later, total, weakOnly, empty }. `hidden` = ids waiting to be removed; `laterIds` = ids kept for later, oldest first;
 *  `offTopics` = the ones off his subjects: never on the board, but kept in Later when he keeps one. */
export function buildBoard(topics, { now = Date.now(), laterIds = [], hidden = new Set(), videos = new Map(), maxAgeDays = 7, offTopics = [] } = {}) {
  const stored = (list) => {
    const raw = byId(list);
    return buildIdeas(list, now)
      .map((idea) => toStory(raw.get(idea.id), { now, maxAgeDays, videoId: videos.get(idea.id) ?? null }))
      .filter((s) => !hidden.has(s.id));
  };
  const ordered = stored(topics);
  const kept = new Set(laterIds);
  const open = ordered.filter((s) => !kept.has(s.id));
  const stories = new Map([...ordered, ...stored(offTopics)].map((s) => [s.id, s]));
  const later = laterIds.map((id) => stories.get(id)).filter(Boolean);
  return Object.freeze({
    lead: open[0] ?? null,
    second: Object.freeze(open.slice(1, 1 + SECOND)),
    rest: Object.freeze(open.slice(1 + SECOND)),
    order: Object.freeze(open.map((s) => s.id)),
    later: Object.freeze(later),
    total: ordered.length,
    weakOnly: open.length > 0 && open.every((s) => s.word === 'weak'),
    empty: open.length === 0,
  });
}

/** The next story the keys point at: J / down moves on, K / up moves back, and it stays inside the board. */
export function stepId(order, current, dir) {
  if (!order.length) return null;
  const at = order.indexOf(current);
  if (at < 0) return order[0];
  return order[Math.max(0, Math.min(order.length - 1, at + dir))];
}

/**
 * The board's key map. ev = { key, ctrlKey, metaKey, altKey }; ctx = { typing, dialog, onControl }.
 * 'next' | 'previous' | 'open' | 'make' | 'later' | null. Enter on a button or a link stays that button's own press.
 */
export function boardKey(ev, ctx) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ctx.typing || ctx.dialog) return null;
  if (ev.key === 'Enter') return ctx.onControl ? null : 'open';
  if (ev.key === 'ArrowDown') return 'next';
  if (ev.key === 'ArrowUp') return 'previous';
  return { j: 'next', k: 'previous', m: 'make', l: 'later' }[String(ev.key).toLowerCase()] ?? null;
}
