// App v5 P1C (PR C4): the Edit screen's state from the existing API answers. Pure and immutable.
// Input = loadEdit(): detail (GET /api/content/:id), accounts, settings, posts, editor (GET .../editor: the draft and
// the takes' words), takes (GET .../takes: URLs, pause scales, pace), preflight (GET /api/preflight or null).
import { isRecordingOrigin } from '../../core/recording-origin.js';
import { fromDetail } from '../post/post.data.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { mainTakeId, isAiPassEntry } from './doc.model.js';
import { pauseRules } from './clock.model.js';
import { mixOf, placeOf, soundOn } from './controls.model.js';
import { kindOf } from './kind.model.js';
import { createRoll } from './roll.model.js';
import { readable, readableEditor, staleIn } from './roll.plan.model.js';

const E = STRINGS.edit;
const NAMES = STRINGS.post.platform;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const OPEN_POSTS = new Set(['pending', 'scheduled', 'uploading', 'scheduled_remote', 'processing_remote', 'needs_reconciliation']);

const freezeAll = (o) => Object.freeze(o);

/** The one take the screen shows for a video of several (roll.model.js): the words in the video's order, one preview file. `own`: it is only one take after all. */
const rollTake = (roll, stale, own) => freezeAll({ ...roll.take, url: roll.url, proxyUrl: roll.url, ...own, roll, frame: roll.frame, stale });
/** One take in another order than he said it: its light copy may not be made yet, and his recording is as long as it was. */
function ownOf(roll, files = []) {
  if (roll.takeIds.length > 1) return {};
  const file = files.find((t) => t.id === roll.main);
  return { proxyUrl: file?.proxyUrl ?? null, recorded: Number(file?.seconds) || roll.secondsOf(roll.main) };
}

function takeOf(editor, takes, pkg) {
  const words = Array.isArray(editor?.takes) ? editor.takes : [];
  const id = mainTakeId(pkg, words);
  const w = words.find((t) => t.id === id);
  if (!w) return null;
  const t = (takes?.takes ?? []).find((x) => x.id === id) ?? {};
  const list = Array.isArray(w.words) ? w.words : [];
  return freezeAll({ id, url: t.url ?? null, proxyUrl: t.proxyUrl ?? null, seconds: Number(t.seconds ?? w.seconds ?? list.at(-1)?.end ?? 0) || 0, words: list });
}

/** The AI first pass is applied and no applied "Undo AI edit" step (kind 'ai-undo') after it took it back. */
function aiStillIn(history) {
  const pass = history.findLastIndex(isAiPassEntry);
  return pass >= 0 && !history.slice(pass + 1).some((h) => h.applied && h.kind === 'ai-undo');
}

/** `noEdit`: a recording that has no edit yet (the takes answer's `firstEdit`), whatever its plan holds. */
function modeOf({ editor, take, pkg, recording, noEdit }) {
  if (!(editor?.takes ?? []).length) return 'noTake';
  if (!take?.words.length || noEdit) return 'waiting';
  const lines = (pkg?.takePlan?.lines ?? []).filter((l) => l.takeId === take.id && (l.status === 'kept' || l.status === 'dropped'));
  if (pkg?.takePlan?.engine !== 'lines' || !lines.length) return recording ? 'waiting' : 'notLines';
  return 'ready';
}

/** The whole screen state (frozen). `raw` keeps the answers, so withDraft can make the next state from a command answer. */
export function screenState(raw) {
  const { detail, editor, takes, preflight } = raw;
  const item = detail?.item ?? {};
  // A draft made on an older version is behind the video: read the current version (what the list's `editable` checks and
  // what Reset gives him), so the screen opens with the "older version, Reset" band, not the "not split into sentences" page.
  const plan = (editor?.stale ? detail?.version?.package : null) ?? editor?.project?.package ?? detail?.version?.package ?? null;
  // A video of several takes is read as one take, in screen numbers; with one take everything below sees what it always saw.
  const roll = createRoll({ pkg: plan, takes: editor?.takes ?? [], roll: takes?.roll, files: takes?.takes });
  const pkg = roll ? readable(plan, roll) : plan;
  const shown = roll ? readableEditor(editor, roll, plan) : editor;
  const recording = isRecordingOrigin(pkg);
  const take = roll ? rollTake(roll, staleIn(plan, roll), ownOf(roll, takes?.takes)) : takeOf(editor, takes, pkg);
  const mode = modeOf({ editor, take, pkg, recording, noEdit: Boolean(takes?.firstEdit) });
  const stale = Boolean(editor?.stale);
  // A stale draft's history, changes and undo steps belong to the older version, not to what the screen shows: none of it counts.
  const history = !stale && Array.isArray(editor?.history) ? editor.history : [];
  const versionId = detail?.version?.id ?? item.current_version_id ?? null;
  // Said by the server (draft-follow.js), only when there is something to say.
  const said = { ...(editor?.carried ? { carried: editor.carried } : {}), ...(editor?.conflicts ? { conflicts: editor.conflicts } : {}) };
  const draft = freezeAll({ ...said, rev: editor?.rev ?? 0, dirty: !stale && Boolean(editor?.dirty), stale, canUndo: !stale && Boolean(editor?.canUndo), canRedo: !stale && Boolean(editor?.canRedo), history, insertNotes: !stale && Array.isArray(shown?.insertNotes) ? shown.insertNotes : [], effectNotes: !stale && Array.isArray(editor?.effectNotes) ? editor.effectNotes : [], looseEnds: !stale && Array.isArray(editor?.looseEnds) ? editor.looseEnds : [], finishedVideo: editor?.bakedWarning === true });
  const post = fromDetail({ detail, accounts: raw.accounts ?? null, settings: raw.settings ?? {}, posts: raw.posts ?? [] });
  // Older AI edits stay in the regular history. Use plain Undo to take one back.
  const aiApplied = aiStillIn(history);
  const keptLine = (pkg?.takePlan?.lines ?? []).some((l) => l.status === 'kept' && l.takeId);
  const active = history.filter(h => h.applied);
  const step = active.findLast(h => h.kind === 'cleanup');
  const cleanup = freezeAll({
    applied: Boolean(step), summary: step?.summary,
    canUndo: Boolean(step) && active.at(-1) === step,
    canRun: !step && mode === 'ready' && keptLine && !stale,
  });
  return freezeAll({
    raw,
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    reason: String(item.state_reason ?? ''),
    mode,
    kind: kindOf({ pkg, hasTake: (editor?.takes ?? []).length > 0, finished: editor?.bakedWarning === true }),
    recording,
    pkg,
    plan, // as the server holds it (pkg is the same object for one take)
    captionLines: shown?.captionLines,
    heardWords: editor?.heardWords,
    take,
    draft,
    rules: pauseRules(pkg?.takePlan?.pauseScales?.face ?? takes?.pauses?.face, pkg?.takePlan?.pauseRule ?? takes?.pauseRule),
    speed: Number(pkg?.takePlan?.speed ?? takes?.speed ?? 1) || 1,
    approved: (detail?.approvals ?? []).some((a) => a.decision === 'approved' && !a.revoked_at && a.version_id === versionId),
    scheduled: (detail?.posts ?? []).some((p) => OPEN_POSTS.has(p.state)),
    renderBlock: (preflight?.checks ?? []).find((c) => c.id === 'disk' && c.level === 'block')?.message ?? '',
    editExists: item.state_reason === E.editExists,
    aiApplied,
    cleanup: recording ? cleanup : null,
    // Editor 3a + 3b: the caption place button, his sound levels, and which sounds this video has.
    place: placeOf(pkg),
    mix: mixOf(pkg),
    sound: soundOn(pkg, raw.settings),
    pacingOn: raw.settings?.aiEdit?.pacingHints === true, // P10 E2: "Show pacing hints in the editor"
    rowsInput: post.rowsInput,
  });
}

/** The next state after a draft answer (a command, undo, redo, reset or the AI pass): the takes and the video stay. */
export const withDraft = (state, draft) => screenState({ ...state.raw, editor: { ...state.raw.editor, insertNotes: [], effectNotes: [], looseEnds: [], heardWords: undefined, bakedWarning: false, carried: undefined, conflicts: undefined, ...draft } });

/** 'warn' when saving a changed draft would take back an OK or stop a scheduled post and he has not confirmed; else 'go'. */
/** Where Next leads: a changed video always needs a new look (Check); an unchanged one that was already approved goes straight on to Post. */
export const nextTarget = ({ dirty, approved }) => (!dirty && approved ? 'post' : 'check');

export const applyStep = ({ dirty, approved, scheduled, confirmed }) => (dirty && (approved || scheduled) && !confirmed ? 'warn' : 'go');

const DONE = new Set(['posted', 'uploaded', 'scheduled']); // nothing to fix: it went out, or it will

/**
 * The platform chips: { ready: 'Instagram and YouTube ready' | '', fixes: [{ text, done }] }: one chip for each thing that keeps the video from a platform, with
 * the platforms it is about ("Instagram and YouTube not connected"); switched-off platforms are left out.
 */
export function readiness(rows) {
  const names = (block) => LIST.format(rows.filter((r) => r.block === block).map((r) => NAMES[r.key]));
  const kinds = [...new Set(rows.map((r) => r.block))].filter((block) => block && block !== 'off');
  return {
    ready: rows.some((r) => r.canPost) ? fmt(E.readyOne, { names: names('') }) : '',
    fixes: kinds.map((block) => ({ text: fmt(E.blocked[block], { names: names(block) }), done: DONE.has(block) })),
  };
}
