// App v5: every AI decision uses this one note: the black AI PICK tag, one reason, and Undo (DESIGN.md 0b point 7).
// Display only in this PR: Undo is a button carrying the pick's id; the screen that shows it wires the handler.
import { html } from '../core/html.js';
import { icon } from './icons.js';
import { STRINGS } from '../strings/en.js';

/** { reason, undoId?, busy? } -> the note. No undoId, no Undo button. busy: a change is on its way (aria-disabled, keeps focus). */
export const aiPick = ({ reason, undoId = null, busy = false }) => html`<div class="pick"><span class="k">${STRINGS.aiPick.tag}</span><span>${reason}</span>${undoId ? html`<button type="button" class="u" data-undo="${undoId}"${busy ? html` aria-disabled="true"` : ''}>${icon('undo', { small: true })}${STRINGS.aiPick.undo}</button>` : ''}</div>`;
