// Rules he confirms (table `learned_rules`), only from the closed list in registry.js. A rule is suggested by his
// feedback (a tag on two videos or more) or by the starter pack, and does nothing until he confirms it; he can undo
// it any time. Every change is kept in the rule's history. What a confirmed rule does:
//   - 'prompt': its sentence (the registry's, never his words) joins the storyboard and take prompts (promptLines);
//   - 'qc_mute': a QC warning he always ticks is shown as noted instead (mutedChecks; never a protected check, never
//     a fail or a manual check);
//   - 'setting': a Setup value, changed on confirm and put back on undo;
//   - 'param': a number in Setup moved one step on confirm (never past its hard limits), put back on undo.
// Nothing learned approves a video, ticks a manual check, changes Human-only or loosens a fail.
import { nowIso, parseJson, sha256 } from '../core/util.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { deepMerge, loadSettings, updateSettings } from '../core/settings.js';
import { PROTECTED_CHECKS, RULES, ruleDef, rulesForTag } from './registry.js';
import { tagCounts } from './ledger.js';
import { qcCalibration } from './calibrate.js';
import { goldenGate } from './gate.js';

export const STATUSES = Object.freeze(['candidate', 'confirmed', 'refuted', 'expired']);
const MIN_VIDEOS = 2;
const CANDIDATE_DAYS = 60;
const WITHDRAWN = 'the numbers no longer support it';
const expiry = () => new Date(Date.now() + CANDIDATE_DAYS * 86400_000).toISOString();

/** What a screen saw of a rule: a press that names another mark than today's is an old screen's. */
export const revisionOf = (r) => sha256(`${r.status}|${r.evidence_json}`).slice(0, 12);

const view = (r) => {
  const def = ruleDef(r.key);
  return { key: r.key, status: r.status, kind: def?.kind ?? null, text: def?.text ?? '(no longer in the list)', evidence: parseJson(r.evidence_json, []), history: parseJson(r.history_json, []), value: parseJson(r.value_json, null), createdAt: r.created_at, updatedAt: r.updated_at, expiresAt: r.expires_at, rev: revisionOf(r),
    withdrawn: r.status === 'expired' && parseJson(r.history_json, []).at(-1)?.why === WITHDRAWN }; // taken back by the app itself
};
const get = (db, key) => db.get('SELECT * FROM learned_rules WHERE key = ?', key);

/** The row as it stands, with whether the app itself took the suggestion back; null when there is none. */
export function ruleRow(db, key) {
  const r = get(db, key);
  return r ? view(r) : null;
}

function setStatus(db, key, status, { by, why, value } = {}) {
  const r = get(db, key);
  const history = [...parseJson(r.history_json, []), { at: nowIso(), from: r.status, to: status, by, why: why ?? null }].slice(-50);
  db.run('UPDATE learned_rules SET status = ?, history_json = ?, value_json = COALESCE(?, value_json), updated_at = ?, expires_at = NULL WHERE key = ?',
    status, JSON.stringify(history), value === undefined ? null : JSON.stringify(value), nowIso(), key);
  return view(get(db, key));
}

/** A rule suggested (a candidate), once: with the feedback that suggests it. Returns true when it was new. */
function suggest(db, key, { evidence = [], why }) {
  if (!ruleDef(key) || get(db, key)) return false;
  const at = nowIso();
  db.run('INSERT INTO learned_rules (key, status, value_json, evidence_json, history_json, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    key, 'candidate', 'null', JSON.stringify(evidence), JSON.stringify([{ at, from: null, to: 'candidate', by: 'app', why }]), at, at, expiry());
  return true;
}

/** The starter pack: every rule marked seed in the registry, as candidates for one bulk confirm. Returns the keys added. */
export function seedPack(db) {
  return Object.entries(RULES).filter(([, r]) => r.seed).map(([key]) => key).filter((key) => suggest(db, key, { why: 'starter pack: lessons of reviews 99–104' }));
}

/** Rules his feedback suggests: a tag seen on MIN_VIDEOS videos or more. Returns the keys added. */
export function suggestFromFeedback(db) {
  const counts = tagCounts(db);
  return Object.entries(counts).filter(([, c]) => c.videos >= MIN_VIDEOS).flatMap(([tag, c]) => rulesForTag(tag).filter((key) => suggest(db, key, { evidence: [{ tag, videos: c.videos, feedback: c.feedback }], why: `"${tag}" came up on ${c.videos} videos` })));
}

/** Mutes his QC ticks support (calibrate.js): a craft warning he left as it was on enough videos. Returns the keys added. */
export function suggestFromQc(db, rows = qcCalibration(db)) {
  return rows.filter((r) => r.suggested).filter((r) => suggest(db, r.rule, {
    evidence: [{ check: r.check, leftAsIs: r.leftAsIs, fixed: r.fixed, videos: r.videos, low: r.low, high: r.high }],
    why: `you left "${r.label ?? r.check}" as it was on ${r.leftAsIs} of ${r.videos} videos (95%: at least ${Math.round(r.low * 100)}%)`,
  })).map((r) => r.rule);
}

/**
 * Before a rule that changes how his takes are joined goes live: review 104's approved edit, planned again with it,
 * must not break (gate.js). Returns a note for the rule's history; throws when it would break.
 */
function passGate(db, def, after, gate) {
  if (def.path[0] !== 'aiEdit') return '';
  const now = loadSettings(db).settings;
  const result = gate(now, deepMerge(now, def.path.reduceRight((acc, k) => ({ [k]: acc }), after)));
  if (result.findings.length) throw conflict(`Not confirmed: ${result.findings.join('; ')}`, 'The rule stays suggested; Setup is unchanged.');
  return result.checked ? '; review 104 still plans cleanly' : `; not checked against review 104 (${result.why})`;
}

/** A 'param' rule's next value: one step from `before`, never past its hard limits. */
const stepped = (def, before) => Math.round(Math.min(def.limits[1], Math.max(def.limits[0], before + def.step)) * 100) / 100;

/**
 * What a press on this rule would do to Setup, so he reads it before he presses: { path, from, to }. Turning on: the value now and the new
 * one. A rule that is on: the value now and the one Undo puts back. null for a rule that changes no setting.
 */
export function ruleChange(db, key) {
  const def = ruleDef(key);
  if (def?.kind !== 'setting' && def?.kind !== 'param') return null;
  const now = def.path.reduce((o, k) => o?.[k], loadSettings(db).settings);
  const row = get(db, key);
  const to = row?.status === 'confirmed' ? parseJson(row.value_json, null)?.before : def.kind === 'setting' ? def.value : stepped(def, now);
  return to === undefined || to === null || now === undefined ? null : { path: def.path.join('.'), from: now, to };
}

/** Confirm a rule. A setting rule changes Setup now (the old value is kept, for undo). */
export function confirmRule(db, key, { by = 'owner', gate = goldenGate } = {}) {
  const def = ruleDef(key);
  if (!def) throw notFound('Rule');
  if (!get(db, key)) suggest(db, key, { why: 'confirmed directly' });
  const r = get(db, key);
  if (r.status === 'confirmed') return view(r);
  if (def.kind === 'qc_mute' && PROTECTED_CHECKS.has(def.check)) throw conflict('That check can never be muted');
  if (def.kind === 'param') {
    const before = def.path.reduce((o, k) => o?.[k], loadSettings(db).settings);
    if (!Number.isFinite(before)) throw conflict(`Setup has no number at ${def.path.join('.')}`);
    const after = stepped(def, before);
    if (after === before) throw conflict(`Already as far as it goes (${before}; limits ${def.limits.join(' to ')})`);
    const checked = passGate(db, def, after, gate);
    updateSettings(db, def.path.reduceRight((acc, k) => ({ [k]: acc }), after), `rule:${key}`);
    return setStatus(db, key, 'confirmed', { by, why: `Setup ${def.path.join('.')}: ${before} to ${after}${checked}`, value: { before, after } });
  }
  if (def.kind === 'setting') {
    const before = def.path.reduce((o, k) => o?.[k], loadSettings(db).settings);
    if (def.allowed && !def.allowed.includes(def.value)) throw invalid('That value is not allowed');
    if (def.limits && !(def.value >= def.limits[0] && def.value <= def.limits[1])) throw invalid('That value is outside the hard limits');
    const checked = passGate(db, def, def.value, gate);
    updateSettings(db, def.path.reduceRight((acc, k) => ({ [k]: acc }), def.value), `rule:${key}`);
    return setStatus(db, key, 'confirmed', { by, why: `Setup ${def.path.join('.')}: ${JSON.stringify(before)} to ${JSON.stringify(def.value)}${checked}`, value: { before, after: def.value } });
  }
  return setStatus(db, key, 'confirmed', { by });
}

/** Undo a rule he confirmed (or say no to a suggestion): a setting rule puts Setup's old value back. */
export function undoRule(db, key, { by = 'owner' } = {}) {
  const def = ruleDef(key);
  const r = get(db, key);
  if (!def || !r) throw notFound('Rule');
  if (r.status === 'confirmed' && (def.kind === 'setting' || def.kind === 'param')) {
    const before = parseJson(r.value_json, null)?.before;
    if (before !== undefined && before !== null) updateSettings(db, def.path.reduceRight((acc, k) => ({ [k]: acc }), before), `rule:${key}:undo`);
  }
  return setStatus(db, key, 'refuted', { by, why: r.status === 'confirmed' ? 'undone' : 'not wanted' });
}

/** Suggestions he left alone for CANDIDATE_DAYS expire (they come back only if his feedback suggests them again). */
export function expireRules(db, now = new Date()) {
  const old = db.all("SELECT key FROM learned_rules WHERE status = 'candidate' AND expires_at IS NOT NULL AND expires_at < ?", now.toISOString());
  for (const { key } of old) setStatus(db, key, 'expired', { by: 'app', why: `not confirmed in ${CANDIDATE_DAYS} days` });
  return old.map((r) => r.key);
}

export const listRules = (db) => db.all('SELECT * FROM learned_rules ORDER BY status, key').map(view);

const confirmed = (db, kind) => db.all("SELECT key FROM learned_rules WHERE status = 'confirmed'").map((r) => r.key).filter((key) => ruleDef(key)?.kind === kind);

/** The sentences confirmed prompt rules add to the storyboard and take prompts (the registry's own words). */
export const promptLines = (db) => confirmed(db, 'prompt').map((key) => RULES[key].text);

/** The confirmed prompt rules for the script writer (stage 'script'), in the registry's own words. */
export const scriptPromptLines = (db) => confirmed(db, 'prompt').filter((key) => RULES[key].stage === 'script').map((key) => RULES[key].text);

/** Whether any of `keys` is a rule he confirmed. */
export const anyConfirmed = (db, keys) => keys.some((key) => get(db, key)?.status === 'confirmed');

/**
 * A rule an experiment suggests (src/learning/experiments-live.js): a candidate, once, until he confirms it. A rule he
 * said no to is not suggested again (his no stands); Results → Experiments still lets him apply it later.
 */
export function suggestFromExperiment(db, key, { evidence = [], why }) {
  const r = get(db, key);
  const back = r?.status === 'expired' && parseJson(r.history_json, []).at(-1)?.why === WITHDRAWN;
  if (!back && r?.status !== 'candidate') return suggest(db, key, { evidence, why });
  if (!back && r.evidence_json === JSON.stringify(evidence)) return false; // nothing new: a read stays a read
  // Still suggested: the numbers of today, not those of the first day. Withdrawn before: suggested again.
  if (back) setStatus(db, key, 'candidate', { by: 'app', why });
  db.run('UPDATE learned_rules SET evidence_json = ?, expires_at = COALESCE(expires_at, ?) WHERE key = ?', JSON.stringify(evidence), expiry(), key);
  return back;
}

/** The suggestions among `keys` that this experiment made and no longer supports go away; what he decided stays. */
export function withdrawSuggestions(db, keys, experimentId) {
  for (const key of keys) {
    const r = get(db, key);
    if (r?.status === 'candidate' && parseJson(r.evidence_json, [])[0]?.experiment === experimentId) setStatus(db, key, 'expired', { by: 'app', why: WITHDRAWN });
  }
}

/** The confirmed rules that changed Setup under `section` (e.g. 'aiEdit'): [{ key, text }] — for the "your rule" note. */
export const settingRulesIn = (db, section) => db.all("SELECT key FROM learned_rules WHERE status = 'confirmed'").map((r) => r.key)
  .filter((key) => ['setting', 'param'].includes(ruleDef(key)?.kind) && ruleDef(key).path[0] === section).map((key) => ({ key, text: RULES[key].text }));

/** The QC warnings shown as noted: confirmed mute rules, never a protected check. Map check id → rule key. */
export const mutedChecks = (db) => new Map(confirmed(db, 'qc_mute').map((key) => [RULES[key].check, key]).filter(([check]) => !PROTECTED_CHECKS.has(check)));

/** QC checks with his mute rules applied: a muted warning becomes a pass that says which rule noted it. */
export function applyMutes(checks, muted) {
  return checks.map((c) => (c.status === 'warn' && muted.has(c.id) && !PROTECTED_CHECKS.has(c.id) ? { ...c, status: 'pass', detail: `Noted by your rule (${muted.get(c.id)}): ${c.detail}`, muted: muted.get(c.id) } : c));
}
