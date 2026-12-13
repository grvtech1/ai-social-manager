// App v5 phase 1: "Speed of this part" in the panel on the right. Pure. Four visible buttons (never behind a menu):
// 1.15x, 1.2x, 1.25x and Normal; the current one is pressed.
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { SPEEDS } from './speed.model.js';

const E = STRINGS.edit;

const speedButton = (key, label, on) => html`<button type="button" data-speed="${key}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>`;

/** { current: one of SPEEDS, or null (Normal) } -> the section. */
export function speedView({ current }) {
  const buttons = [...SPEEDS.map((s) => speedButton(String(s), fmt(E.speedX, { x: s }), current === s)), speedButton('normal', E.speedNormal, current === null)];
  return html`<div class="spd"><h3 class="sh">${E.speedTitle}</h3><div class="seg" role="group" aria-label="${E.speedTitle}">${buttons}</div><p class="note">${E.speedNote}</p></div>`;
}
