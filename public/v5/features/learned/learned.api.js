// What the app learned: the reads, each part on its own, so one that fails leaves the others standing. The caller passes the API client.
import { diaryModel, judgesModel, rulesModel, steerModel } from './rules.model.js';
import { triesModel } from './tries.model.js';
import { coversByPost } from './why.model.js';
import { askModel } from './ask.model.js';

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

export async function loadQuestions(api) {
  const answers = await api('GET', '/api/learning/questions');
  if (!Array.isArray(answers) || !answers.every((q) => Array.isArray(q?.platforms))) throw unreadable();
  return askModel(answers);
}
export const keepQuestion = (api, key) => api('POST', `/api/learning/questions/${encodeURIComponent(key)}/keep`);

export const setTry = (api, id, status) => api('POST', `/api/experiments/${encodeURIComponent(id)}/status`, { status });

export async function loadRules(api) {
  const data = await api('GET', '/api/learning/rules');
  if (!Array.isArray(data?.rules)) throw unreadable();
  return rulesModel(data);
}
export const turnRuleOn = (api, key, seen) => api('POST', `/api/learning/rules/${encodeURIComponent(key)}/confirm`, seen ? { seen } : {});
export const turnRuleOff = (api, key) => api('POST', `/api/learning/rules/${encodeURIComponent(key)}/undo`);
export const seedRules = (api) => api('POST', '/api/learning/seed');

export async function loadDiary(api) {
  const rows = await api('GET', '/api/learning');
  if (!Array.isArray(rows)) throw unreadable();
  return diaryModel(rows);
}
export const loadJudges = async (api) => judgesModel(await api('GET', '/api/learning/how-he-judges'));
export const loadSteer = async (api) => steerModel(await api('GET', '/api/learning/state'));
export const workOutAgain = (api) => api('POST', '/api/learning/update');
