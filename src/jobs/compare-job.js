// "AI muqabla" from start to his pick: the plan (shown before it runs), the run and its background job ('ai.compare'),
// the results with their checks, and his pick through the task's normal path. Tasks with a compare in the app: the
// Studio script, one Idea inbox draft, one scene of a script (with his rewrite instruction) and one comment's reply.
// `target` names the scene / comment; the instruction box is read for a scene only.
import { comparePlan, runCompareCalls } from '../ai/compare.js';
import { assertPickable, createRun, decideRun, failRun, getRun, markRunning, runView, saveRunResults, setRunJob } from '../ai/compare-store.js';
import { enqueue } from './queue.js';
import { assertNotHisWords } from '../content/his-words.js';
import { conflict, invalid } from '../core/errors.js';
import { applyScriptPick, scriptCandidate, scriptCompareInputs, scriptPlanInputs } from '../scripting/compare-script.js';
import { applyIdeaPick, ideaCandidate, ideaCompareInputs, ideaPlanInputs } from '../research/compare-ideas.js';
import { applyScenePick, sceneCandidate, sceneCompareInputs, sceneContext, scenePlanInputs } from '../scripting/compare-scene.js';
import { applyCommentPick, commentCandidate, commentCompareInputs, commentContext, commentPlanInputs } from '../community/compare-comments.js';

// needsContent: about one video (contentId); context: what the run keeps about its target (checked at start).
const ADAPTERS = Object.freeze({
  script: { needsContent: true, plan: scriptPlanInputs, inputs: scriptCompareInputs, candidate: scriptCandidate, apply: applyScriptPick },
  ideas: { needsContent: false, plan: ideaPlanInputs, inputs: ideaCompareInputs, candidate: ideaCandidate, apply: applyIdeaPick },
  scene: { needsContent: true, plan: scenePlanInputs, context: sceneContext, inputs: sceneCompareInputs, candidate: sceneCandidate, apply: applyScenePick },
  comments: { needsContent: false, plan: commentPlanInputs, context: commentContext, inputs: commentCompareInputs, candidate: commentCandidate, apply: applyCommentPick },
});
export const START_TASKS = Object.freeze(Object.keys(ADAPTERS));
const PICKS = Object.freeze(['A', 'B', 'C', 'none']);

function adapterFor(task) {
  const adapter = ADAPTERS[task];
  if (!adapter) throw invalid(`AI compare is only available for ${START_TASKS.join(', ')}`);
  return adapter;
}

/** What a compare would do (contestants, calls, $0, can it run), from the prompt it would really send. */
export function comparePlanFor({ db, secrets, settings, task, contentId = null, target = null }) {
  const adapter = adapterFor(task);
  if (adapter.needsContent && !contentId) throw invalid('Which video? (contentId required)');
  if (adapter.needsContent) assertNotHisWords(db, contentId); // several AIs would read what he said, and rewrite it
  const pre = adapter.plan({ db, settings, contentId, target });
  return {
    ...comparePlan({ settings, secrets, task, privacyClass: pre.privacyClass, extraCalls: pre.extraCalls, db }),
    contentId: adapter.needsContent ? contentId : null, target: adapter.context ? target : null,
  };
}

/**
 * A queued run and its background job; refused (409) with the reason when the plan cannot run. No AI call here.
 * `instructions` (his rewrite instruction) reaches the scene compare only; every other task never reads it.
 */
export function startCompare({ db, secrets, settings, task, contentId = null, target = null, instructions = null }) {
  const plan = comparePlanFor({ db, secrets, settings, task, contentId, target });
  if (!plan.canRun) throw conflict(plan.why, 'Setup → Secrets: add free keys for at least two of Gemini, OpenRouter, Groq and Cloudflare (Groq and Cloudflare take only public work); Setup → AI: turn Free AI on.');
  const adapter = adapterFor(task);
  const context = adapter.context ? adapter.context({ db, contentId: plan.contentId, target, instructions }) : {};
  return db.tx(() => {
    const runId = createRun(db, { task, contentId: plan.contentId, privacyClass: plan.privacyClass, context });
    // contentId: the Studio lists a video's jobs by it, so the video shows "Working: ai.compare" while it runs.
    const job = enqueue(db, { type: 'ai.compare', payload: { runId, ...(plan.contentId ? { contentId: plan.contentId } : {}) }, idempotencyKey: `compare:${runId}`, maxAttempts: 1 });
    setRunJob(db, runId, job.id);
    return { runId, job, plan };
  });
}

async function checked(adapter, args, entry) {
  if (entry.outcome !== 'ok') return { ...entry, findings: null, factProblems: null, checks: [], output: null };
  try {
    return { ...entry, ...(await adapter.candidate({ ...args, data: entry.data, provider: entry.provider, model: entry.model })) };
  } catch (err) {
    // The AI answered, but its answer cannot become a script / idea: a failed result, with why (no AI name in it).
    return { ...entry, outcome: 'failed', findings: null, factProblems: null, checks: [], output: null, error: `response could not be used: ${String(err.message).slice(0, 160)}` };
  }
}

/**
 * The 'ai.compare' job: build the task's prompt once, ask each eligible AI, check each answer, store the results (blind).
 * `order`, `now` and `fetcher` (the idea quote check's page reader) are for tests.
 */
export async function runCompareJob({ db, secrets, settings, runId, log = () => {}, jobId = null, now = Date.now, order, fetcher }) {
  const run = getRun(db, runId);
  if (!run) throw invalid(`AI compare ${runId} not found`);
  if (run.status !== 'queued') return { runId, skipped: `this compare is already ${run.status}` };
  const adapter = adapterFor(run.task);
  markRunning(db, runId);
  try {
    if (adapter.needsContent) assertNotHisWords(db, run.content_id); // he may have recorded since he asked
    const inputs = await adapter.inputs({ db, secrets, settings, contentId: run.content_id, context: run.context, log, jobId });
    const { entries, privacyClass, skipped } = await runCompareCalls({
      db, secrets, settings, task: run.task, system: inputs.system, user: inputs.user, schema: inputs.schema, schemaName: inputs.schemaName,
      privacyClass: inputs.privacyClass, jobId, contentId: run.content_id, now, ...(order ? { order } : {}),
    });
    const args = { db, settings, inputs, ...(fetcher ? { fetcher } : {}) };
    const results = await Promise.all(entries.map((e) => checked(adapter, args, e)));
    saveRunResults(db, runId, results, { privacyClass, skipped });
    log(`AI compare done: ${results.filter((r) => r.outcome === 'ok').length}/${results.length} results (blind: A/B)`);
    return { runId, results: results.length };
  } catch (err) {
    failRun(db, runId, err.message);
    throw err;
  }
}

/**
 * His verdict, a click: 'A' / 'B' / 'C' (that result goes the task's normal way) or 'none' ("koi achha nahi": nothing
 * changes). Only the label is read; the view then names each result's AI and model.
 */
export function pickCompare({ db, settings, runId, label }) {
  if (typeof label !== 'string' || !PICKS.includes(label)) throw invalid('Pick must be A, B, C or "none" (none of these)');
  const pick = label === 'none' ? null : label;
  const run = getRun(db, runId);
  const entry = assertPickable(run, pick);
  return db.tx(() => {
    const result = entry ? adapterFor(run.task).apply({ db, settings, run, entry }) : {};
    decideRun(db, runId, { label: pick, resultRef: result.ref ?? null });
    db.audit('owner', 'ai.compare.pick', runId, { task: run.task, label, provider: entry?.provider ?? null });
    return {
      versionId: result.versionId ?? null, versionNo: result.versionNo ?? null, waitingFor: result.waitingFor ?? null, draftId: result.draftId ?? null, commentId: result.commentId ?? null,
      view: runView(db, runId),
    };
  });
}
