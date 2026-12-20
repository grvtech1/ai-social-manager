// App v5 P1B (PR B4): the hooks panel's rules. Pure and immutable. A hook has no score number yet (the script has 3 hooks and 4 checks),
// so a card shows "N of M checks". Choosing another hook is a new version: it takes the OK away (src/web/api-hooks.js).
import { STRINGS, fmt } from '../../strings/en.js';
import { checksText } from '../home/home.model.js';

const H = STRINGS.script.hooks;
const NO_EVIDENCE_ACTION = 'capture_evidence';

const inUse = (state, index) => state.hooks.some((h) => h.index === index && h.chosen);

/** Picking this hook asks first: any hook but the one in use, while the video is approved. */
export const needsOk = (state, index) => state.approval.approved && !inUse(state, index);

/**
 * Undo of an AI hook pick is a hook change on the server too (a new version, the OK taken back, a render queued), unlike a look Undo.
 * So it asks first on an approved video, with the same strip (hooksView: hookStep 'undo').
 */
export const hookUndoNeedsOk = (state) => Boolean(state.approval.approved && state.hookPick?.undoId);

/** The 3 cards: the words, the one reason line, "N of M checks", whether it is the one in use (`on`) and whether picking it asks first. */
export function hookCards(state) {
  return Object.freeze(state.hooks.map((h) => Object.freeze({
    index: h.index,
    text: h.text,
    why: h.rationale,
    checks: checksText(h.checksPassed, h.checksTotal),
    on: h.chosen,
    overTime: h.overTime,
    overTimeText: h.overTime ? H.overTime : '',
    asks: needsOk(state, h.index),
    answer: h.answer ?? '',
    supported: h.supported !== false,
    nextAction: h.supported === false ? NO_EVIDENCE_ACTION : null,
    unsupportedText: h.supported === false ? H.unsupported : '',
  })));
}
/** When no hook has a source line behind it: what to do next and a plain line. Null while one is supported, or when the server did not say. */
export function hookNext(state) {
  const none = state.hooks.length > 0 && state.hooks.every((h) => h.supported === false);
  return none ? Object.freeze({ action: NO_EVIDENCE_ACTION, line: H.noEvidence }) : null;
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
