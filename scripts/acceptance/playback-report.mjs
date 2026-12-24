// v2.2 P05 Performance rule: puts the statistics of scripts/acceptance/playback-stats.mjs into the ONE JSON result and the ONE
// short summary of scripts/acceptance/playback-measure.mjs. Pure: no input is changed, and the result is plain JSON
// (a seek that never landed is null with a reason, never 0, Infinity or NaN).
import { LIMITS, summarizeDrops, summarizeSeeks, overallVerdict } from './playback-stats.mjs';

export const RULE_TEXT = Object.freeze({
  where: 'AI-PopUp Claude Master Prompt v2.2, Performance (the v2 plan, section 1 of the playback checks, says the same with "Aim for")',
  quote: 'Where the plan calls for playback measurement, record exact fixture, versions and hardware. Separate cold and warm runs. '
    + 'Measure 50 warm seeks and three 10-second section runs. Report p95 seek, dropped frames, median preview and peak disk. '
    + 'Targets are <=250 ms, under 2% and <=20 s respectively. Use a long enough separate fixture for these checks. '
    + 'Do not infer them from the two-second C0 shot.',
  notMeasured: 'The median preview time (how long "Preview this section" takes to make a 10 s section, target <= 20 s) is not measured here; '
    + 'peak disk is only the size of this run\'s scratch folder at the end.',
});

/** Everything the run found -> the result object (plain JSON). `error`: why the run ended early, if it did. */
export function buildResult({ now, environment, fixture, source, seed, cold, warmup, seeks, seekPositions, seekSamples, seekedOnly, sections, sectionRuns, scratchBytes, error = null }) {
  const seekSummary = seeks ?? summarizeSeeks(undefined);
  const sectionSummary = sections ?? summarizeDrops(undefined);
  const notes = [];
  if (source?.kind === 'original') notes.push('The Edit player was still on the original take (no light copy yet): these are the original file\'s numbers.');
  const verdicts = overallVerdict([seekSummary.verdict, sectionSummary.verdict]);
  const verdict = error && verdicts === 'PASS' ? 'INCOMPLETE' : verdicts;
  return JSON.parse(JSON.stringify({
    schema: 1,
    when: now,
    verdict,
    rule: { where: RULE_TEXT.where, quote: RULE_TEXT.quote, notMeasured: RULE_TEXT.notMeasured },
    limits: LIMITS,
    environment,
    fixture,
    source,
    seed,
    seeks: seekSummary,
    cold: cold ?? null,
    warmup: warmup ?? null,
    seekedEventOnly: seekedOnly ?? null,
    seekPositions: seekPositions ?? [],
    seekSamples: seekSamples ?? [],
    sections: sectionSummary,
    sectionRuns: sectionRuns ?? [],
    scratchBytes: scratchBytes ?? null,
    notes,
    error,
  }));
}

const ms = (v) => (v === null || v === undefined ? 'never landed' : `${Math.round(v)} ms`);
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

function seekLine(label, s, limit = true) {
  const failed = s.failed > 0 ? `${s.failed} never landed` : 'all landed';
  const tail = limit ? `  [limit p95 <= ${s.limitMs} ms] ${s.verdict}` : '  (no limit)';
  return `${label}: ${s.count} (${failed}): p50 ${ms(s.p50Ms)}, p95 ${ms(s.p95Ms)}, max ${ms(s.maxMs)}${tail}`;
}

function sectionLine(d) {
  const lead = `sections: ${d.runs} run${d.runs === 1 ? '' : 's'}${d.failed ? `, ${d.failed} never finished` : ''}`;
  if (d.measured === 0) return `${lead}. dropped frames: not available (no counters from this browser) ${d.verdict}`;
  return `${lead}. dropped ${d.dropped} of ${d.total} frames (${(d.share * 100).toFixed(2)}%)  [limit under ${d.limit * 100}%] ${d.verdict}`;
}

/** The short summary: at most 9 lines. `file`: where the JSON result was written. */
export function formatSummary(result, { file }) {
  const r = result;
  const head = `Playback measurement (v2.2 P05): ${r.verdict}${r.error ? `: ${r.error}` : ''}`;
  const lines = [head, seekLine('warm seeks', r.seeks)];
  if (r.cold) lines.push(seekLine('cold seeks (first after load)', r.cold, false));
  lines.push(sectionLine(r.sections));
  const f = r.fixture ?? {};
  const src = r.source ? `${r.source.kind}${r.source.width ? ` ${r.source.width}x${r.source.height}` : ''}` : 'unknown';
  lines.push(`source: ${src} | fixture ${f.width ?? '?'}x${f.height ?? '?'}@${f.fps ?? '?'} ${f.seconds ?? '?'} s | ${r.environment?.browser ?? 'browser unknown'}`);
  if (r.scratchBytes !== null) lines.push(`scratch folder at the end: ${mb(r.scratchBytes)} (removed after the run)`);
  for (const n of r.notes ?? []) lines.push(`note: ${n}`);
  lines.push(`result file: ${file}`);
  return lines.join('\n');
}
