// R5 P4: what the AI Edit chat's own understanding (edit-chat.js rules, edit-chat-takes.js) means as EDITOR COMMANDS for the draft.
// Pure: a scene and an op in, a command (or a plain sentence) out; no database, no clock, no queue. Every op uses a command kind the
// editor already had, except "only your face on a point that has a page or card", which needs scene.look (edit-project.js).
//   show full  -> scene.layout cutaway      show half -> scene.layout split      face -> scene.layout face (no card) or scene.look (a card)
//   pace       -> pace.set                  pauses    -> pauses.set              line  -> line.decision
// "redo" and the AI's own new cards (op "scene") need a page captured or a card made: they are not built here (edit-chat-draft.js says so).
import { withTakesOps } from './edit-chat-takes.js';
import { pauseScalesOf } from './story-plan.js';

const SHOWN = Object.freeze({ full: 'full screen', half: 'on half the screen' });
const LAYOUT = Object.freeze({ full: 'cutaway', half: 'split' });

/** Where a point plays now, the way the storyboard's buttons name it: 'face', 'half' or 'full'. */
export const showOf = (scene) => (scene.shot === 'cutaway' ? 'full' : scene.layout === 'split' ? 'half' : 'face');

/**
 * One layout op ({ op: 'show', sceneId, show: 'half' | 'full' } or { op: 'face', sceneId }) on its point `scene` (number `n`):
 * { command, why } to put in the draft, { same } when the point is already so, or { error } in the words the old chat used.
 */
export function layoutStep(op, scene, n) {
  if (op.op === 'face') {
    if (scene.broll) return { command: { type: 'scene.look', sceneId: scene.id, show: 'face' }, why: `Point ${n} shows only your face` };
    return showOf(scene) === 'face' ? { same: `Point ${n} already shows only your face.` } : { command: { type: 'scene.layout', sceneId: scene.id, layout: 'face' }, why: `Point ${n} shows only your face` };
  }
  if (!['page', 'motion'].includes(scene.broll?.kind)) return { error: `point ${n} shows your face: choose a page or a card for it first` };
  if (showOf(scene) === op.show) return { same: `Point ${n} is already shown ${SHOWN[op.show]}.` };
  return { command: { type: 'scene.layout', sceneId: scene.id, layout: LAYOUT[op.show] }, why: `Point ${n} shown ${SHOWN[op.show]}` };
}

/**
 * The commands for the take ops of a request (pace, pauses, lines), made so the video ends with the pace, the pauses over his face and
 * over B-roll, and the lines the version path (withTakesOps) gives: pauses.set carries each layout's EFFECTIVE scale ("all" moves both).
 * `plan` is the draft's take plan, `settings` the app's (the base pace and pauses a plan without its own falls back to).
 */
export function takesCommands(ops, plan, settings) {
  const after = withTakesOps(plan, ops.filter((o) => o.op !== 'line'));
  const was = pauseScalesOf(plan, settings);
  const now = pauseScalesOf(after, settings);
  const pauses = Object.fromEntries(['face', 'broll'].filter((layout) => now[layout] !== was[layout]).map((layout) => [layout, now[layout]]));
  return [
    ...(after.speed !== plan.speed ? [{ type: 'pace.set', speed: after.speed }] : []),
    ...(Object.keys(pauses).length ? [{ type: 'pauses.set', ...pauses }] : []),
    ...ops.filter((o) => o.op === 'line').flatMap((o) => o.lineIds.map((lineId) => ({ type: 'line.decision', lineId, decision: o.decision }))),
  ];
}
