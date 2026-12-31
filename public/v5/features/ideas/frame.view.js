// App v5 Ideas: the head of the screen (title, what the research is doing, look again) and the index tabs that switch its views. Pure.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { timeText } from '../../core/clock.js';
import { IDEAS as W } from '../../strings/en.ideas.js';
import { viewHref, whenText } from './words.js';

export const TABS = Object.freeze(['today', 'later', 'drafts', 'trending', 'channels', 'topics', 'sources']);
export const viewOf = (params) => (TABS.includes(params?.view) ? params.view : 'today');

/** '6:30 pm' on this computer's clock. */
const clockAt = (at) => {
  const d = new Date(at);
  return timeText([d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':'));
};

const researchLine = (research, now) => {
  const R = W.research;
  const state = research?.state;
  if (!state) return '';
  if (state === 'never') return R.never;
  if (state === 'unread') return R.unread;
  if (state === 'running') return R.running;
  const when = whenText(research.at, now);
  const why = research.why ? `${research.why}.` : '';
  if (state === 'failed') return fmt(R.failed, { when, why });
  if (state === 'waiting') {
    return Date.parse(research.retryAt) > now ? fmt(R.waiting, { when, why, time: clockAt(research.retryAt) }) : fmt(R.waitingNow, { when, why });
  }
  const line = research.found ? fmt(R.found, { when, n: research.found }) : fmt(R.last, { when });
  const bad = research.failed === 1 ? R.oneSource : research.failed > 1 ? fmt(R.someSources, { n: research.failed }) : '';
  return bad ? `${line} ${bad}` : line;
};

/** A view whose list could not be read: its name stays, what happened, and Try again. `act`: 'reread' (the tab's own list) or 'retry' (the board's). */
export function unreadList(head, err, act = 'reread') {
  const offline = err?.code === 'offline' || err?.code === 'timeout';
  return html`<section class="id-list" aria-labelledby="view-h"><h2 id="view-h">${head}</h2>
<p class="cut-error" role="alert">${offline ? W.offline : fmt(W.listFailed, { why: `${err?.message ?? err}`.replace(/\.?$/, '.') })}</p>
<p><button type="button" class="btn k" data-act="${act}" data-focus="${act}">${W.retry}</button></p></section>`;
}

/** `busy` = the press is on its way; `say` = a line that replaces the research line for a moment (a press that failed). */
export function headView({ research = null, busy = false, say = '', worked = null } = {}, now = Date.now()) {
  const off = busy || research?.state === 'running';
  return html`<div class="id-head"><div class="id-title"><h1 class="id-h1">${W.title}</h1><p class="id-research${research?.state === 'failed' ? ' bad' : ''}" role="status">${say || researchLine(research, now)}</p></div>${workedView(worked)}
<button type="button" class="btn" data-act="research" data-focus="research"${off ? html` aria-busy="true" aria-disabled="true"` : ''}>${W.findStories}</button></div>`;
}

/** `counts` = { later: n, drafts: n }: shown on a tab only when there is something in it. */
export function tabsView(open, counts = {}) {
  return html`<nav class="id-tabs" aria-label="${W.tabsLabel}"><div class="id-tabs-row">${TABS.map((t) => html`<a href="${viewHref(t)}" data-focus="tab:${t}"${t === open ? html` aria-current="page"` : ''}>${W.tabs[t]}${counts[t] > 0 ? html` <span class="id-n">${counts[t]}</span>` : ''}</a>`)}</div></nav>`;
}

/** What his own numbers hold up (worked.model.js): one quiet line with the way to them, or nothing at all. */
export const workedView = (line) => (line ? html`<p class="id-worked">${line.text} <a class="link" href="#/learned/ask/${line.key}" data-focus="worked">${W.worked.link}</a></p>` : '');
