// R5 P5b: the model behind the Changes log of the editor workspace. Pure: no DOM, no network; nothing it is given is changed.
// It turns the draft's history list (GET /editor) and one step's diff (GET /editor/history/:i) into plain rows for the view, and runs
// the "Go back before this" loop. Every text that came from the server is returned as it is: the views set it as text.
import { EDITOR_CHANGES as C, EDITOR_SUGGEST as S } from './strings.js';
import { diffSummary, own } from './editor-diff-lines.js';

export const CHANGES_LIMITS = Object.freeze({ WHY_MAX: 200, ITEMS_MAX: 20, ERROR_MAX: 300, LABELS_MAX: 3 });

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
// function replacers: a text with a dollar sign pattern must come out as typed
const fill = (template, a = '', b = '', c = '') => template.replace('{a}', () => String(a)).replace('{b}', () => String(b)).replace('{c}', () => String(c));

/** "Change caption words"; several commands: "3 changes: Cut or keep a line, Change the music" (three names at most). */
export function actionLabel(kinds) {
  const known = (Array.isArray(kinds) ? kinds : []).map((k) => own(C.actions, k)).filter(Boolean);
  if (known.length === 0) return S.changeFallback;
  const names = [...new Set(known)];
  if (kinds.length === 1) return names[0];
  const shown = names.slice(0, CHANGES_LIMITS.LABELS_MAX).join(', ');
  return fill(C.actionMany, kinds.length, names.length > CHANGES_LIMITS.LABELS_MAX ? `${shown}…` : shown);
}

/** Who made a step: you, the rules or an AI suggestion; an old row (or anything unknown) is yours. */
export function whoOf(by) {
  const key = Object.hasOwn(C.who, by) ? by : 'owner';
  return { key, text: C.who[key] };
}

/** "just now", "10 min ago", "3 h ago", then the date; empty when the time cannot be read. */
export function relativeTime(at, now = Date.now()) {
  const then = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!isNum(then)) return '';
  const minutes = Math.floor((now - then) / 60000);
  if (minutes < 1) return C.time.now;
  if (minutes < 60) return fill(C.time.minutes, minutes);
  if (minutes < 48 * 60) return fill(C.time.hours, Math.floor(minutes / 60));
  return new Date(then).toISOString().slice(0, 10);
}

const entriesOf = (history) => (Array.isArray(history) ? history : []).map((h, index) => ({ h, index })).filter(({ h }) => isObj(h));
const kindsOf = (h) => (Array.isArray(h.commandKinds) ? h.commandKinds : [h.type]);

/** How many undo calls take the draft to just before step `index`: the applied steps from there on (zero for an undone step). */
export function goBackCount(history, index) {
  return entriesOf(history).filter(({ h, index: i }) => i >= index && h.applied === true).length;
}

function rowOf({ h, index }, history, now) {
  const who = whoOf(h.by);
  const back = h.applied === true ? goBackCount(history, index) : 0;
  return {
    index,
    label: actionLabel(kindsOf(h)),
    who: who.text,
    whoKey: who.key,
    why: typeof h.why === 'string' ? h.why.slice(0, CHANGES_LIMITS.WHY_MAX) : '',
    at: typeof h.at === 'string' ? h.at : '',
    timeText: relativeTime(h.at, now),
    applied: h.applied === true,
    goBackCount: back,
    goBackNote: back === 0 ? '' : back === 1 ? C.goBackOne : fill(C.goBackMany, back - 1),
  };
}

/** The draft (GET /editor) as { rev, canRedo, total, rows } with the newest step first; null when it has no history list (nothing to draw). */
export function changesModel(draft, { now = Date.now() } = {}) {
  if (!isObj(draft) || !Number.isSafeInteger(draft.rev) || !Array.isArray(draft.history)) return null;
  const rows = entriesOf(draft.history).map((entry) => rowOf(entry, draft.history, now)).reverse();
  return { rev: draft.rev, canRedo: draft.canRedo === true, total: rows.length, rows };
}

/** Whether the step bar ticks `key` ("captions"): an applied step whose batch holds a command of that group. Old rows have only their type. */
export function stepDone(history, key) {
  return entriesOf(history).some(({ h }) => h.applied === true && kindsOf(h).some((k) => typeof k === 'string' && k.startsWith(`${key}.`)));
}

const validRange = (r) => isObj(r) && isNum(r.from) && isNum(r.to) && r.to > r.from;

function itemOf(raw) {
  const item = isObj(raw) ? raw : {};
  const summary = diffSummary(item);
  const lengthKnown = isNum(item.lengthBefore) && isNum(item.lengthAfter);
  return {
    kind: summary.kind,
    title: summary.title,
    lines: summary.kind === 'length' && !lengthKnown ? [C.lengthUnknown] : summary.lines,
    words: summary.words,
    moreWords: summary.moreWords,
    estimated: summary.estimated,
    previewSceneId: typeof item.sceneId === 'string' && item.sceneId && validRange(item.newRange) ? item.sceneId : null,
  };
}

/** One step's detail (GET /editor/history/:i) as { items, more, estimated, empty }; null when it is not a detail. */
export function detailModel(detail) {
  const list = detail?.summary?.items;
  if (!Array.isArray(list)) return null;
  const items = list.slice(0, CHANGES_LIMITS.ITEMS_MAX).map(itemOf);
  return { items, more: Math.max(0, list.length - items.length), estimated: items.some((i) => i.estimated), empty: list.length === 0 };
}

/** A 409 from the editor: the list the person sees is older than the draft. */
export const isStale = (err) => err?.status === 409;

/** An editor error in plain words: the conflict in our own sentence, anything else as the server said it (cut short). */
export function errorText(err) {
  if (isStale(err)) return C.conflict;
  const fromApi = typeof err?.status === 'number' || typeof err?.code === 'string'; // a network error's own text is the browser's, not ours
  const server = fromApi && typeof err?.message === 'string' ? err.message.trim().slice(0, CHANGES_LIMITS.ERROR_MAX) : '';
  return server || C.failed;
}

/**
 * "Go back before this": `count` undo calls, one after the other, each with the revision the last answer gave. Stops at the first
 * error, or at an answer that did not move the draft. Returns { draft (the last good answer, or null), done, stopped (the error or null) }.
 */
export async function runGoBack({ undo, rev, count, onStep = () => {} }) {
  let draft = null;
  let done = 0;
  while (done < count) {
    const sent = draft?.rev ?? rev;
    try {
      const next = await undo(sent);
      if (!isObj(next) || next.rev === sent) return { draft, done, stopped: new Error(C.failed) };
      draft = next;
    } catch (error) {
      return { draft, done, stopped: error };
    }
    done += 1;
    onStep(done, count, draft);
  }
  return { draft, done, stopped: null };
}
