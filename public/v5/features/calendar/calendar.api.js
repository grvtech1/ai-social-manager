// App v5 Calendar: the calls to the existing API (src/web/api-content.js). `api(method, path, body)` is v2's transport (CSRF, timeouts, ApiError).
// The one server addition: POST /api/calendar/generate also takes skipDates and answers with the days it planned.
const enc = encodeURIComponent;

/** GET /api/calendar -> the plan slots from the day `from` to the day `to`. Throws when the plan cannot be read. */
export async function loadPlan(api, from, to) {
  const answer = await api('GET', `/api/calendar?from=${enc(from)}&to=${enc(to)}`);
  if (!Array.isArray(answer)) throw new Error('The plan came back in a form the app does not know.');
  return answer;
}

/** GET /api/topics?status=candidate -> the topics a plan can take, best first. */
export async function loadTopics(api) {
  const answer = await api('GET', '/api/topics?status=candidate');
  return Array.isArray(answer) ? answer : [];
}

/** PUT /api/calendar/:id { topic_id }: the plan takes the topic and its title. */
export const pickTopic = (api, slotId, topicId) => api('PUT', `/api/calendar/${enc(slotId)}`, { topic_id: topicId });

/** PUT /api/calendar/:id with the fields of the edit form (slotPatch of the v2 Calendar). */
export const saveSlot = (api, slotId, patch) => api('PUT', `/api/calendar/${enc(slotId)}`, patch);

/** POST /api/calendar/:id/produce: starts the script of the slot's topic and links the new video to the slot. Resolves to { item }. */
export const makeFromSlot = (api, slotId) => api('POST', `/api/calendar/${enc(slotId)}/produce`);

/** POST /api/calendar/generate for the days `start`.. (`days` of them), leaving `skipDates` and every day that has a post alone. Resolves to { start, end, created, dates }. */
export const fillPlan = (api, { start, days, overwrite, skipDates }) => api('POST', '/api/calendar/generate', { startDate: start, days, overwrite, skipDates, leaveDaysWithPosts: true });

/** The number of plans a day gets (settings.production.ideasPerDay), at least 1. */
export const perDayOf = (settings) => Math.max(1, Math.floor(Number(settings?.production?.ideasPerDay)) || 1);
