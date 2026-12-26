// UI3, Script screen: "Other ways" to say one line, the rules. Pure. Two free AIs each write the line again (an AI compare of the task "scene");
// only the words are ever taken, through the hand edit of the line (PUT lines/:lineId), so its picture and its look stay.
import { fmt } from '../../strings/en.js';
import { WAYS as W } from '../../strings/en.script-tries.js';
import { noAnswer } from './compare.model.js';
import { marked, missing } from './diff.model.js';
import { canEditLine, editConfirm } from './line-edit.model.js';

const ASK_MIN = 3; // letters, as the server (sceneAsk in src/scripting/variants.js)
export const ASK_MAX = 500;
const SHUT = new Set(['uploading', 'published', 'cancelled']);
const BEFORE_MAX = 300; // the run keeps this many letters of the line it was asked about
const FREE_VOICES = new Set(['free', 'waiting']); // new words cost nothing and lose no saved voice

/** ui.ways with nothing open. take: the label whose question is open; done: what the last take or Undo did ({ line, old, versionId, dropped, message, undo }). */
export const WAYS_QUIET = Object.freeze({ line: null, phase: '', plan: null, run: null, pick: '', own: '', take: null, busy: false, error: '', done: null });

/** 'yes', 'clip' (his own clip plays on this line, which is said there) or 'no': no button at all. The server refuses the same lines. */
export function mayAsk(state, line) {
  if (!state.video || state.video.finished || SHUT.has(state.video.state)) return 'no';
  if (['hook', 'cta'].includes(line.role) || !canEditLine(state, line.lineId)) return 'no';
  return state.video.ownClips.includes(line.lineId) ? 'clip' : 'yes';
}

/** What the AIs are asked: the slip he picked and his own words, or why that is not enough. { ok, text, error }. */
export function askOf({ pick, own }) {
  const mine = String(own ?? '').trim();
  const text = [W.picks.find((p) => p.key === pick)?.ask, mine].filter(Boolean).join(' ');
  if (text.length < ASK_MIN) return Object.freeze({ ok: false, text: '', error: W.askEmpty });
  if (text.length > ASK_MAX) return Object.freeze({ ok: false, text: '', error: fmt(W.askLong, { max: ASK_MAX }) });
  return Object.freeze({ ok: true, text, error: '' });
}

/** The answers of a run belong to the line only while it still has the words they were written for. */
export function fitsLine(run, line) {
  const before = String(run?.subject?.before ?? '');
  return before === line.narration || (before.length >= BEFORE_MAX - 1 && before.endsWith('…') && line.narration.startsWith(before.slice(0, -1)));
}

/** The app's other checks of an answer, in his words ('' = not worth a word here). */
function noteOf(check) {
  if (/ends without a verb/.test(check)) return W.early;
  return /^(?:claim |narration rhythm)/.test(check) ? '' : fmt(W.aiSound, { words: check.split(' → ')[0] });
}

/** Each answer beside his line: { label, n, words, parts (marked), left (his words it does not have), facts, notes, same, error }. */
export function waysOf(run, line) {
  return Object.freeze((run?.entries ?? []).map((e, i) => {
    const words = e.outcome === 'ok' ? String(e.preview?.narration ?? '').trim() : '';
    const checks = Array.isArray(e.checks) ? e.checks : [];
    const facts = checks.slice(0, e.factProblems ?? 0);
    const parts = marked(words, line.narration);
    const left = missing(line.narration, words);
    return Object.freeze({ label: e.label, n: i + 1, words, parts, left, facts, notes: [...new Set(checks.slice(facts.length).map(noteOf).filter(Boolean))], same: words !== '' && !left.length && parts.every((p) => p.same), error: words ? '' : noAnswer(e) });
  }));
}

/** One press is enough when nothing is lost by it and Undo brings the old words back; else it is asked first. */
export const mustAsk = (state, way) => way.facts.length > 0 || state.approval.approved || state.approval.scheduled || !FREE_VOICES.has(state.voice.kind);

/** The question before the words are taken: first what they change in the line, then what a new line does to the video. */
export function takeQuestion(state, way) {
  const why = [...way.facts, editConfirm(state).why].join(' ');
  return Object.freeze({ title: fmt(W.confirm.title, { n: way.n }), why, yes: W.confirm.yes, no: W.confirm.no });
}
