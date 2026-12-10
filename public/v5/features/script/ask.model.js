// App v5 P1B (PR B4): the ask box. What he types goes to POST regenerate {stage:'script', instructions}: a NEW script and a new
// version (the OK is taken back). It is not the editor chat, which only moves layouts and pages.
import { STRINGS, fmt } from '../../strings/en.js';

const A = STRINGS.script.ask;
const MAX = 600; // the server keeps the first 600 letters (src/web/api-content.js regenerate)

export const ASK_CHIPS = A.chips;

/** { ok, text, error }: the words are trimmed; empty or over 600 letters is refused here, before any call. */
export function checkAsk(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return Object.freeze({ ok: false, text: '', error: A.empty });
  if ([...text].length > MAX) return Object.freeze({ ok: false, text, error: fmt(A.tooLong, { max: MAX }) });
  return Object.freeze({ ok: true, text, error: '' });
}

/** The strip shown before the new script is written: what it takes away depends on the OK and on a scheduled post. */
export function askConfirm(state) {
  const { approved, scheduled } = state.approval;
  const why = approved ? `${A.warnOk}${scheduled ? A.warnScheduled : ''}` : A.warnWhy;
  return Object.freeze({ title: A.warn, why, yes: A.confirm, no: A.cancel });
}
