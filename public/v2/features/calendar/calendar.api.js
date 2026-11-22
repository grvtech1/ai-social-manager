// R4-V2 P6-CAL: Calendar data and the server calls. loadCalendar() reads the videos from the shared app data (ONE snapshot, so the week, the Today
// strip and the shell badge cannot disagree) and the 30-day plan for the shown week through the shared query (deduped, aborted when the route
// changes). The calls are the v1 endpoints (public/js/views/calendar.js), unchanged. Pure at import: no DOM, no network; the real api and the
// settings are looked up on first use, so this file runs under node --test.
import { query } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { STRINGS } from '../../strings/en.js';
import { addDays, DEFAULT_TZ, DEFAULT_TIME } from './calendar.model.js';
import { publishContext } from '../videos/publishing.model.js';

const PLAN_TTL_MS = 2_000;
const PLAN_DAYS = 30;
const enc = encodeURIComponent;
/** The app's settings as the shell loaded them (state.settings), or null. */
export const readSettings = async () => (await import('../../core/dom.js')).state.settings ?? null;

/** An extra that may fail: its absence never blanks the page. A cancelled request (route change) is passed on. */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** The shell keeps the shared app data fresh (getAppData().start()): a page reads what is there and asks only when nothing has loaded yet, so a store change
 *  never starts another load (a page that repaints on a store change would otherwise loop). */
const ensureShared = (appData) => (appData.store.get().snapshot ? Promise.resolve() : soft(appData.load(), null));

/** deps (tests replace them): appData, ask (query), api(method, path), settings. Rejects only when the videos themselves cannot be read. */
export async function loadCalendar({ appData = getAppData(), ask = query, api = lazyApi, settings, weekStart } = {}) {
  const planPath = `/api/calendar?from=${weekStart}&to=${addDays(weekStart, 6)}`;
  const [plan] = await Promise.all([soft(ask(['calendar:plan', weekStart], () => api('GET', planPath), { ttl: PLAN_TTL_MS }), null), ensureShared(appData)]);
  const shared = appData.store.get();
  if (!shared.snapshot) throw new Error(shared.error || STRINGS.calendar.loadFailed);
  const config = await soft(settings === undefined ? readSettings() : Promise.resolve(settings), null);
  return {
    videos: shared.snapshot.videos, plan: Array.isArray(plan) ? plan : [], planFailed: !Array.isArray(plan),
    tz: config?.publishing?.timezone ?? DEFAULT_TZ, time: config?.publishing?.postTimes?.youtube ?? DEFAULT_TIME, settings: config,
  };
}

/** Puts a topic on the empty days of the next 30 days. overwrite: also gives new topics to slots with no video yet. */
export const fillPlan = (send, { overwrite = false } = {}) => send('POST', '/api/calendar/generate', { days: PLAN_DAYS, overwrite });
/** Makes the video of one plan slot. Resolves to { item }. */
export const makeFromSlot = (send, slotId) => send('POST', `/api/calendar/${enc(slotId)}/produce`);

/** What the Schedule sheet needs about one video: its checks (length, Facebook version), the accounts and the posts. */
export const loadPublishData = (send, id) => Promise.all([send('GET', `/api/content/${enc(id)}`), send('GET', '/api/accounts'), send('GET', '/api/posts')]).then(([detail, accounts, posts]) => ({ detail, accounts, posts }));

/** The input of openPublish() (shared/publish-sheet.js) for a video of the shared snapshot. */
export function publishInput(video, { detail = null, accounts = null, settings = null, posts = null } = {}) {
  const seconds = Number(detail?.render?.duration_s);
  return {
    video: { id: video.id, title: video.title, targetPlatforms: [...video.targets], ...publishContext(detail, video), plannedAt: null, durationS: seconds > 0 ? seconds : null, fbReady: Boolean(detail?.urls?.fb), fbNeedsReview: Boolean(detail?.urls?.fbNeedsReview) },
    accounts, settings, posts,
  };
}

/** The topics a slot can take (v1: the candidates, best score first). */
export const loadTopics = (send) => send('GET', '/api/topics?status=candidate');
/** Gives a slot a topic (the server also takes the topic's title). */
export const pickTopic = (send, slotId, topicId) => send('PUT', `/api/calendar/${enc(slotId)}`, { topic_id: topicId });
/** Saves the Edit sheet: slotPatch() of calendar.slot.js. */
export const saveSlot = (send, slotId, patch) => send('PUT', `/api/calendar/${enc(slotId)}`, patch);
