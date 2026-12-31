// "AI muqabla" on a video's script (Studio → More tools → AI muqabla): the draft's prompt is built once, exactly as a new
// script's (scriptContent: sources, fact pack, experiment; never his typed request), each AI's answer becomes a package
// that is checked with the app's own script checks, and his pick becomes the video's new version through addVersion
// (then the usual render), as a new script would.
import { aiConfigured } from '../ai/llm.js';
import { aiScriptSchema, draftContext, finishPackage, followCurrentVoice, packageFromAnswer, prepareAiDraft, scriptQualityReport, SCRIPT_SCHEMA_NAME } from './generate.js';
import { validatePackage } from '../content/package-schema.js';
import { withDelivery } from '../content/delivery.js';
import { addVersion, getItem, getVersion } from '../content/store.js';
import { withCaptionLook } from '../../public/v5/features/edit/capfx/new-video.js';
import { assertNotFinished } from '../content/finished-reel.js';
import { holdIfWaiting } from '../content/presenter-actions.js';
import { measuredPace } from '../content/pace.js';
import { enqueue } from '../jobs/queue.js';
import { nowIso, parseJson } from '../core/util.js';
import { AI_EXTRACT_PER_DRAFT } from '../research/evidence.js';

const wordsPerSecondOf = (db, settings) => measuredPace(db)?.wordsPerSecond ?? settings.production.wordsPerSecond;

/** Before the plan: the class (a compare never carries his request: public facts only) and the source-summary calls. */
export function scriptPlanInputs({ db, settings, contentId }) {
  const item = getItem(db, contentId);
  const topic = item.topic_id ? db.get('SELECT evidence_ids_json, origin FROM topics WHERE id = ?', item.topic_id) : null;
  // deepenEvidence asks the AI for a summary of at most AI_EXTRACT_PER_DRAFT sources, and only when a main AI is set (as for a new script).
  const extraCalls = aiConfigured(settings) ? Math.min(parseJson(topic?.evidence_ids_json, []).length, AI_EXTRACT_PER_DRAFT) : 0;
  // groq-cf leg: a topic made from a viewer's comment is private work (the real prompt gets the same class in src/ai/egress-guard.js).
  return { privacyClass: topic?.origin === 'audience_question' ? 'private' : 'public', extraCalls };
}

/** The prompt every AI in the compare gets (one prompt for all). */
export async function scriptCompareInputs({ db, secrets, settings, contentId, log = () => {}, jobId = null }) {
  const draft = await prepareAiDraft({ db, secrets, settings, ctx: draftContext(db, settings, contentId), jobId, log, instructions: null });
  return { system: draft.system, user: draft.user, schema: aiScriptSchema, schemaName: SCRIPT_SCHEMA_NAME, privacyClass: 'public', draft };
}

/**
 * The script findings next to a result, from the checks the app already has (no new metric): checkScriptQuality, and
 * for a news script the fact-pack check ("facts not in the fact pack") and his script rules (scriptQualityReport).
 */
export function scriptFindings(pkg, { wordsPerSecond, hinglish = pkg.language === 'hinglish' }) {
  const report = scriptQualityReport(pkg, { hinglish, wordsPerSecond });
  const checks = report.warnings.map((w) => `${w.line} → ${w.fix}`);
  return { findings: checks.length, factProblems: pkg.factPack ? (pkg.factCheck?.problems ?? []).length : null, checks };
}

/** What the result card shows: title, the recommended hook, all three hooks, the spoken lines and the cover text. */
function preview(pkg) {
  return {
    title: pkg.platforms?.youtube?.title ?? pkg.topic?.title ?? '',
    hook: pkg.hooks?.[pkg.recommendedHook ?? 0]?.text ?? '',
    hooks: (pkg.hooks ?? []).map((h) => h.text),
    lines: (pkg.scenes ?? []).map((s) => s.narration),
    cover: pkg.cover?.text ?? '',
  };
}

/** One AI's answer as a checked result: { findings, factProblems, checks, output: { preview, payload } }. */
export function scriptCandidate({ db, settings, inputs, data, provider, model }) {
  const raw = packageFromAnswer(inputs.draft, settings, { data, provider, model });
  const check = validatePackage(withDelivery(finishPackage(db, settings, inputs.draft, raw)));
  if (!check.ok) throw new Error(`the new script is not complete: ${check.issues.slice(0, 2).map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const f = scriptFindings(check.value, { wordsPerSecond: wordsPerSecondOf(db, settings), hinglish: inputs.draft.language === 'hinglish' });
  // The checked, finished package is what his pick stores: what he judged is what the version says.
  return { ...f, output: { preview: preview(check.value), payload: check.value } };
}

/**
 * His pick: the video's new version (addVersion) exactly as checked in the compare, then the render (or the wait for his
 * recording), as a new script.
 */
export function applyScriptPick({ db, settings, run, entry }) {
  assertNotFinished(db, run.content_id);
  const ctx = draftContext(db, settings, run.content_id);
  const others = run.entries.filter((e) => e.label !== entry.label && e.outcome === 'ok').map((e) => e.label);
  // The draft was made earlier: the flag of an AI-voice video is read again from the video as it is now.
  const item = getItem(db, run.content_id);
  const prior = item.current_version_id ? getVersion(db, item.current_version_id).package : null;
  const picked = withCaptionLook(followCurrentVoice(db, item, entry.output.payload), settings, { isNew: !item.current_version_id, prior });
  const version = addVersion(db, run.content_id, picked, {
    createdBy: `ai:${entry.provider}/${entry.model}`,
    note: `Picked script ${entry.label} without seeing the names${others.length ? `, not ${others.join(', ')}` : ''}`,
    actor: 'owner',
  });
  if (ctx.topic) db.run("UPDATE topics SET status = 'selected', updated_at = ? WHERE id = ?", nowIso(), ctx.topic.id);
  const waitingFor = holdIfWaiting(db, settings, run.content_id);
  if (!waitingFor) enqueue(db, { type: 'content.render', payload: { contentId: run.content_id, chain: true }, idempotencyKey: `render:${version.id}`, maxAttempts: 2 });
  return { ref: version.id, versionId: version.id, versionNo: version.version_no, waitingFor };
}
