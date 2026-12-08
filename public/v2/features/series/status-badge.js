// The status of one step of an episode, in plain words.
import { STRINGS } from '../../strings/en.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const statusBadge = (s) => `<span class="se-step-badge se-step-badge--${esc(s)}">${esc(STRINGS.series.fromScript.status[s] ?? s)}</span>`;

/** A step that waits and shows its main button waits for him. */
export const stepState = (status, body) => (status === 'waiting' && body.includes('btn-primary') ? 'turn' : status);
