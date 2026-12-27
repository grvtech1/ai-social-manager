// App v5 (UI3 Settings slice C3): the small pieces the Operations markup is made of (a button, a chip, a row, a message, a confirm, the
// line for a card that is being read or could not be read). Pure: values in, markup out (core/html.js escapes every value, whatever the app reported).
// Nothing here carries a style attribute (the CSP blocks it). A state is always a word first (a chip says it), never colour alone.
import { html, raw } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { plural, fill } from './ops.text.model.js';
import { jobName } from './ops.stop.model.js';

export const flag = (name, on) => (on ? raw(` ${name}`) : '');

/**
 * A button of this group. `act` is what the page does with a press (data-ops): open (the details), look (read everything again), act (a change: data-kind and data-key name it), log, cancel,
 * confirm, retry, reload, close-log. `fid` finds it again after the card is drawn again (focus). A control that cannot be used now is aria-disabled (it
 * can still be reached); a change that was refused for a phone is not drawn at all (the card says "Do this on the laptop" instead).
 */
export function button({ act, fid, label, kind = null, key = null, part, primary = false, small = true, locked = false, busy = false, aria = null, extra = '' }) {
  const names = kind ? html` data-kind="${kind}"` : '';
  const keyed = key === null || key === undefined ? '' : html` data-key="${key}"`;
  const name = aria ? html` aria-label="${aria}"` : '';
  return html`<button type="button" class="btn${small ? ' sm' : ''}${primary ? ' k' : ''}" data-ops="${act}" data-part="${part}" data-fid="${fid}"${names}${keyed}${name}${extra}${flag('aria-disabled="true"', locked)}${flag('aria-busy="true"', busy)}>${label}</button>`;
}

export const chip = (tone, word) => html`<span class="chip" data-tone="${tone}">${word}</span>`;

/** One row of a list: a title (with an optional chip), then labelled values, then the buttons that belong to it. Values are text; a missing one says so. */
/** A job's plain name with the program name small beside it; only the program name for a type that has no name. */
export const jobTitle = (type) => (jobName(type) === type ? type : html`${jobName(type)} <code class="ops-code">${type}</code>`);

export function rowView({ title, chip: sign = '', fields = [], actions = '', tone = null }) {
  const values = fields.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`);
  return html`<li class="ops-row"${tone ? html` data-tone="${tone}"` : ''}><div class="ops-row-head"><strong class="ops-name">${title}</strong>${sign}</div><dl class="ops-fields">${values}</dl>${actions ? html`<div class="ops-act">${actions}</div>` : ''}</li>`;
}

export const listView = (label, rows) => html`<ul class="ops-rows" aria-label="${label}">${rows}</ul>`;

/** "Showing 50 of 120. The newest are first." when the list is longer than what is drawn. */
export const moreLine = (shown, total) => (total > shown ? html`<p class="set-hint">${fill(S.shown, { shown, total })}</p>` : '');

/** "2 entries could not be read and are left out." when a row of the app's answer was damaged. */
export const unreadableLine = (n) => (n > 0 ? html`<p class="set-hint">${plural(n, S.unreadable)}</p>` : '');

/**
 * One row of the page: what it is called, what it does, the truth about it now, and its one button (outline: nothing here is the next step). Under the row
 * comes `said` (the question that is open, or what came of the last press), then the details. They open with one line that says what is inside, and stay in
 * the page while they are closed, so that a link can open them.
 */
export function partRow(part, { does = '', line = '', action = '', said = '', body = '', ctx = {} }) {
  const open = (ctx.picks?.open ?? []).includes(part);
  const fold = body ? html`<button type="button" class="ops-open" data-ops="open" data-part="${part}" data-fid="open:${part}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="ops-b-${part}">${S.open[part]}</button>` : '';
  return html`<div class="ops-item"><div class="ops-what"><h4 id="ops-h-${part}">${S.parts[part]}</h4>${does ? html`<p class="ops-does">${does}</p>` : ''}${line}</div>${action ? html`<div class="ops-act">${action}</div>` : ''}</div>${said}${fold}${body ? html`<div class="ops-body" id="ops-b-${part}"${flag('hidden', !open)}>${body}</div>` : ''}`;
}

/** The status line of a card: one plain sentence, read out when it changes. */
export const lineView = (part, text) => html`<p class="ops-line" id="ops-line-${part}" role="status">${text}</p>`;

/** A card that is being read, or could not be read (Try again for a read that can be tried again, Reload page for a page that is out of date). */
export function stateLine(part, source) {
  if (source.status === 'failed') {
    const again = source.kind === 'stale'
      ? button({ act: 'reload', fid: `reload:${part}`, label: S.reload, part })
      : button({ act: 'retry', fid: `retry:${part}`, label: S.retry, part });
    return html`<p class="ops-state" role="alert"><span>${source.kind === 'stale' ? S.errors.stale : S.readFailed}</span> ${again}</p>`;
  }
  return html`<p class="ops-state" role="status">${S.loading}</p>`;
}

/** A line of what happened. An error is an alert; Try again only where reading again can help; Reload page for a page that is out of date. */
export function messageView(m, part) {
  if (!m) return '';
  const again = m.retry ? button({ act: 'retry', fid: `msg-retry:${part}`, label: S.retry, part }) : m.reload ? button({ act: 'reload', fid: `msg-reload:${part}`, label: S.reload, part }) : '';
  return html`<p class="ops-msg" role="${m.tone === 'error' ? 'alert' : 'status'}" data-tone="${m.tone}" data-kind="${m.kind}">${m.text}${again ? html` ${again}` : ''}</p>`;
}

/** The confirm: Cancel is first (the page starts focus there), then the one button that does it. Its ids carry the card's name, so no two share one. */
export function confirmView(confirm) {
  const w = confirm?.words;
  if (!w) return '';
  const part = confirm.part;
  return html`<div class="confirm ops-confirm" role="alertdialog" aria-labelledby="ops-cf-${part}-t" aria-describedby="ops-cf-${part}-d" data-ops-confirm="${confirm.kind}"><b id="ops-cf-${part}-t">${w.title}</b><div id="ops-cf-${part}-d"><p><strong>${S.scopeLabel}:</strong> ${w.scope}</p><p><strong>${S.effectLabel}:</strong> ${w.effect}</p></div><div class="acts">${button({ act: 'cancel', fid: `cancel:${part}`, label: w.cancelLabel, part })}${button({ act: 'confirm', fid: `confirm:${part}`, label: w.confirmLabel, part, primary: true })}</div></div>`;
}

/** The question or the answer of a card, one after the other: what stands right under its row. */
export const saidOf = (state, part) => html`${messageView(state.notes[part], part)}${state.confirm?.part === part ? confirmView(state.confirm) : ''}`;
