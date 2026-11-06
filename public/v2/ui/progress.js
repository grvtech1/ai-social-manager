// R4-V2 P3-B1: progress bar = the native <progress> element, so no style attribute is needed for the width.
// Paused is said in words and in data-state (CSS greys the bar).
import { html } from '../core/dom.js';
import { safeId, fmt } from './button.js';

const TEXT = Object.freeze({ paused: '{label} · Paused' });
let seq = 0;

/** progressBar({ value, max, label, paused?, id? }) */
export function progressBar({ value = 0, max = 100, label, paused = false, id } = {}) {
  const top = Number.isFinite(max) && max > 0 ? max : 100;
  const now = Math.min(top, Math.max(0, Number.isFinite(value) ? value : 0));
  const labelId = id ? `${safeId(id, 'progressBar')}-label` : `progress-${++seq}-label`;
  return html`<div class="progress" data-state="${paused ? 'paused' : 'run'}"><p class="progress-label small" id="${labelId}">${paused ? fmt(TEXT.paused, { label }) : label}</p><progress value="${now}" max="${top}" aria-labelledby="${labelId}"></progress></div>`;
}
