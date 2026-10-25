// "AI muqabla" API (src/jobs/compare-job.js):
//   GET  /api/ai/compare/plan?task=script&contentId=…  — contestants, calls, $0, can it run (before anything runs)
//   GET  /api/ai/compare/scoreboard                     — Setup → AI: per task and AI, and the recommendation
//   GET  /api/ai/compare/runs?task=…&contentId=…        — the latest runs (to reopen one)
//   POST /api/ai/compare            { task, contentId }  — a run + its background job (202)
//   GET  /api/ai/compare/:runId                         — the run: blind (A / B) until his pick
//   POST /api/ai/compare/:runId/pick { label }           — his click: 'A' | 'B' | 'C' | 'none'; nothing else is read
// Start and pick are laptop-only (a pick makes a new version to render); the phone may look.
import { AppError, invalid } from '../core/errors.js';
import { recentRuns, runView, scoreboard } from '../ai/compare-store.js';
import { comparePlanFor, pickCompare, startCompare, START_TASKS } from '../jobs/compare-job.js';
import { ok, readJson } from './http.js';

const laptopOnly = (req, what) => {
  if (req.viaPhone) throw new AppError('laptop_only', `${what} laptop par karo: naya version render hoga`, { status: 403 });
};
const taskOf = (value) => {
  if (!START_TASKS.includes(value)) throw invalid(`AI muqabla sirf ${START_TASKS.join(' aur ')} ke liye hai`);
  return value;
};
const idOf = (value) => (typeof value === 'string' && /^[\w-]{1,80}$/.test(value) ? value : null);

export function registerAiCompare(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  router.get('/api/ai/compare/plan', (req, res, _p, url) => {
    const q = url.searchParams;
    ok(res, comparePlanFor({ db, secrets, settings: getSettings(), task: taskOf(q.get('task')), contentId: idOf(q.get('contentId')) }));
  });

  router.get('/api/ai/compare/scoreboard', (req, res) => ok(res, scoreboard(db)));

  router.get('/api/ai/compare/runs', (req, res, _p, url) => {
    const q = url.searchParams;
    ok(res, recentRuns(db, { task: taskOf(q.get('task')), contentId: idOf(q.get('contentId')) }));
  });

  router.post('/api/ai/compare', async (req, res) => {
    laptopOnly(req, 'AI muqabla');
    const body = await readJson(req, 4096);
    const started = startCompare({ db, secrets, settings: getSettings(), task: taskOf(body?.task), contentId: idOf(body?.contentId) });
    ok(res, { runId: started.runId, jobId: started.job.id, plan: started.plan }, 202);
  });

  router.get('/api/ai/compare/:runId', (req, res, { runId }) => ok(res, runView(db, runId)));

  router.post('/api/ai/compare/:runId/pick', async (req, res, { runId }) => {
    laptopOnly(req, 'Muqable ka faisla');
    const body = await readJson(req, 4096);
    // Only the label: any text that came with it is dropped here (never stored, never sent to an AI).
    ok(res, pickCompare({ db, settings: getSettings(), runId, label: body?.label }));
  });
}
