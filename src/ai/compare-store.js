// "AI muqabla" storage (migration 26): runs, their blind results, his verdict, and the Setup → AI scoreboard.
// Blind: a run's view names no AI and no model until he has picked (or said "koi achha nahi"). His verdict is a label
// only; nothing he types is stored. The drafts he did not pick stay in output_json for reference.
import { conflict, invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { providerById } from './provider-registry.js';

const MIN_FOR_ADVICE = 3;
const TASK_NAMES = Object.freeze({ script: 'Script', ideas: 'Ideas', extract: 'Source summary', imagepost: 'Image posts', scene: 'Scene rewrite', comments: 'Comment replies' });
const ALWAYS_SHOWN = Object.freeze(['script', 'ideas']);

const nameOf = (id) => providerById(id)?.name ?? id;

export function createRun(db, { task, contentId = null, privacyClass = 'private', context = {}, jobId = null }) {
  const id = newId('cmp');
  db.run('INSERT INTO ai_compare_runs (id, task, content_id, privacy_class, status, job_id, context_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, task, contentId, privacyClass, 'queued', jobId, JSON.stringify(context), nowIso());
  return id;
}

export function setRunJob(db, runId, jobId) {
  db.run('UPDATE ai_compare_runs SET job_id = ? WHERE id = ?', jobId, runId);
}

export function markRunning(db, runId) {
  db.run("UPDATE ai_compare_runs SET status = 'running' WHERE id = ? AND status = 'queued'", runId);
}

export function failRun(db, runId, message) {
  db.run("UPDATE ai_compare_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status IN ('queued', 'running')", String(message ?? '').slice(0, 500), nowIso(), runId);
}

/** The results of a run (one per AI, in label order); the run is then 'ready' for his pick. */
export function saveRunResults(db, runId, entries, { privacyClass = null, skipped = [] } = {}) {
  db.tx(() => {
    for (const e of entries) {
      db.run(`INSERT INTO ai_compare_entries (run_id, label, provider, model, outcome, json_status, ms, findings, fact_problems, checks_json, output_json, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, e.label, e.provider, e.model ?? null, e.outcome, e.jsonStatus ?? null, e.ms ?? null, e.findings ?? null, e.factProblems ?? null,
      JSON.stringify(e.checks ?? []), e.output ? JSON.stringify(e.output) : null, e.error ? String(e.error).slice(0, 300) : null);
    }
    const run = db.get('SELECT context_json, privacy_class FROM ai_compare_runs WHERE id = ?', runId);
    const context = { ...parseJson(run?.context_json, {}), skipped };
    db.run("UPDATE ai_compare_runs SET status = 'ready', finished_at = ?, privacy_class = ?, context_json = ? WHERE id = ?",
      nowIso(), privacyClass ?? run?.privacy_class ?? 'private', JSON.stringify(context), runId);
  });
}

const decodeEntry = (e) => ({
  label: e.label, provider: e.provider, model: e.model, outcome: e.outcome, jsonStatus: e.json_status, ms: e.ms,
  findings: e.findings, factProblems: e.fact_problems, checks: parseJson(e.checks_json, []), output: parseJson(e.output_json, null), error: e.error,
});

/**
 * A queued or running compare whose job has already stopped (the worker was stopped mid-run, or the job was cancelled)
 * will never finish: it reads as failed with the job's reason, so the page does not wait for ever.
 */
function withJobOutcome(db, run) {
  if (!['queued', 'running'].includes(run.status) || !run.job_id) return run;
  const job = db.get('SELECT status, last_error FROM jobs WHERE id = ?', run.job_id);
  if (!job || !['failed', 'cancelled'].includes(job.status)) return run;
  return { ...run, status: 'failed', error: run.error ?? job.last_error ?? `the compare job was ${job.status}` };
}

/** The whole run, results with their AI and full output (server side only). */
export function getRun(db, runId) {
  const row = db.get('SELECT * FROM ai_compare_runs WHERE id = ?', runId);
  if (!row) return null;
  const run = withJobOutcome(db, row);
  const entries = db.all('SELECT * FROM ai_compare_entries WHERE run_id = ? ORDER BY label', runId).map(decodeEntry);
  return { ...run, context: parseJson(run.context_json, {}), entries };
}

/** What the page shows: blind (labels, checks, a preview) until the verdict; then each result's AI and model. */
export function runView(db, runId) {
  const run = getRun(db, runId);
  if (!run) throw notFound('AI muqabla');
  const decided = run.status === 'decided';
  return {
    id: run.id, task: run.task, contentId: run.content_id, status: run.status, privacyClass: run.privacy_class, verdict: run.verdict,
    pickedLabel: run.picked_label, resultRef: run.result_ref, error: run.error, createdAt: run.created_at, decidedAt: run.decided_at,
    skipped: run.context.skipped ?? [], target: run.context.target ?? null, subject: run.context.subject ?? null,
    entries: run.entries.map((e) => ({
      label: e.label, outcome: e.outcome, jsonStatus: e.jsonStatus, ms: e.ms, findings: e.findings, factProblems: e.factProblems,
      checks: e.checks, preview: e.output?.preview ?? null, error: e.error,
      ...(decided ? { provider: e.provider, model: e.model, providerLabel: nameOf(e.provider) } : {}),
    })),
  };
}

/** Throws unless `label` (null = "koi achha nahi") may be his verdict on this run now. */
export function assertPickable(run, label) {
  if (!run) throw notFound('AI muqabla');
  if (run.status === 'decided') throw conflict('Is muqable ka faisla ho chuka hai', 'Naya muqabla chalao.');
  if (run.status !== 'ready') throw conflict(run.status === 'failed' ? `Yeh muqabla fail hua: ${run.error ?? ''}` : 'Muqabla abhi chal raha hai: results aane do');
  if (label === null) return null;
  const entry = run.entries.find((e) => e.label === label);
  if (!entry) throw invalid(`Is muqable mein "${String(label).slice(0, 4)}" naam ka result nahi hai`);
  if (entry.outcome !== 'ok') throw invalid(`${label} mein kuch nahi bana: koi aur chuno, ya "koi achha nahi"`);
  return entry;
}

/** His verdict: a label (his pick) or null ("koi achha nahi"); resultRef = what the pick became (version / draft id). */
export function decideRun(db, runId, { label, resultRef = null }) {
  const run = getRun(db, runId);
  assertPickable(run, label);
  db.run("UPDATE ai_compare_runs SET status = 'decided', verdict = ?, picked_label = ?, result_ref = ?, decided_at = ? WHERE id = ? AND status = 'ready'",
    label === null ? 'none' : 'picked', label, resultRef, nowIso(), runId);
}

/** The latest runs of a task (and video, and scene / comment: target), newest first, for "pichla muqabla dekho". */
export function recentRuns(db, { task, contentId = null, target = null, limit = 5 }) {
  const where = ['task = ?'];
  const args = [task];
  if (contentId) { where.push('content_id = ?'); args.push(contentId); }
  if (target) { where.push("json_extract(CASE WHEN json_valid(context_json) THEN context_json END, '$.target') = ?"); args.push(target); }
  const rows = db.all(`SELECT id, task, status, verdict, job_id, error, created_at FROM ai_compare_runs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ?`, ...args, limit);
  return rows.map((row) => withJobOutcome(db, row)).map((r) => ({ id: r.id, task: r.task, status: r.status, verdict: r.verdict, createdAt: r.created_at }));
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x) => (x === null ? null : Number(x.toFixed(1)));

function providerRow(provider, entries, daily) {
  const ok = entries.filter((e) => e.outcome === 'ok');
  const compares = entries.filter((e) => e.outcome !== 'busy').length;
  const compareFailures = entries.filter((e) => e.outcome === 'failed').length;
  const dailyCalls = daily?.calls ?? 0;
  const dailyFailures = daily?.failures ?? 0;
  const attempts = compares + dailyCalls;
  const failures = compareFailures + dailyFailures;
  const avgMs = mean(ok.map((e) => e.ms).filter(Number.isFinite));
  return {
    provider, label: nameOf(provider), compares,
    wins: ok.filter((e) => e.verdict === 'picked' && e.picked_label === e.label).length,
    losses: ok.filter((e) => e.verdict === 'picked' && e.picked_label !== e.label).length,
    none: ok.filter((e) => e.verdict === 'none').length,
    busy: entries.filter((e) => e.outcome === 'busy').length,
    failures, failRate: attempts ? Number((failures / attempts).toFixed(2)) : null,
    avgMs: avgMs === null ? null : Math.round(avgMs),
    avgFindings: round1(mean(ok.map((e) => e.findings).filter(Number.isFinite))),
    dailyCalls, dailyFailures,
  };
}

function recommendation(task, runs, providers) {
  const name = TASK_NAMES[task] ?? task;
  if (runs < MIN_FOR_ADVICE) return `${name}: abhi data kam hai (${runs}/${MIN_FOR_ADVICE} muqable).`;
  const best = [...providers].sort((a, b) => b.wins - a.wins || (a.failRate ?? 1) - (b.failRate ?? 1) || (a.avgFindings ?? 99) - (b.avgFindings ?? 99))[0];
  if (!best || best.wins === 0) return `${name}: abhi tak koi AI nahi jeeta (har baar "koi achha nahi" ya fail).`;
  return `${name} ke liye abhi ${best.label} ${best.wins}/${best.compares} jeeta.`;
}

/**
 * Per task and AI: wins, losses, "koi achha nahi", busy skips, failures (compares and daily use: a pick that was busy and
 * fell back counts), average time and findings; and a plain Hinglish recommendation after 3 decided compares.
 */
export function scoreboard(db) {
  const rows = db.all(`SELECT r.id AS run_id, r.task, r.verdict, r.picked_label, e.label, e.provider, e.outcome, e.ms, e.findings
    FROM ai_compare_runs r JOIN ai_compare_entries e ON e.run_id = r.id WHERE r.status = 'decided'`);
  const daily = db.all(`SELECT task, picked AS provider, SUM(CASE WHEN outcome != 'skipped' THEN 1 ELSE 0 END) AS calls,
    SUM(CASE WHEN outcome IN ('fell_back', 'failed') THEN 1 ELSE 0 END) AS failures FROM ai_task_calls GROUP BY task, picked`);
  const tasks = [...new Set([...ALWAYS_SHOWN, ...rows.map((r) => r.task), ...daily.map((d) => d.task)])];
  return {
    minForAdvice: MIN_FOR_ADVICE,
    tasks: tasks.map((task) => {
      const mine = rows.filter((r) => r.task === task);
      const runs = new Set(mine.map((r) => r.run_id)).size;
      const ids = [...new Set([...mine.map((r) => r.provider), ...daily.filter((d) => d.task === task).map((d) => d.provider)])];
      const providers = ids.map((id) => providerRow(id, mine.filter((r) => r.provider === id), daily.find((d) => d.task === task && d.provider === id)));
      return { task, label: TASK_NAMES[task] ?? task, compares: runs, providers, recommendation: recommendation(task, runs, providers) };
    }),
  };
}
