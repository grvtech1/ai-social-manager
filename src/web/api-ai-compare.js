// "AI muqabla" API (src/jobs/compare-job.js):
//   GET  /api/ai/compare/plan?task=script&contentId=…  — contestants, calls, $0, can it run (before anything runs)
//   GET  /api/ai/compare/scoreboard                     — Setup → AI: per task and AI, and the recommendation
//   GET  /api/ai/compare/runs?task=…&contentId=…&target=… — the latest runs (to reopen one)
//   POST /api/ai/compare            { task, contentId, target, instructions } — a run + its background job (202)
//        target: the scene (task 'scene') or the comment (task 'comments'); instructions: his scene-rewrite
//        instruction, read for task 'scene' only (the rewrite's own input).
//   GET  /api/ai/compare/:runId                         — the run: blind (A / B) until his pick
//   POST /api/ai/compare/:runId/pick { label }           — his click: 'A' | 'B' | 'C' | 'none'; nothing else is read
// Start and pick are laptop-only (a pick makes a new version to render, an idea draft or a reply draft); the phone may look.
import { AppError, invalid } from '../core/errors.js';
import { recentRuns, runView, scoreboard } from '../ai/compare-store.js';
import { comparePlanFor, pickCompare, startCompare, START_TASKS } from '../jobs/compare-job.js';
import { ok, readJson } from './http.js';

const laptopOnly = (req, what) => {
  if (req.viaPhone) throw new AppError('laptop_only', `${what} requires desktop (phone: view only)`, { status: 403 });
};
const taskOf = (value) => {
  if (!START_TASKS.includes(value)) throw invalid(`AI compare is only available for ${START_TASKS.join(', ')}`);
  return value;
};
const idOf = (value) => (typeof value === 'string' && /^[\w-]{1,80}$/.test(value) ? value : null);
// Only a scene compare takes typed text (as "Rewrite with AI" does); any other task never reads it.
const askOf = (task, value) => (task === 'scene' && typeof value === 'string' ? value.slice(0, 500) : null);

export function registerAiCompare(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  router.get('/api/ai/compare/plan', (req, res, _p, url) => {
    const q = url.searchParams;
    ok(res, comparePlanFor({ db, secrets, settings: getSettings(), task: taskOf(q.get('task')), contentId: idOf(q.get('contentId')), target: idOf(q.get('target')) }));
  });

  router.get('/api/ai/compare/scoreboard', (req, res) => ok(res, scoreboard(db)));

  router.get('/api/ai/compare/runs', (req, res, _p, url) => {
    const q = url.searchParams;
    ok(res, recentRuns(db, { task: taskOf(q.get('task')), contentId: idOf(q.get('contentId')), target: idOf(q.get('target')) }));
  });

  router.post('/api/ai/compare', async (req, res) => {
    laptopOnly(req, 'AI compare');
    const body = await readJson(req, 4096);
    const task = taskOf(body?.task);
    const started = startCompare({ db, secrets, settings: getSettings(), task, contentId: idOf(body?.contentId), target: idOf(body?.target), instructions: askOf(task, body?.instructions) });
    ok(res, { runId: started.runId, jobId: started.job.id, plan: started.plan }, 202);
  });

  router.get('/api/ai/compare/:runId', (req, res, { runId }) => ok(res, runView(db, runId)));

  router.post('/api/ai/compare/:runId/pick', async (req, res, { runId }) => {
    laptopOnly(req, 'Choosing one of the answers');
    const body = await readJson(req, 4096);
    // Only the label: any text that came with it is dropped here (never stored, never sent to an AI).
    ok(res, pickCompare({ db, settings: getSettings(), runId, label: body?.label }));
  });
}
