// The status of one step of an episode, in plain words.
import { STRINGS } from '../../strings/en.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const statusBadge = (s) => `<span class="se-step-badge se-step-badge--${esc(s)}">${esc(STRINGS.series.fromScript.status[s] ?? s)}</span>`;

/** A step that shows its main button waits for him: to start it, or to say its result is right. */
export const stepState = (status, body) => (['waiting', 'done'].includes(status) && body.includes('btn-primary') ? 'turn' : status);
