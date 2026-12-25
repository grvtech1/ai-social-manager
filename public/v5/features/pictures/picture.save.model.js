// UI3 step 9 (S4): what the autosave says in words, true at every moment, and why Approve waits. Pure: the saver's state in, words out.
import { fmt } from '../../strings/en.js';
import { PIC } from '../../strings/en.pictures.js';

const S = PIC.edit.status;
const QUIET = Object.freeze({ text: '', kind: 'quiet', action: null, alert: false });

/** @returns {{ text: string, kind: 'quiet'|'busy'|'ok'|'bad', action: null|{ key: 'retry', label: string }, alert: boolean }} */
export function statusOf(state) {
  switch (state.phase) {
    case 'waiting': return { text: S.waiting, kind: 'quiet', action: null, alert: false };
    case 'saving': return { text: S.saving, kind: 'busy', action: null, alert: false };
    case 'checking': return { text: S.checking, kind: 'busy', action: null, alert: false };
    case 'saved': return { text: S.saved, kind: 'ok', action: null, alert: false };
    case 'drawing': return { text: S.drawing, kind: 'busy', action: null, alert: false };
    case 'conflict': return { text: S.conflict, kind: 'bad', action: null, alert: true };
    case 'failed': if (state.refused && state.refusal) return { text: fmt(S.refused, { why: state.refusal.text }), kind: 'bad', action: null, alert: true };
      return state.unknown
      ? { text: S.failedUnknown, kind: 'bad', action: { key: 'retry', label: S.retryCheck }, alert: true }
      : { text: fmt(S.failed, { why: state.error }), kind: 'bad', action: { key: 'retry', label: S.retry }, alert: true };
    default: return QUIET;
  }
}

/** Why Approve must wait, or '' when it need not: text that is not saved, pictures being drawn, a conflict not answered. */
export function approveBlock(state, unsaved, refusal = null) {
  if (state.phase === 'conflict') return PIC.edit.approveConflict;
  if (state.phase === 'drawing') return PIC.edit.approveDrawing;
  if (state.phase === 'failed') return state.refused && refusal ? fmt(PIC.edit.approveRefused, { why: refusal.text }) : PIC.edit.approveFailed;
  return unsaved ? PIC.edit.approveUnsaved : '';
}
