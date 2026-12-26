// App v5 (UI3 E1): what the two routine cards read. Existing addresses only, and every call here only reads: the settings, the plan of the days the job looks
// at, the videos that wait for his recording, the videos with his OK, and the folders made so far. A failed read throws; a damaged answer gives null.
import { loadPlan } from '../calendar/calendar.api.js';
import { planDays, readScripts, readWeek } from './ops.routines.model.js';

const settingsOf = async (request) => (await request('GET', '/api/settings'))?.settings ?? null;
const videosIn = (request, state) => request('GET', `/api/content?state=${state}`); // the list of his videos in one state, only read

/** What "Write the scripts of my plan now" would do at this moment. */
export async function readScriptsState(request) {
  const settings = await settingsOf(request);
  const days = planDays(settings);
  if (!days) return null;
  const [slots, scripted] = await Promise.all([loadPlan(request, days.from, days.to), videosIn(request, 'scripted')]);
  return readScripts({ settings, slots, scripted, days });
}

/** What "Make this week's folder now" would take, and the folders made so far. */
export async function readWeekState(request) {
  const [settings, bundles, approved] = await Promise.all([settingsOf(request), request('GET', '/api/bundles'), videosIn(request, 'approved')]);
  return readWeek({ settings, bundles, approved });
}
