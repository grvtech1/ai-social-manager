// The one real "the AI changed the hook" event: pickPassingHook swapped the writer's warning hook for a sibling that passes
// (src/scripting/hooks.js). Recorded with the exact hooks before and after, so Undo can switch back.
import { recordPick } from './store.js';

/**
 * `pkg` = the package the script was stored with (the swap already applied), `swap` = { from, to, warned } or null.
 * Writes one 'hook' pick and returns it; no swap -> no row, null. Call it after the version is stored.
 */
export function recordHookPick(db, { contentId, versionId, pkg, swap }) {
  if (!swap) return null;
  const hookAt = (i) => ({ index: i, text: String(pkg.hooks?.[i]?.text ?? '') });
  return recordPick(db, {
    contentId,
    versionId,
    kind: 'hook',
    target: 'hook',
    before: hookAt(swap.from),
    after: hookAt(swap.to),
    reason: reasonOf(pkg.hooks?.[swap.to]?.rationale),
  });
}

const SENTENCE = 'The AI chose a hook that passes the hook checks.';
const REASON_MAX = 200;

/** What the screen shows: one plain sentence and the chosen hook's own short reason, cut at 200 characters. (The technical note stays in the version's hookRationale.) */
function reasonOf(rationale) {
  const own = typeof rationale === 'string' ? rationale.trim() : '';
  return [...(own ? `${SENTENCE} ${own}` : SENTENCE)].slice(0, REASON_MAX).join('');
}
