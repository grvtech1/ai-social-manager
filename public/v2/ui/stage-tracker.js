// R4-V2 P3-B1: stage tracker in a video's page head: 8 small frames (done / now / later) and the same thing in words,
// "Stage 5 of 8 · Review" (the frames are decoration; the sentence is the information).
// The 8 steps are the film strip's. `publishing` counts as Scheduled and `learned` as Live; `fix` and `wait` are not
// steps (they sit on top of a step), so they draw nothing.
import { html } from '../core/dom.js';
import { fmt } from './button.js';

const STEPS = Object.freeze([
  ['idea', 'Idea'], ['writing', 'Writing'], ['record', 'Record'], ['editing', 'Editing'],
  ['review', 'Review'], ['ready', 'Ready'], ['scheduled', 'Scheduled'], ['live', 'Live'],
]);
const ALIAS = Object.freeze({ publishing: 'scheduled', learned: 'live' });
const TEXT = Object.freeze({ line: 'Stage {i} of {total} · {stage}' });

/** stageTracker({ stage }) */
export function stageTracker({ stage } = {}) {
  const at = STEPS.findIndex(([key]) => key === (ALIAS[stage] ?? stage));
  if (at < 0) return html``;
  const frames = STEPS.map((_, k) => html`<li class="${k < at ? 'trk-done' : k === at ? 'trk-now' : 'trk-later'}"></li>`);
  return html`<div class="trk"><div class="film" aria-hidden="true"><ol>${frames}</ol></div><p class="mono">${fmt(TEXT.line, { i: at + 1, total: STEPS.length, stage: STEPS[at][1] })}</p></div>`;
}
