// UI3 step 8 S1: the status chip in the top row. Pure. `status` = chipOf() from status.model.js; the chip is a live region, so a screen reader
// hears "Saving...", then where his work is. A failure also draws Retry (the route sends the last change again).
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';

const E = STRINGS.edit;
const TEXT = Object.freeze({ saving: E.saving, draft: E.statusDraft, video: E.statusVideo, stale: E.statusStale, failed: E.statusFailed, unsure: E.statusUnsure });

export const statusView = ({ key, retry }) => html`<span class="saved ${key}" role="status" aria-live="polite">${key === 'video' ? icon('check', { small: true }) : ''}${TEXT[key]}${retry ? html`<button type="button" class="btn sm" data-retry>${E.retry}</button>` : ''}</span>`;
