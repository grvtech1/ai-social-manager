// App v5 P1C (PR C4): the Edit screen's state from the existing API answers. Pure and immutable.
// Input = loadEdit(): detail (GET /api/content/:id), accounts, settings, posts, editor (GET .../editor: the draft and
// the takes' words), takes (GET .../takes: URLs, pause scales, pace), preflight (GET /api/preflight or null).
import { fromDetail } from '../post/post.data.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { mainTakeId, isAiPassEntry } from './doc.model.js';
import { pauseRules } from './clock.model.js';
import { mixOf, placeOf, soundOn } from './controls.model.js';

const E = STRINGS.edit;
const NAMES = STRINGS.post.platform;
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const RECORDING_NOTE = 'Lines from your recording'; // src/content/recording-start.js
const OPEN_POSTS = new Set(['pending', 'scheduled', 'uploading', 'scheduled_remote', 'processing_remote', 'needs_reconciliation']);

const freezeAll = (o) => Object.freeze(o);

/** 'clean' (no highlight), 'bold' (the yellow highlighter) or '' (another style he set elsewhere). */
export function captionChoice(pkg) {
  const style = pkg?.editSettings?.captions?.highlightStyle;
  return style === 'none' ? 'clean' : style === 'highlighter' ? 'bold' : '';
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

function modeOf({ editor, take, pkg, recording }) {
  if (!(editor?.takes ?? []).length) return 'noTake';
  if (!take?.words.length) return 'waiting';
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
  const pkg = (editor?.stale ? detail?.version?.package : null) ?? editor?.project?.package ?? detail?.version?.package ?? null;
  const recording = pkg?.generation?.provider === 'recording';
  const take = takeOf(editor, takes, pkg);
  const mode = modeOf({ editor, take, pkg, recording });
  const stale = Boolean(editor?.stale);
  // A stale draft's history, changes and undo steps belong to the older version, not to what the screen shows: none of it counts.
  const history = !stale && Array.isArray(editor?.history) ? editor.history : [];
  const versionId = detail?.version?.id ?? item.current_version_id ?? null;
  const version = (detail?.versions ?? []).find((v) => v.id === versionId);
  const linesVersion = version?.created_by === 'system' && String(version.change_note ?? '').startsWith(RECORDING_NOTE);
  const draft = freezeAll({ rev: editor?.rev ?? 0, dirty: !stale && Boolean(editor?.dirty), stale, canUndo: !stale && Boolean(editor?.canUndo), canRedo: !stale && Boolean(editor?.canRedo), history });
  const hasEdits = Boolean(pkg?.takePlan?.wordCuts?.length || pkg?.editSettings?.inserts?.length);
  const post = fromDetail({ detail, accounts: raw.accounts ?? null, settings: raw.settings ?? {}, posts: raw.posts ?? [] });
  const aiApplied = aiStillIn(history);
  // The server runs the pass only on a clean draft of his recording with no cuts or inserts yet, at least one kept
  // sentence (with its take) and words in the take (editor-ai-pass.js).
  const keptLine = (pkg?.takePlan?.lines ?? []).some((l) => l.status === 'kept' && l.takeId);
  const aiCanRun = recording && mode === 'ready' && keptLine && Boolean(take?.words.length) && !aiApplied && !draft.dirty && !draft.stale && !hasEdits;
  return freezeAll({
    raw,
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    reason: String(item.state_reason ?? ''),
    mode,
    recording,
    pkg,
    take,
    draft,
    rules: pauseRules(takes?.pauses?.face),
    speed: Number(pkg?.takePlan?.speed ?? takes?.speed ?? 1) || 1,
    approved: (detail?.approvals ?? []).some((a) => a.decision === 'approved' && !a.revoked_at && a.version_id === versionId),
    scheduled: (detail?.posts ?? []).some((p) => OPEN_POSTS.has(p.state)),
    renderBlock: (preflight?.checks ?? []).find((c) => c.id === 'disk' && c.level === 'block')?.message ?? '',
    editExists: item.state_reason === E.editExists,
    aiApplied,
    aiAny: history.some((h) => h.kind === 'ai-pass'),
    aiCanRun,
    // On open only on a draft nobody wrote yet (rev 0): every write moves rev on and Reset does not set it back, so
    // after his Reset the pass waits for his "Run AI edit".
    autoRun: aiCanRun && linesVersion && draft.rev === 0 && !history.length,
    captions: captionChoice(pkg),
    // Editor 3a + 3b: the caption place button, his sound levels, and which sounds this video has.
    place: placeOf(pkg),
    mix: mixOf(pkg),
    sound: soundOn(pkg, raw.settings),
    rowsInput: post.rowsInput,
  });
}

/** The next state after a draft answer (a command, undo, redo, reset or the AI pass): the takes and the video stay. */
export const withDraft = (state, draft) => screenState({ ...state.raw, editor: { ...state.raw.editor, ...draft } });

/** 'warn' when saving a changed draft would take back an OK or stop a scheduled post and he has not confirmed; else 'go'. */
export const applyStep = ({ dirty, approved, scheduled, confirmed }) => (dirty && (approved || scheduled) && !confirmed ? 'warn' : 'go');

/** The platform chips: { ready: 'Instagram and YouTube ready' | '', fixes: [{ text, why }] }; switched-off platforms are left out. */
export function readiness(rows) {
  const offered = rows.filter((r) => r.reason !== STRINGS.post.switchedOff);
  const ready = offered.filter((r) => r.canPost).map((r) => NAMES[r.key]);
  return {
    ready: ready.length ? fmt(E.readyOne, { names: LIST.format(ready) }) : '',
    fixes: offered.filter((r) => !r.canPost).map((r) => ({ text: fmt(E.needsFix, { name: NAMES[r.key] }), why: r.reason })),
  };
}
