// Step 0 of the v3 plan: the 9.8 scorecard. Pure functions over DB rows (scripts/scorecard.mjs reads the rows, read-only).
// Targets are the 9.8 table of AI-PopUp-review/APP-V3-PLAN-dec09.md with the fairer measures of APP-REVIEW-v2-dec09.md section 5:
// unrecovered failures (not every failure), publish "within 1 h untouched" and "first try".

export const LOW_SAMPLE_N = 10;
/** Job types left out of the failure rate: keyword DM is 63-77% of all rows and leaves the job table in step 2; noop is a marker. */
export const NOISE_JOB_TYPES = Object.freeze(['community.keyword_dm', 'noop']);
export const STALL_STATES = Object.freeze(['scripted', 'review_required', 'researched']);
export const STALL_DAYS = 14;
export const DISK_ERROR = /disk is nearly full|ENOSPC|no space left/i;
const TARGET_KEYS = Object.freeze(['contentId', 'postId', 'renderId', 'runId', 'batchId', 'stepId', 'label']);
const FINISHED = new Set(['succeeded', 'failed']);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const ms = (iso) => Date.parse(iso ?? '');
const finite = (x) => Number.isFinite(x);
const pct = (part, whole) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : '-');
const secs = (s) => (s == null ? '-' : s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
const countBy = (list, key) => list.reduce((acc, x) => ({ ...acc, [key(x)]: (acc[key(x)] ?? 0) + 1 }), {});

/** Nearest-rank percentile of numbers, or null for none. */
export function percentile(values, p) {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** The job type keys registered in createHandlers (src/jobs/handlers.js), read from its source text: quoted or bare keys of the returned object. */
export function handlerKeys(source) {
  const body = String(source).split('export function createHandlers')[1] ?? '';
  const returned = body.split(/^ {2}return \{$/m)[1]?.split(/^ {2}\};$/m)[0] ?? '';
  return [...returned.matchAll(/^ {4}(?:'([a-z0-9_.-]+)'|([A-Za-z_$][\w$]*))\s*:/gm)].map((m) => m[1] ?? m[2]);
}

function jobTarget(job) {
  let p = {};
  try { p = JSON.parse(job.payload_json || '{}') ?? {}; } catch { p = {}; }
  return TARGET_KEYS.map((k) => (p[k] == null ? '' : String(p[k]))).join('|');
}

const isFinished = (j) => FINISHED.has(j.status) && !NOISE_JOB_TYPES.includes(j.type);

/** A failed job is recovered when a later job of the same type and target succeeded (a periodic job: its next good run). */
export function unrecoveredFailures(jobs) {
  const done = jobs.filter(isFinished);
  // The latest success per type + target (targets parsed once per job); an unreadable created_at counts for nothing.
  const lastWin = done.filter((j) => j.status === 'succeeded')
    .reduce((acc, w) => { const k = `${w.type}#${jobTarget(w)}`; return acc.set(k, Math.max(acc.get(k) ?? -Infinity, ...[ms(w.created_at)].filter(finite))); }, new Map());
  const recovered = (f) => (lastWin.get(`${f.type}#${jobTarget(f)}`) ?? -Infinity) > ms(f.created_at);
  const rows = done.map((j) => ({ type: j.type, failed: j.status === 'failed', lost: j.status === 'failed' && !recovered(j) }));
  const types = [...new Set(rows.map((r) => r.type))];
  const byType = types.map((type) => {
    const of = rows.filter((r) => r.type === type);
    return { type, total: of.length, failed: of.filter((r) => r.failed).length, unrecovered: of.filter((r) => r.lost).length };
  }).sort((a, b) => b.unrecovered - a.unrecovered || b.failed - a.failed);
  return { total: rows.length, failed: rows.filter((r) => r.failed).length, unrecovered: rows.filter((r) => r.lost).length, byType };
}

/** Posts due at least 1 h ago (not cancelled): published within 1 h with no retry by him, and published on the first attempt. */
export function publishOutcomes(posts, retriedPostIds, now) {
  const due = posts.filter((p) => p.mode !== 'manual' && p.state !== 'cancelled' && ms(p.scheduled_at ?? p.created_at) <= now - HOUR_MS);
  const ok = (p) => p.state === 'published' && !retriedPostIds.has(p.id);
  const onTime = (p) => ms(p.published_at) - Math.max(ms(p.scheduled_at ?? p.created_at), ms(p.created_at)) <= HOUR_MS;
  return { n: due.length, untouchedWithin1h: due.filter((p) => ok(p) && onTime(p)).length, firstTry: due.filter((p) => ok(p) && Number(p.attempts) <= 1).length };
}

/** Queue wait (start minus the later of created and run_after) p95 and median per job type in seconds, slowest first (a sleeping laptop inflates p95). */
export function waitP95ByType(jobs) {
  const waits = jobs.filter((j) => j.started_at && !NOISE_JOB_TYPES.includes(j.type))
    .map((j) => ({ type: j.type, s: (ms(j.started_at) - Math.max(ms(j.created_at), ms(j.run_after))) / 1000 }))
    .filter((w) => finite(w.s));
  const types = [...new Set(waits.map((w) => w.type))];
  return types.map((type) => {
    const of = waits.filter((w) => w.type === type).map((w) => Math.max(0, w.s));
    return { type, n: of.length, p95S: Math.round(percentile(of, 95)), p50S: Math.round(percentile(of, 50)) };
  }).sort((a, b) => b.p95S - a.p95S);
}

const ofType = (jobs, type) => jobs.filter((j) => j.type === type && FINISHED.has(j.status));

/** content.script: finished jobs, failures, p95 run time of the good ones in seconds. */
export function scriptStats(jobs) {
  const done = ofType(jobs, 'content.script');
  const runs = done.filter((j) => j.status === 'succeeded').map((j) => (ms(j.finished_at) - ms(j.started_at)) / 1000);
  const p95 = percentile(runs, 95);
  return { n: done.length, failed: done.filter((j) => j.status === 'failed').length, p95S: p95 == null ? null : Math.round(p95) };
}

/** content.render: finished jobs and failures split into disk-full and other. */
export function renderFailures(jobs) {
  const done = ofType(jobs, 'content.render');
  const failed = done.filter((j) => j.status === 'failed');
  const disk = failed.filter((j) => DISK_ERROR.test(j.last_error ?? '')).length;
  return { n: done.length, failed: failed.length, disk, other: failed.length - disk };
}

export function importShare(versions) {
  const imports = versions.filter((v) => v.created_by === 'import').length;
  return { n: versions.length, imports, inApp: versions.length - imports };
}

export function jobTypeCounts(registered, everRun) {
  const ran = new Set(everRun);
  const used = registered.filter((t) => ran.has(t)).length;
  return { registered: registered.length, everRun: used, neverRun: registered.length - used };
}

export function revokedApprovals(approvals) {
  const revoked = approvals.filter((a) => a.revoked_at);
  return { n: approvals.length, revoked: revoked.length, reasons: countBy(revoked, (a) => a.revoked_reason ?? 'no reason') };
}

/** Items left in a waiting state for more than STALL_DAYS (nothing nudges them yet), by state with the median age in days. */
export function stalledItems(items, now) {
  const stale = items.filter((i) => STALL_STATES.includes(i.state) && now - ms(i.updated_at) > STALL_DAYS * DAY_MS);
  const byState = STALL_STATES.map((state) => {
    const ages = stale.filter((i) => i.state === state).map((i) => (now - ms(i.updated_at)) / DAY_MS);
    return { state, n: ages.length, medianDays: ages.length ? Math.round(percentile(ages, 50)) : 0 };
  }).filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  return { stalled: stale.length, byState };
}

/** QC reports that ran a check, and how many passed it. */
export function qcPass(reports, checkId) {
  const results = reports.flatMap((r) => {
    try { return (JSON.parse(r.checks_json) ?? []).filter((c) => c?.id === checkId); } catch { return []; }
  });
  return { n: results.length, pass: results.filter((c) => c.status === 'pass').length };
}

/** Provider calls (cache hits apart): how many, failed, p95 time. */
export function toolCallStats(calls) {
  const real = calls.filter((c) => !c.cache_hit);
  return { n: real.length, failed: real.filter((c) => !c.ok).length, p95Ms: percentile(real.map((c) => Number(c.duration_ms)), 95), cacheHits: calls.length - real.length };
}

export function runFailures(runs) {
  const done = runs.filter((r) => r.status === 'done' || r.status === 'failed');
  return { n: done.length, failed: done.filter((r) => r.status === 'failed').length };
}

// ---------- the card ----------

/** pass: true / false, null = no data, undefined = shown for information. n: sample size (null = a count, not a sample). */
function metric(label, { value, target, pass, n = null }) {
  const status = pass === undefined ? 'INFO' : pass === null ? 'NO DATA' : pass ? 'PASS' : 'FAIL';
  return Object.freeze({ label, value, target, status, n, lowSample: n != null && n < LOW_SAMPLE_N });
}
const rate = (label, part, whole, target, max) => metric(label, { value: `${pct(part, whole)} (${part} of ${whole})`, target, pass: whole ? part / whole < max : null, n: whole });
const share = (label, part, whole, target, min) => metric(label, { value: `${pct(part, whole)} (${part} of ${whole})`, target, pass: whole ? part / whole >= min : null, n: whole });
const todo = (what, how) => Object.freeze({ what, how });

function architecture(d) {
  const imp = importShare(d.versions);
  const types = jobTypeCounts(d.registeredTypes, d.everRunTypes);
  return {
    metrics: [
      metric('Videos imported from outside (versions)', { value: `${imp.imports} imports, ${imp.inApp} in-app`, target: '0 imports', pass: imp.n ? imp.imports === 0 : null, n: imp.n }),
      metric('Registered job types', { value: `${types.registered} (${types.everRun} ever run, ${types.neverRun} never)`, target: '<= 35', pass: types.registered <= 35 }),
      metric('Source files over 800 lines', { value: String(d.bigFiles.over), target: '0', pass: d.bigFiles.over === 0 }),
    ],
    notMeasured: [
      todo('Functions over 80 lines', 'a max-lines-per-function check in the suite (step 6)'),
      todo('Each of the 3 jobs is one pipeline', 'stage list per job from the pipeline runner (step 2)'),
    ],
  };
}

function reliability(d, now) {
  const jobs = unrecoveredFailures(d.jobs);
  const pub = publishOutcomes(d.posts, d.retriedPostIds, now);
  const render = renderFailures(d.jobs);
  const disk = d.jobs.filter((j) => j.status === 'failed' && DISK_ERROR.test(j.last_error ?? '')).length;
  const appr = revokedApprovals(d.approvals);
  const worst = jobs.byType.filter((t) => t.unrecovered > 0).slice(0, 4).map((t) => `${t.type} ${t.unrecovered}/${t.total}`).join(', ');
  return {
    metrics: [
      rate('Unrecovered job failures', jobs.unrecovered, jobs.total, '< 1%', 0.01),
      metric('  worst job types (unrecovered/total)', { value: worst || 'none', target: '-' }),
      metric('Disk-full failures (all jobs)', { value: String(disk), target: '0', pass: disk === 0 }),
      rate('Render failures', render.failed, render.n, '< 1%', 0.01),
      metric('  render failures split', { value: `disk ${render.disk}, other ${render.other}`, target: '-' }),
      share('Publish OK within 1 h, untouched', pub.untouchedWithin1h, pub.n, '>= 99%', 0.99),
      share('Publish first try', pub.firstTry, pub.n, '>= 95%', 0.95),
      metric('Approvals revoked', { value: `${appr.revoked} of ${appr.n}${appr.revoked ? ` (${Object.entries(appr.reasons).map(([k, v]) => `${k}: ${v}`).join('; ')})` : ''}`, target: '0', pass: appr.n ? appr.revoked === 0 : null, n: appr.n }),
    ],
    notMeasured: [todo('Nightly 10 s smoke render + publish dry-run 7/7', 'a nightly smoke job records its result (step 8)')],
  };
}

function speed(d) {
  const s = scriptStats(d.jobs);
  const waits = waitP95ByType(d.jobs);
  const pub = waits.find((w) => w.type === 'publish.post');
  return {
    metrics: [
      metric('Script time p95', { value: secs(s.p95S), target: '< 45 s', pass: s.p95S == null ? null : s.p95S < 45, n: s.n - s.failed }),
      rate('Script failures', s.failed, s.n, '< 1%', 0.01),
      metric('Publish start delay p95 (queue wait)', { value: pub ? `${secs(pub.p95S)} (median ${secs(pub.p50S)})` : '-', target: '< 60 s', pass: pub ? pub.p95S < 60 : null, n: pub?.n ?? 0 }),
      metric('  slowest queue waits p95', { value: waits.slice(0, 4).map((w) => `${w.type} ${secs(w.p95S)}`).join(', ') || 'none', target: '-' }),
    ],
    notMeasured: [
      todo('60 s recording -> ready < 8 min', 'stage timings of the recording pipeline (step 5)'),
      todo('Any screen opens < 1 s', 'v2 page-load time sent to the server'),
      todo('Full AI video < 35 min (active and wall time apart)', 'pipeline stage history (step 7)'),
    ],
  };
}

function usability(d, now) {
  const st = stalledItems(d.items, now);
  return {
    metrics: [metric(`Items stalled > ${STALL_DAYS} days`, { value: `${st.stalled}${st.byState.length ? ` (${st.byState.map((s) => `${s.state} ${s.n}, median ${s.medianDays} d`).join('; ')})` : ''}`, target: '0 (nudged)', pass: st.stalled === 0 })],
    notMeasured: [
      todo('Recording -> posted in <= 5 clicks', 'click count logged by the v2 recording flow (step 5)'),
      todo('Every error has a fix button', 'error codes mapped to a fix, checked by a test over all codes (step 8)'),
      todo('Basic settings <= 10', 'count of Basic fields in the v2 settings schema'),
      todo('He finishes A-reels alone', 'his own yes/no per reel'),
    ],
  };
}

function videoQuality(d) {
  const check = (label, id) => { const q = qcPass(d.qcReports, id); return share(label, q.pass, q.n, '100%', 1); };
  return {
    metrics: [check('Frame-0 hook gate (QC hook.first_frame)', 'hook.first_frame'), check('Loudness check (QC audio.loudness)', 'audio.loudness'), check('Captions fit (QC captions.fit)', 'captions.fit')],
    notMeasured: [
      todo('Jury >= 9 and his OK on 3 videos in a row', 'jury score and his verdict stored per render'),
      todo('IG skip-rate median < 50% (tracked, not scored)', 'Instagram insights per post'),
    ],
  };
}

function aiTools(d) {
  const calls = d.toolCalls ? toolCallStats(d.toolCalls) : null;
  const voice = runFailures(d.voiceRuns);
  const p95S = calls?.p95Ms == null ? null : calls.p95Ms / 1000;
  return {
    metrics: [
      metric('AI call time p95 (tool_calls)', { value: calls ? secs(p95S) : 'no tool_calls table yet', target: '< 45 s', pass: p95S == null ? null : p95S < 45, n: calls?.n ?? 0 }),
      metric('  AI calls failed (tool_calls)', { value: calls ? `${calls.failed} of ${calls.n} (${calls.cacheHits} cache hits)` : '-', target: '-' }),
      rate('Voice runs failed (full AI path)', voice.failed, voice.n, '< 1%', 0.01),
    ],
    notMeasured: [
      todo('Parallel providers with a 45 s cap', 'tool_calls rows per task with hedged legs (step 3)'),
      todo('Hooks eval vs his best/worst posts >= 80%', 'eval set run by a script (step 3)'),
      todo('Kaggle-out fallback works', 'fault test with Kaggle quota out (step 8)'),
    ],
  };
}

function tests() {
  return {
    metrics: [],
    notMeasured: [
      todo('e2e smoke for all 3 flows', 'a smoke job with a 10 s fixture writes its result to the DB'),
      todo('Fault tests (disk full, provider down, token expired, Kaggle out)', 'named fault tests counted from the suite report'),
      todo('Critical-path coverage >= 80%', 'node --experimental-test-coverage on the critical modules'),
      todo('Suite time cut by half', 'suite run time saved by tools/suite-rest.ps1'),
    ],
  };
}

/** The card: 7 rows of metrics and the rows' not-measured-yet items. `data` = rows read by scripts/scorecard.mjs. */
export function buildScorecard(data, { now = Date.now(), days = 30 } = {}) {
  const parts = [
    ['Architecture', architecture(data)], ['Reliability', reliability(data, now)], ['Speed', speed(data)], ['Usability', usability(data, now)],
    ['Video quality', videoQuality(data)], ['AI/tools', aiTools(data)], ['Tests', tests()],
  ];
  return Object.freeze({ days, at: new Date(now).toISOString(), rows: parts.map(([name, p]) => Object.freeze({ name, ...p })) });
}

const pad = (s, w) => (String(s).length >= w ? String(s) : String(s) + ' '.repeat(w - String(s).length));

/** Plain text table. */
export function formatScorecard(card) {
  const lines = [`Scorecard: last ${card.days} days (to ${card.at})`, ''];
  for (const row of card.rows) {
    lines.push(`== ${row.name}`);
    for (const m of row.metrics) {
      const n = m.n == null ? '' : `n=${m.n}${m.lowSample ? ' LOW SAMPLE' : ''}`;
      lines.push(`  ${pad(m.label, 44)} ${pad(m.value, 46)} target ${pad(m.target, 10)} ${pad(m.status, 8)} ${n}`.trimEnd());
    }
    for (const t of row.notMeasured) lines.push(`  not measured yet: ${t.what} (how: ${t.how})`);
  }
  lines.push('', 'His own rating is the last row (not measured by the app).');
  return lines.join('\n');
}
