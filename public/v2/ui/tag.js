// R4-V2 P3-B1: status tag (sticker). Icon AND word, always: colour is never the only signal.
// F3's look has colours for 10 stage classes. `publishing` and `learned` have none there, so they reuse the nearest one
// (scheduled, live) and keep their own icon, word and data-stage.
import { html } from '../core/dom.js';
import { icon } from './button.js';

export const STAGES = Object.freeze(['idea', 'writing', 'record', 'editing', 'review', 'ready', 'scheduled', 'publishing', 'live', 'learned', 'fix', 'wait']);

const META = Object.freeze({
  idea: ['t-idea', 'bulb', 'Idea'],
  writing: ['t-writing', 'pen', 'Writing'],
  record: ['t-record', 'camera', 'Record'],
  editing: ['t-editing', 'film', 'Editing'],
  review: ['t-review', 'eye', 'Review'],
  ready: ['t-ready', 'send', 'Ready'],
  scheduled: ['t-scheduled', 'clock', 'Scheduled'],
  publishing: ['t-scheduled', 'send', 'Publishing'],
  live: ['t-live', 'check', 'Live'],
  learned: ['t-live', 'chart', 'Learned'],
  fix: ['t-fix', 'x', 'Needs fix'],
  wait: ['t-wait', 'pause', 'Waiting'],
});

/** The word a stage is shown with. */
export const stageWord = (stage) => META[stage]?.[2] ?? null;

/** tag({ stage }) -> <span class="tag t-review" data-stage="review">[icon] Review</span> */
export function tag({ stage } = {}) {
  const meta = META[stage];
  if (!meta) throw new TypeError(`tag: unknown stage "${String(stage)}"`);
  const [cls, glyph, word] = meta;
  return html`<span class="tag ${cls}" data-stage="${stage}">${icon(glyph)}${word}</span>`;
}
