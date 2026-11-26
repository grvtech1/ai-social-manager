// R4-V2 P3-B1: status box on a video page: one tag, one sentence, one button. The left edge colour is data-tone
// (accent, wait, app, done, fix); the tag and the sentence say the same thing in words.
import { html } from '../core/dom.js';
import { button } from './button.js';
import { tag } from './tag.js';

const APP_STAGES = Object.freeze(['writing', 'editing', 'publishing']);
const DONE_STAGES = Object.freeze(['scheduled', 'live', 'learned']);

function toneOf(stage, overlay) {
  if (overlay === 'fix' || overlay === 'wait') return overlay;
  if (APP_STAGES.includes(stage)) return 'app';
  if (DONE_STAGES.includes(stage)) return 'done';
  return 'accent';
}

/** statusBox({ stage, overlay?: 'fix'|'wait', line, sub, primary?: button props, secondary?: button props (a second way out, under the first) }) */
export function statusBox({ stage, overlay, line, sub, summary, note, reason, primary, secondary } = {}) {
  const shown = overlay === 'fix' || overlay === 'wait' ? overlay : stage;
  return html`<div class="statusbox" data-tone="${toneOf(stage, overlay)}"><div>${tag({ stage: shown })}${note ? html`<p class="status-note">${note}</p>` : ''}<p class="status-line">${line}</p>${sub ? html`<p class="status-sub">${sub}</p>` : ''}${summary ? html`<p class="status-sub">${summary}</p>` : ''}</div>${primary ? button({ variant: 'neo', ...primary }) : ''}${secondary ? button({ variant: 'quiet', ...secondary }) : ''}${reason}</div>`;
}
