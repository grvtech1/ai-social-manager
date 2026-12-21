// App v5 (UI3 Settings slice C1): the small pieces the Accounts markup is made of (a button, a chip, a message, a confirm, the line for a part that
// could not be read). Pure: values in, markup out (core/html.js escapes every value). Nothing here carries a style attribute (the CSP blocks it).
import { html, raw } from '../../core/html.js';
import { accounts as S } from '../../strings/en.accounts.js';

export const flag = (name, on) => (on ? raw(` ${name}`) : '');

/**
 * A button of this group. `act` is what the page does with a press (data-acc), `fid` finds it again after the part is drawn again (focus), `extra`
 * is more data attributes. A control that cannot be used now is aria-disabled (it can still be reached) and its reason is beside it.
 */
export function button({ act, fid, label, primary = false, small = false, locked = false, busy = false, why = null, whyId = null, extra = '' }) {
  const described = whyId && why ? html` aria-describedby="${whyId}"` : '';
  return html`<button type="button" class="btn${small ? ' sm' : ''}${primary ? ' k' : ''}" data-acc="${act}" data-fid="${fid}"${extra}${described}${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy)}>${label}</button>`;
}

export const reasonLine = (id, why) => (why ? html`<span class="set-hint" id="${id}">${why}</span>` : '');

export const chip = (tone, word) => html`<span class="chip" data-tone="${tone}">${word}</span>`;

// Every Try again / Reload page has a focus name of its own (kind, then where it sits): two of them in one region, or in two regions, never share one.
const retryButton = (fid) => html`<button type="button" class="btn sm" data-acc="retry" data-fid="retry:${fid}">${S.retry}</button>`;
const reloadButton = (fid) => html`<button type="button" class="btn sm" data-acc="reload" data-fid="reload:${fid}">${S.reload}</button>`;

/** A line of what happened. An error is an alert; Try again only where trying again can help, Reload page for a page that is out of date. */
export const messageView = (m, scope) => (m && m.scope === scope
  ? html`<p class="acc-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}" data-kind="${m.kind}">${m.text}${m.retry ? html` ${retryButton(`msg-${scope}`)}` : m.reload ? html` ${reloadButton(`msg-${scope}`)}` : ''}</p>` : '');

/** The line for a part that is being read, could not be read, or is not shown on a phone. `id` names the part (it keeps the focus names of two lines apart). */
export function partLine(section, { words = S.sectionFailed, id = 'part' } = {}) {
  if (section.status === 'failed') return html`<p class="acc-state" role="alert"><span>${words}</span> ${section.kind === 'stale' ? reloadButton(`part-${id}`) : retryButton(`part-${id}`)}</p>`;
  return html`<p class="acc-state" role="status">${S.loading}</p>`;
}

/**
 * The confirm: Cancel is first (the page starts focus there), then the one button that does it. `body` may carry markup (a list of what goes).
 * `part` prefixes its ids (acc for the accounts, key for the keys): the two parts can each have a question open, and an id is never used twice.
 */
export function confirmView({ kind, title, body, confirmLabel, danger = true, part = 'acc' }) {
  return html`<div class="confirm acc-confirm" role="alertdialog" aria-labelledby="${part}-cf-t" aria-describedby="${part}-cf-d" data-acc-confirm="${kind}"><b id="${part}-cf-t">${title}</b><div id="${part}-cf-d">${body}</div><div class="acts"><button type="button" class="btn sm" data-acc="cancel" data-fid="cancel">${S.cancel}</button><button type="button" class="btn sm${danger ? ' k' : ''}" data-acc="confirm" data-fid="confirm">${confirmLabel}</button></div></div>`;
}

/** A heading with its chip (the state in words, never by colour alone). */
export const headView = (id, title, chipView) => html`<div class="acc-head"><h3 id="acc-h-${id}">${title}</h3>${chipView}</div>`;
