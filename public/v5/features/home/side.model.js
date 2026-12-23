// App v5 Home: the side column's data. What the app is working on (the jobs the shared snapshot already has) and the last 7 days (rows of
// GET /api/analytics/summary). Pure and immutable: no DOM, no network.
import { WEEK_DAYS } from '../../../v2/features/stats/best-of.js';
import { postsInWindow, views } from '../results/results.model.js';

// Which words a job gets. A job that is not here (a planned post, a number refresh) is not "making a video", so it is not listed.
const DOING = Object.freeze([
  [/^content\.script$/, 'script'], [/^(?:voice|takes)\./, 'voice'], [/^content\.qc$/, 'check'], [/^content\.render$/, 'video'],
  [/^(?:content\.(?:preview|storyboard|scene|edit_chat|stock_autopick)|cloud\.)/, 'other'],
]);
const doingOf = (job) => DOING.find(([re]) => re.test(job.type))?.[1] ?? null;

/** Video[] -> [{ id, title, lang, doing }]: one row per video being made. doing = a key of the words; a job that has not started says so. */
export function workingOn(videos) {
  return Object.freeze(videos.flatMap((v) => {
    const jobs = v.jobs.filter(doingOf);
    if (!jobs.length) return [];
    const running = jobs.find((j) => j.status === 'running');
    const doing = running ? doingOf(running) : jobs.every((j) => j.status === 'paused') ? 'paused' : 'queued';
    return [Object.freeze({ id: v.id, title: v.title, lang: v.lang, doing })];
  }));
}

/** The posts of the last 7 days: { posts, measured, views (the total of the measured ones), best: { title, lang, views } | null }. */
export function lastDays(rows, now) {
  const posts = postsInWindow(rows, now, WEEK_DAYS);
  const measured = posts.map((p) => ({ id: p.contentId, title: String(p.title ?? ''), views: views(p, true) })).filter((p) => p.views !== null);
  const sum = (list) => list.reduce((total, p) => total + p.views, 0);
  const videos = [...new Set(measured.map((p) => p.id))].map((id) => {
    const mine = measured.filter((p) => p.id === id);
    return Object.freeze({ id, title: mine[0].title, views: sum(mine) });
  });
  const best = videos.toSorted((a, b) => b.views - a.views)[0] ?? null;
  return Object.freeze({ posts: posts.length, measured: measured.length, views: sum(measured), best: best?.views > 0 ? best : null });
}
