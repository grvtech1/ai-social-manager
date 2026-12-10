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
    reason: String(pkg.hookRationale || `The app picked hook ${swap.to + 1}: it passes the hook checks hook ${swap.from + 1} warned on.`),
  });
}
