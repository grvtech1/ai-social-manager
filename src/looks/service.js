// What the Script screen reads and writes about looks (P1B B3). Three entry points, each takes ctx = { db, settings, dataDir }:
//   looksView        the GET answer: the script's state, its lines with their looks and pictures, the hooks, the AI's hook note
//   planScriptLooks  plan the lines that have no look yet (one transaction, one AI pick)
//   setOwnerLook     his pick for one line (a compare-and-set on the line's rev)
// A look is never part of the script version: nothing here adds a version, so nothing here changes an approval.
import { isRecordingOrigin } from '../content/recording-origin.js';
import { lineVoiceKind } from '../content/line-edit-voice.js';
import { getItem, currentVersion } from '../content/store.js';
import { isSplit } from '../content/presenter.js';
import { measuredPace, scriptEstimate } from '../content/pace.js';
import { hookChecksFor } from '../qc/hook.js';
import { conflict, notFound } from '../core/errors.js';
import { plainHookNote } from '../ai-picks/record-hook.js';
import { listPicks, recordPick } from '../ai-picks/store.js';
import { HOOK_READ } from '../content/hook-timing.js';
import { ANGLE_OF, hookOffer, packageUnits } from '../content/hook-answer.js';
import { evidenceByIds } from '../research/evidence.js';
import { sourceText } from '../research/source-words.js';
import { LOOKS } from './catalog.js';
import { lineFrames } from './frames.js';
import { applyPlan, listRows, putOwnerRow } from './line-looks.js';
import { planLooks } from './plan.js';
import { resolveLooks } from './resolve.js';
import { scriptState } from './script-state.js';
import { lineHash, wordsOf } from './text-hash.js';

const STALE = "This line's look changed in another window. Reload.";
const wordCount = (t) => String(t ?? '').split(/\s+/).filter(Boolean).length;
const looksList = () => LOOKS.map(({ key, label, tag, mixable }) => ({ key, label, tag, mixable }));
/** 'face' when the package has a presenter that shows him, else 'ai' (a full AI video: presenter mode none, or no presenter). */
export const madeAsOf = (pkg) => (pkg && isSplit(pkg) ? 'face' : 'ai');

/** The version to work on: a script he can read, not a video made from his recording (that one is edited in Edit). */
function scriptVersion(db, contentId) {
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet.');
  if (isRecordingOrigin(version.package)) throw conflict('This video starts from your recording. Open it in Edit to change it.');
  return version;
}

/** line id -> the open look pick that planned the line, while the line still holds exactly what that pick wrote. */
function plannedBy(db, contentId, rowsByLine) {
  const out = new Map();
  for (const pick of listPicks(db, contentId, { kind: 'look', open: true })) {
    for (const written of Array.isArray(pick.after) ? pick.after : []) {
      const row = rowsByLine.get(written?.line_id);
      if (row && row.source === 'ai' && row.rev === written.rev && !out.has(row.line_id)) out.set(row.line_id, pick.id);
    }
  }
  return out;
}

function linesOf({ db, settings, dataDir }, contentId, version) {
  const pkg = version.package;
  const rows = listRows(db, contentId);
  const resolved = resolveLooks({ scenes: pkg.scenes, rows });
  const frames = lineFrames({ db, dataDir, scenes: pkg.scenes, looks: new Map(resolved.map((l) => [l.lineId, l.look])), takePlan: pkg.takePlan ?? null });
  const picks = plannedBy(db, contentId, new Map(rows.map((r) => [r.line_id, r])));
  const wps = scriptEstimate(pkg, settings, measuredPace(db)).wordsPerSecond;
  let words = 0;
  return Object.freeze(pkg.scenes.map((scene, i) => {
    const line = resolved[i];
    const at = Math.round(words / wps);
    words += wordCount(scene.narration);
    return Object.freeze({
      lineId: scene.id, n: i + 1, role: scene.role, narration: scene.narration, at,
      look: line.look, source: line.source, reason: line.reason, rev: line.rev,
      frame: frames.get(scene.id), pickId: line.look && line.source === 'ai' ? picks.get(scene.id) ?? null : null,
    });
  }));
}

/** The sources' words a figure in a hook can be checked against (the evidence the script cites). */
function sourceTexts(db, pkg) {
  const ids = [...new Set((pkg.sources ?? []).map((s) => s.evidenceId).filter(Boolean))];
  return evidenceByIds(db, ids).map(sourceText).filter(Boolean);
}

/**
 * Each hook with its checks. With `answers` (the Script screen asks) also the line that answers it (`answer`), whether it is
 * supported (answered, its figures backed by a source) and `why` not (null | 'no_answer' | 'figure_unsupported'); the sources
 * are read only then, so the Make page and the writes stay quick.
 */
function hooksOf(db, pkg, answers) {
  const units = answers ? packageUnits(pkg) : [];
  const evidence = answers ? sourceTexts(db, pkg) : [];
  const lang = pkg.language === 'en' ? 'en' : 'hi';
  return Object.freeze(pkg.hooks.map((hook, index) => {
    const checks = hookChecksFor(pkg, index);
    const seconds = Math.round((wordCount(hook.text) / HOOK_READ.wordsPerSecond) * 10) / 10;
    const base = { index, text: hook.text, rationale: hook.rationale ?? '', checksPassed: checks.filter((c) => c.status === 'pass').length, checksTotal: checks.length, chosen: index === (pkg.recommendedHook ?? 0), overTime: seconds > HOOK_READ.warnSeconds };
    if (!answers) return Object.freeze(base);
    const offer = hookOffer(hook.text, { units, evidence, lang, angle: ANGLE_OF[hook.angle] ?? 'result' });
    const line = units.find((u) => u.id === (offer.answerRef?.sceneId ?? null));
    const misses = Object.freeze(checks.filter((c) => c.status !== 'pass').map((c) => c.id));
    return Object.freeze({ ...base, misses, answer: line ? line.text.slice(0, 160) : null, supported: offer.supported, why: offer.why });
  }));
}

/** The AI's note on the hook now standing: its open pick (with Undo), else the writer's own reason; null when he chose it. */
function hookPickOf(db, contentId, pkg) {
  const standing = pkg.recommendedHook ?? 0;
  const open = listPicks(db, contentId, { kind: 'hook', open: true }).find((p) => p.after?.index === standing);
  if (open) return Object.freeze({ reason: open.reason, undoId: open.id });
  // His choice counts only since the script was last written (a hook he chose for an older script says nothing about this one).
  const chosenByHim = db.get(
    `SELECT 1 AS found FROM content_versions WHERE content_id = ? AND change_note LIKE 'Hook changed to option%'
     AND version_no > COALESCE((SELECT MAX(version_no) FROM content_versions WHERE content_id = ? AND (change_note LIKE 'Script drafted%' OR change_note LIKE 'Regenerated%')), 0) LIMIT 1`,
    contentId, contentId);
  const note = plainHookNote(pkg.hookRationale);
  return !chosenByHim && note ? Object.freeze({ reason: note, undoId: null }) : null;
}

/**
 * The answer of GET /api/content/:id/looks. `canWrite` is false on the phone. 404 for an unknown video. `hookAnswers` (default off)
 * adds each hook's answer line, supported and why: it reads the sources, so only the Script screen asks.
 */
/** His camera or photo script with nothing recorded and no video yet: recording is the next step (the Script screen's black button). */
function recordNext(db, contentId, pkg, state) {
  if (!['idea', 'researched', 'scripted'].includes(state) || !['camera', 'photo'].includes(pkg?.presenter?.mode) || pkg.presenter.assetId) return false;
  return !db.get("SELECT 1 FROM assets WHERE content_id = ? AND kind IN ('take_video', 'audio_narration', 'presenter_video') LIMIT 1", contentId);
}

export function looksView(ctx, contentId, { canWrite, hookAnswers = false }) {
  const { db, settings } = ctx;
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  const script = scriptState(db, contentId, version);
  const readable = Boolean(version) && script.state !== 'recording';
  const pkg = readable ? version.package : null;
  const lines = pkg ? linesOf(ctx, contentId, version) : Object.freeze([]);
  return Object.freeze({
    script,
    versionId: version?.id ?? null, // the version whose words the lines show: a hand edit of a line sends it back (api-line-edit.js)
    lineVoice: pkg ? lineVoiceKind(db, settings, contentId, pkg, version) : 'unknown', // what a hand edit does to the sound (line-edit-voice.js): the question names it
    title: pkg?.topic?.title ?? item.title,
    lang: pkg?.language ?? item.language ?? 'hinglish',
    madeAs: madeAsOf(pkg),
    recordNext: recordNext(db, contentId, pkg, item.state),
    seconds: pkg ? scriptEstimate(pkg, settings, measuredPace(db)).seconds : null,
    lineCount: lines.length,
    unplanned: lines.filter((l) => l.look === null).length,
    // Only "not the phone", in every state: the screen's Write the script and Try again buttons need it with no script yet.
    canWrite: Boolean(canWrite),
    lines,
    hooks: pkg ? hooksOf(db, pkg, hookAnswers) : Object.freeze([]),
    hookPick: pkg ? hookPickOf(db, contentId, pkg) : null,
    looks: Object.freeze(looksList()),
  });
}

/** Plan every line without a look. -> { planned, pickId }: { planned: 0, pickId: null } and nothing written when there is none. */
export function planScriptLooks({ db }, contentId) {
  const version = scriptVersion(db, contentId);
  const pkg = version.package;
  return db.tx(() => {
    const entries = planLooks({ scenes: pkg.scenes, storyboard: pkg.storyboard ?? null, rows: listRows(db, contentId), madeAs: madeAsOf(pkg) });
    const done = entries.length ? applyPlan(db, { contentId, versionId: version.id, entries, source: 'ai' }) : null;
    if (!done?.after.length) return Object.freeze({ planned: 0, pickId: null });
    const n = done.after.length;
    const pick = recordPick(db, {
      contentId, versionId: version.id, kind: 'look', target: 'looks', before: done.before, after: done.after, actor: done.actor,
      reason: `Planned the look of ${n} ${n === 1 ? 'line' : 'lines'} from what the script already shows.`,
    });
    return Object.freeze({ planned: n, pickId: pick.id });
  });
}

/** His pick for one line. -> { line } (the line as GET gives it). 404 unknown line, 409 stale rev or a recording video. */
export function setOwnerLook(ctx, contentId, lineId, { look, rev }) {
  const { db } = ctx;
  const version = scriptVersion(db, contentId);
  const scene = version.package.scenes.find((s) => s.id === lineId);
  if (!scene) throw notFound('Line');
  const [now] = resolveLooks({ scenes: [scene], rows: listRows(db, contentId).filter((r) => r.line_id === lineId) });
  if (now.rev !== rev) throw conflict(STALE);
  // The look he asked for is already there: nothing to write, the rev stays.
  if (now.look !== look) putOwnerRow(db, { contentId, lineId, versionId: version.id, look, textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev });
  return Object.freeze({ line: linesOf(ctx, contentId, version).find((l) => l.lineId === lineId) });
}
