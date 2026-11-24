// What Apply does to the approved effects (moves): the result of the carry rule (src/moves/carry.js), given in ctx.effects.
import { makeItem } from './shared.js';

const KINDS = ['kept', 'moved', 'dropped', 'ambiguous'];

/**
 * One item with how many effects stay where they are (kept), follow their phrase (moved), lost it (dropped) or cannot be
 * placed (ambiguous), every effect listed, `recheck`: the timeline was approved and needs his approval again, and `countsEstimated` (only when true):
 * the counts come from the script, not from a render (the item's own `estimated` is the clock's: a modelled new range).
 * Nothing when the context says nothing about effects.
 */
export function diffEffects(ctx) {
  const effects = ctx.effects;
  if (!effects || (effects.changes.length === 0 && !effects.recheck)) return [];
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, effects.changes.filter((c) => c.kind === kind).length]));
  return [makeItem({ id: 'effects:carry', kind: 'effects', labelKey: 'diff.effects.carry', at: { type: 'whole' }, ...counts, recheck: effects.recheck, ...(effects.estimated ? { countsEstimated: true } : {}), changes: effects.changes })];
}
