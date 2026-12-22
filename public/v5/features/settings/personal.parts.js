// App v5 (UI3 Settings slice C2, personalization): the small pieces the Personalization markup is made of (a button, a message, a question, the line of a
// part that could not be read). Pure: values in, markup out (core/html.js escapes every value). Nothing here carries a style attribute (the CSP blocks it).
// Its own attribute names (data-per, data-fid) keep it apart from the Accounts and Keys parts that share the page.
import { html } from '../../core/html.js';
import { personal as P } from '../../strings/en.personal.js';
import { flag } from './accounts.parts.js';

export { chip } from './accounts.parts.js';

/**
 * A button of this group. `act` is what the page does with a press (data-per), `fid` finds it again after the part is drawn again (focus). A control that
 * cannot be used now is aria-disabled (it can still be reached) and says why in words nearby.
 */
export function button({ act, fid, label, primary = false, small = false, locked = false, busy = false, extra = '' }) {
  return html`<button type="button" class="btn${small ? ' sm' : ''}${primary ? ' k' : ''}" data-per="${act}" data-fid="${fid}"${extra}${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy)}>${label}</button>`;
}

// Every Try again / Reload page has a focus name of its own (kind, then where it sits): two of them never share one.
const retryButton = (fid) => html`<button type="button" class="btn sm" data-per="retry" data-fid="retry:${fid}">${P.retry}</button>`;
const reloadButton = (fid) => html`<button type="button" class="btn sm" data-per="reload" data-fid="reload:${fid}">${P.reload}</button>`;

/** A line of what happened. An error is an alert; Try again only where trying again (reading again) can help, Reload page for a page that is out of date. */
export const messageView = (m, scope) => (m && m.scope === scope
  ? html`<p class="acc-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}" data-kind="${m.kind}">${m.text}${m.retry ? html` ${retryButton(`msg-${scope}`)}` : m.reload ? html` ${reloadButton(`msg-${scope}`)}` : ''}</p>` : '');

/** The line for a part that is being read or could not be read (a stale page gets Reload page, anything else Try again). */
export function partLine(part, { id }) {
  if (part.status === 'failed') {
    const button2 = part.kind === 'stale' ? reloadButton(`part-${id}`) : retryButton(`part-${id}`);
    return html`<p class="acc-state" role="alert"><span>${P.readFailed}</span> ${button2}</p>`;
  }
  return html`<p class="acc-state" role="status">${P.loading}</p>`;
}

/**
 * The question: Cancel is first (the page starts focus there), then the one button that does it. `part` ('ref' or 'photo') names its ids and its focus names,
 * so the two parts can never share one.
 */
export function confirmView({ kind, part, title, body, confirmLabel }) {
  return html`<div class="confirm acc-confirm" role="alertdialog" aria-labelledby="per-cf-t-${part}" aria-describedby="per-cf-d-${part}" data-per-confirm="${kind}"><b id="per-cf-t-${part}">${title}</b><p id="per-cf-d-${part}">${body}</p><div class="acts"><button type="button" class="btn sm" data-per="cancel" data-fid="cancel:${part}">${P.cancel}</button><button type="button" class="btn sm k" data-per="confirm" data-fid="confirm:${part}">${confirmLabel}</button></div></div>`;
}
