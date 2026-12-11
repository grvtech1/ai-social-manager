// Summary and plain-text (markdown) report of a script A/B run. Pure: no file or network access.
import { scriptLines } from './script-ab-detect.mjs';

const STATUSES = ['ok', 'invalid', 'skipped', 'not_run'];
const round1 = (n) => Math.round(n * 10) / 10;
const avg = (list) => (list.length ? round1(list.reduce((a, b) => a + b, 0) / list.length) : 0);
const count = (list, pick) => list.filter(pick).length;

function armSummary(scores, statuses) {
  const bannedSum = (key) => scores.reduce((n, s) => n + s.banned[key].length, 0);
  return {
    qualityPass: count(scores, (s) => s.quality.pass),
    rulesPass: count(scores, (s) => s.rules.pass),
    relate: count(scores, (s) => s.features.relate),
    mistake: count(scores, (s) => s.features.mistake),
    loop: count(scores, (s) => s.features.loop),
    banned: { fear: bannedSum('fear'), hype: bannedSum('hype'), watchEnd: bannedSum('watchEnd'), total: scores.reduce((n, s) => n + s.banned.total, 0), scriptsWithAny: count(scores, (s) => s.banned.total > 0) },
    marks: count(scores, (s) => (s.marks ?? []).length > 0),
    avgWords: avg(scores.map((s) => s.words)),
    avgSeconds: avg(scores.map((s) => s.seconds)),
    status: Object.fromEntries(STATUSES.map((k) => [k, count(statuses, (st) => st === k)])),
  };
}

/** A vs B on the cases where BOTH scripts were scored (so the two sides see the same topics). */
export function summarize(results) {
  const all = results.cases ?? [];
  const pairs = all.filter((c) => c.A.status === 'ok' && c.B.status === 'ok');
  return {
    paired: pairs.length,
    sameModel: count(pairs, (c) => c.A.model === c.B.model),
    A: armSummary(pairs.map((c) => c.A.score), all.map((c) => c.A.status)),
    B: armSummary(pairs.map((c) => c.B.score), all.map((c) => c.B.status)),
  };
}

const cell = (text) => String(text ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

/** Rows [a, b] by line position; a pipe in a line is replaced so it cannot break a table. */
export function sideBySide(linesA, linesB) {
  const rows = Math.max(linesA.length, linesB.length);
  return Array.from({ length: rows }, (_, i) => [cell(linesA[i]), cell(linesB[i])]);
}

const pct = (k, n) => (n ? `${Math.round((100 * k) / n)}% (${k}/${n})` : 'n/a (0/0)');
const yes = (v) => (v ? 'yes' : 'no');

function summaryTable(s) {
  const n = s.paired;
  const row = (label, a, b) => `| ${label} | ${a} | ${b} |`;
  return [
    '| Measure | A | B |',
    '| --- | --- | --- |',
    row('Quality pass rate (no AI-sounding / flat-rhythm warnings)', pct(s.A.qualityPass, n), pct(s.B.qualityPass, n)),
    row('Script-rules pass rate (his Hinglish rules)', pct(s.A.rulesPass, n), pct(s.B.rulesPass, n)),
    row('Relate line in line 1-2', pct(s.A.relate, n), pct(s.B.relate, n)),
    row('Mistake line', pct(s.A.mistake, n), pct(s.B.mistake, n)),
    row('Loop line after the CTA', pct(s.A.loop, n), pct(s.B.loop, n)),
    row('Banned hits: fear/shock words', s.A.banned.fear, s.B.banned.fear),
    row('Banned hits: hype words', s.A.banned.hype, s.B.banned.hype),
    row('Banned hits: "watch till the end" / "end tak"', s.A.banned.watchEnd, s.B.banned.watchEnd),
    row('Scripts with any banned hit', `${s.A.banned.scriptsWithAny}/${n}`, `${s.B.banned.scriptsWithAny}/${n}`),
    row('Scripts with marks read out (// notes, *word*, [brackets])', `${s.A.marks}/${n}`, `${s.B.marks}/${n}`),
    row('Same model for A and B', `${s.sameModel}/${n}`, ''),
    row('Average words', s.A.avgWords, s.B.avgWords),
    row('Average seconds', s.A.avgSeconds, s.B.avgSeconds),
    row('Scripts scored / invalid / skipped / not run (all cases)', ...['A', 'B'].map((k) => `${s[k].status.ok} / ${s[k].status.invalid} / ${s[k].status.skipped} / ${s[k].status.not_run}`)),
  ].join('\n');
}

function armLine(name, arm) {
  if (arm.status !== 'ok') return `- ${name}: ${arm.status}${arm.error ? ` (${cell(arm.error)})` : ''}`;
  const { score: s } = arm;
  return `- ${name}: quality ${s.quality.pass ? 'pass' : `${s.quality.warnings.length} warning(s)`}, rules ${s.rules.pass ? 'pass' : `${s.rules.findings.length} finding(s)`}, relate ${yes(s.features.relate)}, mistake ${yes(s.features.mistake)}, loop ${yes(s.features.loop)}, banned ${s.banned.total}, marks ${(s.marks ?? []).length}, ${s.words} words / ${s.seconds} s (${arm.model ?? 'model unknown'})`;
}

function caseSection(c) {
  const head = [`## ${c.id} — ${cell(c.title)}`, '', armLine('A', c.A), armLine('B', c.B), ''];
  if (c.A.status !== 'ok' && c.B.status !== 'ok') return head.join('\n');
  const rows = sideBySide(c.A.script ? scriptLines(c.A.script) : [], c.B.script ? scriptLines(c.B.script) : []);
  return [...head, '| # | A | B |', '| --- | --- | --- |', ...rows.map(([a, b], i) => `| ${i + 1} | ${a} | ${b} |`), ''].join('\n');
}

/** The whole report as plain markdown text. */
export function renderReport(results, { models = [], generatedAt = null } = {}) {
  const s = summarize(results);
  const meta = results.meta ?? {};
  return [
    '# Script A/B report',
    '',
    `Generated: ${generatedAt ?? 'n/a'}. Models used: ${models.length ? models.join(', ') : 'none listed'}. Calls made: ${meta.calls ?? 0}.`,
    `A = the script prompt as it is today. B = the same prompt plus round-2 rules: mistake to avoid, relate line in line 1-2, one call to action, spoken words only (no notes or marks), and a ban on fear/shock hooks, hype tone and "watch till the end". The loop row still measures both sides; B no longer asks for a loop line.`,
    `The feature and banned-word numbers come from word-list heuristics (scripts/eval/script-ab-detect.mjs): they can miss unusual phrasings or fire by chance. Read the side-by-side lines below before trusting a number. Rates use the ${s.paired} case(s) where both A and B were scored.`,
    ...(meta.stoppedEarly ? ['', `WARNING: the run ${meta.stoppedEarly}.`] : []),
    '',
    '## Summary',
    '',
    summaryTable(s),
    '',
    ...(results.cases ?? []).map(caseSection),
  ].join('\n');
}
