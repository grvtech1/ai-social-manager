// What the app learned: the reads, each part on its own, so one that fails leaves the others standing. The caller passes the API client.
import { triesModel } from './tries.model.js';
import { coversByPost } from './why.model.js';

const unreadable = () => new Error('The app sent an answer this page cannot read. Reload the page.');

export async function loadWhy(api) {
  const why = await api('GET', '/api/analytics/why-views');
  if (!Array.isArray(why?.videos) || !why.videos.every((v) => v && typeof v.platforms === 'object')) throw unreadable();
  return why;
}

/** Pictures are an extra: a failed read leaves the prints with their titles. */
export async function loadCovers(api) {
  try { return coversByPost((await api('GET', '/api/my-videos'))?.videos); } catch { return new Map(); }
}

/** The live read comes first: it counts again and stores the counts the rows then carry. */
export async function loadTries(api) {
  const live = await api('GET', '/api/experiments/live');
  const rows = await api('GET', '/api/experiments');
  if (!Array.isArray(live) || !Array.isArray(rows)) throw unreadable();
  return triesModel(rows, live);
}

export const setTry = (api, id, status) => api('POST', `/api/experiments/${encodeURIComponent(id)}/status`, { status });
