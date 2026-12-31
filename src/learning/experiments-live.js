// Experiments that run themselves (20 Oct, his ask: "Learn: experiments 0 run, rules 0 — isse kya hoga? karo
// upgrade"). The planned experiments could start only through calendar slots, and his videos never come from the
// calendar (Research "Produce", ideas, his recordings, the reels engine): none ever ran. Now three run on their own:
//   - 'detected': the variant is read from each published video itself — who spoke (his face or an AI voice), and
//     whether it is a "problem → fix" video or news — so every video he makes counts, with no extra work. This is a
//     natural comparison, not a randomised one: the analysis names the other differences next to its result;
//   - 'assigned': each new AI-drafted script joins with the variant that has fewer videos so far, and the script
//     writer is told it (src/scripting/generate.js): the first line — what the viewer gains, or the most surprising
//     true fact.
// learning.js analyzeExperiment reads both. A variant that did clearly better (core/claim.js) suggests its rule, which
// does nothing until he confirms it (src/learning/rules.js); once one of an experiment's rules is confirmed, it stops
// handing out variants.
import { excludedLines } from '../analytics/evidence.js';
import { CLAIM_METHOD, CLAIM_PER_SIDE } from '../../public/v5/core/claim.js';
import { speakerOf } from '../analytics/why-views.js';
import { newId, nowIso } from '../core/util.js';
import { anyConfirmed, ruleRow, suggestFromExperiment, withdrawSuggestions } from './rules.js';
import { topicTypeOf } from './topic-type.js';

export const LIVE = Object.freeze({
  presenter: {
    name: 'Chehra vs AI awaaz', source: 'detected', variants: ['chehra', 'ai_awaaz'], metric: 'skip_rate', atHours: 24, minPerArm: CLAIM_PER_SIDE, // hinglish-ok: DB identifier key — changing orphans existing experiment rows
    hypothesis: 'Your face holds more people in the first 3 s than AI voice alone (lower swipe rate).',
    detect: (p) => ({ face: 'chehra', ai: 'ai_awaaz' })[speakerOf({ presenter: { mode: p.presenterMode } }, { tts_provider: p.ttsProvider })] ?? null,
    rules: { chehra: 'presenter.face_more', ai_awaaz: 'presenter.ai_more' },
  },
  topic_type: {
    name: 'Problem → fix vs news', source: 'detected', variants: ['problem_fix', 'news'], metric: 'views', atHours: 72, minPerArm: CLAIM_PER_SIDE,
    hypothesis: '"Problem → fix" videos (what people search for) outperform news on views.',
    detect: (p) => { const type = topicTypeOf(p); return type === 'concept' ? null : type; }, // a concept episode is on neither side
    rules: { problem_fix: 'topic.problem_fix', news: 'topic.news' },
  },
  hook_style: {
    name: 'Hook: aapka fayda vs hairani', source: 'assigned', variants: ['fayda', 'hairani'], metric: 'skip_rate', atHours: 24, minPerArm: CLAIM_PER_SIDE, // hinglish-ok: DB identifier key — changing orphans existing experiment rows
    hypothesis: 'Opening with what the viewer gains keeps more people than opening with a surprising fact.',
    instruction: {
      fayda: 'The first line says what the viewer gains or saves, in 8 words or fewer; names of companies or models come only after it.',
      hairani: 'The first line is the most surprising true fact of the story, in 8 words or fewer; names of companies or models come only after it.',
    },
    rules: { fayda: 'hook.benefit_first', hairani: 'hook.surprise_first' },
  },
});

export const VARIANT_LABELS = Object.freeze({ chehra: 'Your face', ai_awaaz: 'AI voice', problem_fix: 'Problem → fix', news: 'News', fayda: 'Hook: your gain', hairani: 'Hook: surprise' });
const METRIC_LABELS = { skip_rate: 'swipe in the first 3 s', views: 'views' };

/** The live spec an experiment row runs on, or null (a calendar or hand-made experiment). */
export const liveSpec = (exp) => (LIVE[exp?.variable]?.name === exp?.name ? LIVE[exp.variable] : null);

/** Videos each side needs before a verdict: a live experiment saved with an older, lower limit follows the spec of today. */
export const minPerArm = (exp) => Math.max(exp.min_posts_per_arm, liveSpec(exp)?.minPerArm ?? 0, CLAIM_PER_SIDE);

/** The live experiments, made once each (found again by variable and name; one he stopped stays stopped): rows. */
export function ensureLiveExperiments(db) {
  return Object.entries(LIVE).map(([variable, spec]) => {
    const found = db.get('SELECT * FROM experiments WHERE variable = ? AND name = ?', variable, spec.name);
    if (found) return found;
    const id = newId('exp');
    db.run(`INSERT INTO experiments (id, name, hypothesis, variable, variants_json, primary_metric, compare_at_hours, min_posts_per_arm, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`, id, spec.name, spec.hypothesis, variable, JSON.stringify(spec.variants), spec.metric, spec.atHours, spec.minPerArm, nowIso(), nowIso());
    return db.get('SELECT * FROM experiments WHERE id = ?', id);
  });
}

/** The videos an assigned experiment gave a variant to and still going: [{ content_id, variant }], oldest version first. */
const assignedRows = (db, expId) => db.all(`SELECT v.content_id, json_extract(v.package_json, '$.experiment.variant') AS variant FROM content_versions v
  JOIN content_items c ON c.id = v.content_id WHERE json_extract(v.package_json, '$.experiment.id') = ?
  AND c.state NOT IN ('cancelled', 'rejected', 'expired') ORDER BY v.created_at`, expId);

/** The variant with the fewest videos so far (the first on a tie), each video counted by its latest version. */
function fewest(variants, rows) {
  const byVideo = new Map(rows.map((r) => [r.content_id, r.variant]));
  const counts = variants.map((v) => [...byVideo.values()].filter((x) => x === v).length);
  return variants[counts.indexOf(Math.min(...counts))];
}

/**
 * The running 'assigned' experiment a new AI-drafted script of `contentId` joins: { id, variable, variant,
 * instruction }, or null. A video keeps the variant it was given (a regenerated script stays on its side).
 */
export function assignExperiment(db, contentId) {
  ensureLiveExperiments(db); // the first script after a deploy joins too, before the daily job has made them
  for (const [variable, spec] of Object.entries(LIVE).filter(([, s]) => s.source === 'assigned')) {
    const exp = db.get("SELECT id FROM experiments WHERE variable = ? AND name = ? AND status IN ('planned', 'running')", variable, spec.name);
    if (!exp || anyConfirmed(db, Object.values(spec.rules))) continue;
    const rows = assignedRows(db, exp.id);
    const kept = rows.filter((r) => r.content_id === contentId).at(-1)?.variant;
    const variant = spec.variants.includes(kept) ? kept : fewest(spec.variants, rows);
    return { id: exp.id, variable, variant, instruction: spec.instruction[variant] };
  }
  return null;
}

/** The side the next new AI script gets in a running assigned experiment: { name, variant, label, instruction } or null. */
export function nextAssignedSide(db) {
  // Only reads: the experiments are made by the scheduler on start (and by a script that joins one).
  for (const [variable, spec] of Object.entries(LIVE).filter(([, s]) => s.source === 'assigned')) {
    const exp = db.get("SELECT id FROM experiments WHERE variable = ? AND name = ? AND status IN ('planned', 'running')", variable, spec.name);
    if (!exp || anyConfirmed(db, Object.values(spec.rules))) continue;
    const variant = fewest(spec.variants, assignedRows(db, exp.id));
    return { name: spec.name, variant, label: VARIANT_LABELS[variant] ?? variant, instruction: spec.instruction[variant] };
  }
  return null;
}

/** The variant a platform's result leads with, or null (learning.js: pBetter is for the second variant, by metric). */
const leaderOf = (platform) => (platform.verdict?.label === 'directional' && platform.arms.length >= 2 && Number.isFinite(platform.pBetter)
  ? (platform.pBetter >= 0.5 ? platform.arms[1].variant : platform.arms[0].variant)
  : null);

/** The rule a result suggests now, { key, evidence, why }, or null: one variant ahead, and none the other way. */
export function suggestionOf(exp, result) {
  const spec = liveSpec(exp);
  if (!spec) return null;
  const leaders = [...new Set(Object.values(result.platforms ?? {}).map(leaderOf).filter(Boolean))];
  const winner = leaders.length === 1 ? leaders[0] : null;
  const key = spec.rules[winner] ?? null;
  if (!key) return null;
  const evidence = Object.entries(result.platforms).filter(([, p]) => leaderOf(p) === winner).map(([platform, p]) => ({ experiment: exp.id, platform, pBetter: p.pBetter, arms: p.arms, method: CLAIM_METHOD }));
  return { key, evidence, why: `experiment "${exp.name}": ${VARIANT_LABELS[winner] ?? winner} did better on ${METRIC_LABELS[spec.metric] ?? spec.metric}` };
}

/**
 * After an analysis: the rule it suggests (once; nothing changes until he confirms it), and a suggestion this experiment
 * made and no longer supports is withdrawn. Returns the rule key suggested now, or null.
 */
export function suggestFromResult(db, exp, result) {
  const spec = liveSpec(exp);
  if (!spec) return null;
  const found = suggestionOf(exp, result);
  withdrawSuggestions(db, Object.values(spec.rules).filter((k) => k !== found?.key), exp.id);
  return found && suggestFromExperiment(db, found.key, found) ? found.key : null;
}

/** One live experiment in his words for Results → Experiments: { lines, verdict, next } (next = the next script's side). */
export function liveSummary(db, exp, result) {
  const spec = liveSpec(exp);
  const metric = METRIC_LABELS[exp.primary_metric] ?? exp.primary_metric;
  const fmt = (x) => (Number.isFinite(x) ? (exp.primary_metric === 'skip_rate' ? `${Math.round(x)}%` : String(Math.round(x))) : '—');
  const name = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
  const lines = Object.entries(result?.platforms ?? {}).map(([platform, p]) => `${name[platform] ?? platform}: ${p.arms.map((a) => `${VARIANT_LABELS[a.variant] ?? a.variant} ${a.n} video${a.n === 1 ? '' : 's'} (${metric} ${fmt(a.median)})`).join(' · ')}${p.leftOut ? ` · ${p.leftOut} not counted: no number from about ${exp.compare_at_hours} hours after posting` : ''}${excludedLines(p.excluded).map((line) => ` · ${line}`).join('')}`);
  const read = Object.entries(result?.platforms ?? {});
  const ahead = read.filter(([, p]) => leaderOf(p));
  const sides = new Set(ahead.map(([, p]) => leaderOf(p))).size;
  const verdict = sides === 1
    ? ahead.map(([platform, p]) => `${name[platform] ?? platform}: ${p.verdict.text}`).join(' ')
    : sides > 1 ? 'Too early to tell: the platforms disagree, so neither side is named.'
      : `Too early to tell: it takes ${minPerArm(exp)} different videos on each side of one platform, with numbers from about ${exp.compare_at_hours} hours after posting, and a clear difference.`;
  const next = spec?.source === 'assigned' && ['planned', 'running'].includes(exp.status) && !anyConfirmed(db, Object.values(spec.rules))
    ? VARIANT_LABELS[fewest(spec.variants, assignedRows(db, exp.id))] ?? null
    : null;
  return { lines, verdict, next };
}

/** The variant a published post belongs to in a detected experiment (learning.js), or null when it does not take part. */
export const detectedVariant = (exp, post) => (liveSpec(exp)?.source === 'detected' ? liveSpec(exp).detect(post) : null);

/** Whether an experiment's videos are read from each video itself (not from what its script was given). */
export const isDetected = (exp) => liveSpec(exp)?.source === 'detected';

/** The rule each variant would suggest, and its state: for the "Rule banaun?" button. */
export function ruleOf(db, exp) {
  const spec = liveSpec(exp);
  if (!spec) return [];
  return Object.entries(spec.rules).map(([variant, key]) => {
    const row = ruleRow(db, key);
    return { variant, key, status: row?.status ?? null, rev: row?.rev ?? null };
  });
}
