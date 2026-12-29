// App v5 Home: the side column's data. What the app is working on (the active jobs) and the last 7 days (rows of
// GET /api/analytics/summary). Pure and immutable: no DOM, no network.
import { WEEK_DAYS } from '../../../v2/features/stats/best-of.js';
import { postsInWindow, views } from '../results/results.model.js';

// Which words a job gets; the first match counts. A job that makes nothing (a post, a number refresh, a backup, the look for his face in the takes) is not here, so it is not listed.
const DOING = Object.freeze([
  [/^content\.script$/, 'script'], [/^content\.qc$/, 'check'], [/^(?:riso\.)?voice\./, 'voice'],
  [/^takes\.join$/, 'join'], [/^takes\.transcribe$/, 'words'], [/^takes\.plan$/, 'pick'], [/^takes\.from_recording$/, 'take'], [/^content\.storyboard$/, 'plan'], [/^editor\.first-edit$/, 'first'],
  [/^content\.preview$|^editor\.(?:\w+-preview$|range)/, 'quick'],
  [/^(?:content\.render|cloud\.\w+|engine\.reels|(?:reels|riso)\.render|veo\.assemble)$/, 'video'],
  [/^imagepost\.(?:make|autodraft|import_check)$/, 'image'], [/^aiclips\./, 'clips'],
  [/^(?:content|takes|editor|fullai|shot|screen|aiclips|veo|riso)\.(?!(?:cleanup|face)$)/, 'other'],
]);
export const doingOf = (job) => DOING.find(([re]) => re.test(job.type))?.[1] ?? null;
// A job that looks again and again at work done on another computer waits between two looks: the work goes on.
const goesOn = (job) => job.status === 'running' || (job.status === 'queued' && job.type.endsWith('.poll'));

/** What a group of jobs is doing: the words of the one that goes on; else that all of it is paused, or that it has not started. */
function stateOf(jobs) {
  const on = jobs.find(goesOn);
  if (on) return doingOf(on);
  return jobs.every((j) => j.status === 'paused') ? 'paused' : 'queued';
}

/**
 * The snapshot's videos with the jobs the poller sees now: a job that has just begun counts at once, one that has just ended until the videos are read
 * again. So no list says that a video waits for him while "The app is working on" has it. jobs: as in workingOn.
 */
export const withJobs = (videos, jobs = []) => videos.map((v) => {
  const now = jobs.filter((j) => j.contentId === v.id);
  if (!now.length) return v;
  return Object.freeze({ ...v, jobs: Object.freeze([...v.jobs.filter((old) => !now.some((j) => j.id === old.id)), ...now]) });
});

/** The newest video of which a file is heard now, for its edit or beside his own, or null (the server's sentence: src/content/hears.js). */
export const waitsForWords = (videos) => videos.find((v) => (v.hears || v.hearsBeside) && v.jobs.some((j) => j.type === 'takes.transcribe')) ?? null;

/**
 * videos = the snapshot's; jobs = every active job { type, status, contentId } of the jobs poller, or undefined before its first answer (then the
 * videos' own jobs). -> [{ id, title, lang, what, doing, says }]: one row per video being made, then one row per kind of work whose job names no video
 * in the list (a voice run, a batch: id ''). what and doing are keys of the words; says = the sentence of a video of which a file is heard, or ''.
 */
export function workingOn(videos, jobs) {
  const making = (jobs ?? videos.flatMap((v) => v.jobs.map((j) => ({ ...j, contentId: v.id })))).filter(doingOf);
  const known = new Set(videos.map((v) => v.id));
  const own = videos.map((v) => [v, making.filter((j) => j.contentId === v.id)]).filter(([, mine]) => mine.length)
    .map(([v, mine]) => Object.freeze({ id: v.id, title: v.title, lang: v.lang, what: '', doing: stateOf(mine), says: mine.some((j) => j.type === 'takes.transcribe') ? v.hears || v.hearsBeside : '' }));
  const general = making.filter((j) => !known.has(j.contentId));
  const kinds = [...new Set(general.map(doingOf))];
  return Object.freeze([...own, ...kinds.map((what) => Object.freeze({ id: '', title: '', lang: '', what, says: '', doing: stateOf(general.filter((j) => doingOf(j) === what)) }))]);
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
