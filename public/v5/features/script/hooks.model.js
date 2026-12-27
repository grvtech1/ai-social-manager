// App v5 P1B (PR B4): the hooks panel's rules. Pure and immutable. A hook has no score number yet (the script has 3 hooks and 4 checks),
// so a card shows "N of M checks". Choosing another hook is a new version: it takes the OK away (src/web/api-hooks.js).
import { STRINGS, fmt } from '../../strings/en.js';
import { checksText } from '../home/home.model.js';
import { HOOK_ADVICE as A } from '../../strings/en.hook-advice.js';

const H = STRINGS.script.hooks;
const NO_EVIDENCE_ACTION = 'capture_evidence';

// A hook that is not supported is blamed on the source only when a figure in it has no source; an older server says nothing: treated so.
const FIGURE = 'figure_unsupported';
const unsupportedBy = (h) => (h.supported === false ? h.why ?? FIGURE : null);
const inUse = (state, index) => state.hooks.some((h) => h.index === index && h.chosen);

/** Picking this hook asks first: any hook but the one in use, while the video is approved. */
export const needsOk = (state, index) => state.approval.approved && !inUse(state, index);

/**
 * Undo of an AI hook pick is a hook change on the server too (a new version, the OK taken back, a render queued), unlike a look Undo.
 * So it asks first on an approved video, with the same strip (hooksView: hookStep 'undo').
 */
export const hookUndoNeedsOk = (state) => Boolean(state.approval.approved && state.hookPick?.undoId);

/**
 * The AI PICK mark and the check counts can disagree: the writer chose by judgment, the checks are the app's own rules. Then one
 * line says which hook to take and why. { take: the index to take, or null to keep the pick; text } — null when the pick is not
 * beaten, when he chose the hook himself (no AI PICK), when there are no numbers to compare, or when neither it nor a better one
 * is supported (the cards say what is missing).
 */
export function hookAdvice(state) {
  const pick = state.hooks.find((h) => h.chosen);
  if (!pick || pick.checksPassed === null || !hookNote(state)) return null;
  const more = state.hooks.filter((h) => h.checksPassed > pick.checksPassed);
  if (!more.length) return null;
  const good = [...more].sort((a, b) => b.checksPassed - a.checksPassed).find((h) => h.supported !== false) ?? null;
  if (!good && pick.supported === false) return null;
  const keep = more.every((h) => unsupportedBy(h) === 'no_answer') ? A.keep : A.keepOther;
  const list = (pick.misses ?? []).map((id) => A.miss[id]).filter(Boolean).join(', ');
  const words = { a: pick.checksPassed, t: pick.checksTotal, misses: list ? fmt(A.misses, { list }) : '', b: good?.checksPassed };
  return Object.freeze({ take: good ? good.index : null, text: fmt(good ? A.take : keep, words) });
}

/**
 * The 3 cards: the words, the one reason line, "N of M checks", whether it is the one in use (`on`) and whether picking it asks first.
 * answersIt: the one in use is answered by the script while another card is not, which is why it can be the pick with fewer checks.
 * The one in use leaves out a reason the AI PICK note above the cards already says.
 */
export function hookCards(state) {
  const someUnanswered = state.hooks.some((h) => unsupportedBy(h) === 'no_answer');
  const take = hookAdvice(state)?.take ?? null;
  return Object.freeze(state.hooks.map((h) => Object.freeze({
    index: h.index,
    take: h.index === take,
    text: h.text,
    why: h.chosen && h.rationale === state.hookPick?.reason ? '' : h.rationale,
    answersIt: Boolean(h.chosen && h.supported !== false && someUnanswered),
    checks: checksText(h.checksPassed, h.checksTotal),
    on: h.chosen,
    overTime: h.overTime,
    overTimeText: h.overTime ? H.overTime : '',
    asks: needsOk(state, h.index),
    answer: h.answer ?? '',
    supported: h.supported !== false,
    nextAction: unsupportedBy(h) === FIGURE ? NO_EVIDENCE_ACTION : null,
    unsupportedText: { no_answer: H.noAnswer, [FIGURE]: H.unsupported }[unsupportedBy(h)] ?? '',
  })));
}
/**
 * When no hook is supported: what to do next and a plain line. "Add the source" only when a figure has no source; when no line
 * answers any hook the step is to write such a line or pick another hook (action null). Null while one is supported, or when the server did not say.
 */
export function hookNext(state) {
  const none = state.hooks.length > 0 && state.hooks.every((h) => h.supported === false);
  if (!none) return null;
  return state.hooks.some((h) => unsupportedBy(h) === FIGURE)
    ? Object.freeze({ action: NO_EVIDENCE_ACTION, line: H.noEvidence })
    : Object.freeze({ action: null, line: H.noAnswerNext });
}

/** The AI PICK note: its reason, and an Undo only when the server gave an id (the AI changed a hook to go back from). No reason: no note. */
export function hookNote(state) {
  const pick = state.hookPick;
  return pick && pick.reason ? Object.freeze({ reason: pick.reason, undoId: pick.undoId }) : null;
}

/** The "needs a new OK" strip, or null when nothing would be taken away. */
export function hookConfirm(state) {
  if (!state.approval.approved) return null;
  return Object.freeze({
    title: H.warn,
    why: `${H.warnWhy}${state.approval.scheduled ? H.warnScheduled : ''}`,
    yes: H.confirm,
    no: H.cancel,
  });
}

/** What the screen says after POST hooks/choose answers { unchanged, approvalRevoked, waitingFor }. */
export function hookResult(answer) {
  if (!answer) return H.changed;
  if (answer.unchanged) return H.inUse;
  const revoked = Boolean(answer.approvalRevoked);
  if (answer.waitingFor) return fmt(revoked ? H.heldOk : H.held, { what: answer.waitingFor });
  return revoked ? H.remadeOk : H.remade;
}
