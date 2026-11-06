// R4-V2 P3-B1: count badge. Hidden at 0 and when the number is unknown. The number is text; aria-label says it in words.
import { html, raw } from '../core/dom.js';

const TONES = Object.freeze({ you: ' c-you', bad: ' c-bad', neutral: '' });
const MAX_SHOWN = 99;

/** count({ n, tone: 'you'|'bad'|'neutral', label }) -> '' or <span class="count c-you" role="img" aria-label="...">3</span> */
export function count({ n, tone = 'neutral', label } = {}) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return raw('');
  const shown = n > MAX_SHOWN ? `${MAX_SHOWN}+` : String(n);
  return html`<span class="count${raw(TONES[tone] ?? '')}" role="img" aria-label="${label ?? String(n)}">${shown}</span>`;
}
