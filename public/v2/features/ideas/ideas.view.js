// R4-V2 P6-B3: Ideas markup. One queue on the left (rows), the open idea on the right (the focus card), ONE primary button (Start video).
// Every text comes from strings/en.js (block `ideas`); a title or a source name from the data is escaped by the html`` door, and a
// Hinglish title carries lang="hi-Latn". No inline style, no handler attribute: the route binds one click listener and one key listener.
import { html } from '../../core/dom.js';
import { attr, button, fmt, plural, safeLang, icon } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { poster } from '../../ui/poster.js';
import { progressBar } from '../../ui/progress.js';
import { empty, error } from '../../ui/state.js';
import { STRINGS } from '../../strings/en.js';
import { windowOf, DROP_REASONS } from './ideas.model.js';
import { researchStrip } from '../../shared/settings-strip.js';

const T = STRINGS.ideas;
const LIST_ROWS = 9;
const POSTER_LOOK = Object.freeze({ news: 'blue', tool: 'pink', howto: 'neo', gadget: 'blue', security: 'pink', other: 'blue' });
const SHORT_MAX = 34;
/** The poster's title: the part before a colon or question mark, cut at a whole word with an ellipsis when it is long (never mid-word). */
function shortTitle(title) {
  const head = String(title).split(/[:?]/)[0].trim();
  if (head.length <= SHORT_MAX) return head;
  const cut = head.slice(0, SHORT_MAX + 1).replace(/\s+\S*$/, '');
  return `${cut || head.slice(0, SHORT_MAX)}…`;
}

export function summaryText(view) {
  if (!view.left) return T.summary.none;
  const count = view.capped ? fmt(T.summary.capped, { n: view.left }) : fmt(T.summary.some[view.left === 1 ? 'one' : 'other'], { n: view.left });
  return `${count} ${T.summary.hint}`;
}

export const headerHtml = (view) => pageHeader({ strip: T.strip, title: T.title, summaryHtml: view ? summaryText(view) : '' });

export function actionsHtml({ hasIdeas, settings = null }) {
  const own = hasIdeas ? html`<button class="btn" type="button" data-action="own">${icon('bulb')}${T.actions.own}</button>` : '';
  const rs = researchStrip(settings);
  // The research rule sits under the buttons as plain text with one short link, so it never competes with them.
  const strip = rs ? html`<p class="pp-strip" data-tone="${rs.tone}">${rs.text} <a class="pp-strip__link" data-strip="research" href="${rs.href}">${rs.link}</a></p>` : '';
  return html`<div class="id-actions">${own}<button class="btn btn-quiet" type="button" data-action="research">${T.actions.research}</button>${button({ variant: 'quiet', label: T.actions.moreTools, href: '#/ideas/tools' })}</div>${strip}`;
}

/** The "N videos are being written" line; empty when it is 0 or unknown. */
export function writingHtml(writing) {
  if (!(writing > 0)) return html`<p class="id-writing" id="id-writing"></p>`;
  return html`<p class="id-writing" id="id-writing">${plural(writing, T.writing)} <a href="#/videos?stage=writing">${T.writing.link}</a></p>`;
}

const kindLabel = (idea) => T.focus.kinds[idea.kind] ?? T.focus.kinds.other;

function row(idea, current) {
  const whyHtml = idea.daily?.why ? html`<span class="id-row-why">${idea.daily.why}</span>` : '';
  // Insight from C7 (free AI, plain text, escaped by html``): shown only under daily why lines
  const insightHtml = idea.daily && idea.insight ? html`<span class="id-row-insight">${idea.insight}</span>` : '';
  return html`<button type="button" class="id-row" data-pick="${idea.id}"${attr('aria-current', idea.id === current ? 'true' : null)}>${poster({ video: { short: shortTitle(idea.title), style: POSTER_LOOK[idea.kind] }, size: 'sm' })}<span class="id-row-body"><span class="id-row-t"${attr('lang', safeLang(idea.lang))}>${idea.title}</span><span class="id-row-s">${kindLabel(idea)} · ${plural(idea.sources, T.focus.sources)}</span>${whyHtml}${insightHtml}</span></button>`;
}

function queueHtml(view) {
  const order = view.open;
  const { start, end } = windowOf(order.map((i) => i.id), view.current?.id, LIST_ROWS);
  const hidden = order.length - (end - start);
  const label = fmt(view.capped ? T.queue.progressLabelCapped : T.queue.progressLabel, { done: view.done, left: view.left });
  const slice = order.slice(start, end);
  // If the window starts at a daily pick, show a small heading for the daily section.
  const dailyHead = start === 0 && slice[0]?.daily ? html`<p class="id-daily-h">${T.daily.heading}</p>` : '';
  return html`<div class="id-queue"><div class="id-prog"><p class="id-prog-t"><span>${fmt(T.queue.progress, { done: view.done })}</span><span>${fmt(view.capped ? T.queue.leftCapped : T.queue.left, { left: view.left })}</span></p>${progressBar({ value: view.done, max: view.total, label })}</div><div class="id-list" role="group" aria-label="${T.queue.label}">${dailyHead}${slice.map((i) => row(i, view.current?.id))}</div>${hidden > 0 ? html`<p class="id-more">${fmt(T.queue.more, { n: hidden })}</p>` : ''}</div>`;
}

function sourcesNote(idea) {
  if (idea.sources >= 3) return '';
  return html`<p class="id-nudge">${idea.sources === 0 ? T.focus.none : fmt(T.focus.few, { n: idea.sources })}</p>`;
}

function sourceLinks(idea) {
  if (!idea.links.length) return '';
  const items = idea.links.map((l) => html`<li><a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.title}</a> <span class="id-pub">${l.publisher}</span></li>`);
  return html`<div class="id-src"><p class="id-eyebrow">${T.focus.sourcesLabel}</p><ul class="id-links">${items}</ul></div>`;
}

function focusHtml(idea) {
  const chips = [html`<span class="id-chip">${kindLabel(idea)}</span>`, html`<span class="id-chip">${plural(idea.sources, T.focus.sources)}</span>`,
    idea.big ? html`<span class="id-chip id-chip-hot">${T.focus.big}</span>` : '', idea.timeSensitive ? html`<span class="id-chip">${T.focus.timeSensitive}</span>` : '',
    ...idea.chips.map((c) => html`<span class="id-chip">${c}</span>`)];
  return html`<article class="id-focus" id="id-focus" aria-labelledby="id-h" data-idea="${idea.id}"><div class="id-focus-body"><div class="id-chips">${chips}</div><h2 class="id-title" id="id-h"${attr('lang', safeLang(idea.lang))}>${idea.title}</h2><p class="id-why">${idea.why}</p>${idea.takeaway ? html`<p class="id-take"><strong>${T.focus.takeaway}:</strong> ${idea.takeaway}</p>` : ''}${sourcesNote(idea)}${sourceLinks(idea)}${idea.links.length ? html`<details class="id-facts" data-facts="${idea.id}"><summary>${T.facts.summary}</summary><div class="id-facts-body"></div></details>` : ''}</div><div class="id-poster" data-scrub-zone>${poster({ video: { title: idea.title, short: shortTitle(idea.title), style: POSTER_LOOK[idea.kind] }, size: 'lg' })}</div><div class="id-act"><button class="btn btn-primary" type="button" data-action="start" aria-keyshortcuts="Enter">${icon('pen')}${T.buttons.start}<kbd class="id-key">Enter</kbd></button><button class="btn" type="button" data-action="later" aria-keyshortcuts="L">${T.buttons.later}<kbd class="id-key">L</kbd></button><button class="btn btn-quiet id-grow" type="button" data-action="drop" aria-keyshortcuts="X">${T.buttons.drop}<kbd class="id-key">X</kbd></button></div></article>`;
}

/**
 * The optional "why drop it?" after a Drop. `reason` = { state: 'ask', title } | { state: 'saved', label } | null (an empty box stays so the route can swap it).
 * Plain visible text and ordinary buttons: nothing blocks, every chip is reachable with Tab (and R moves focus to the first one).
 */
export function reasonHtml(reason) {
  const R = T.reason;
  if (reason?.state === 'saved') return html`<p class="id-reason" id="id-reason">${fmt(R.saved, { reason: reason.label })}</p>`;
  if (reason?.state !== 'ask') return html`<div class="id-reason" id="id-reason" hidden></div>`;
  const chips = DROP_REASONS.map((r) => html`<button class="btn btn-sm" type="button" data-reason="${r.value}">${R.labels[r.key]}</button>`);
  return html`<div class="id-reason" id="id-reason" role="group" aria-labelledby="id-reason-h"><p class="id-reason-h" id="id-reason-h">${fmt(R.title, { title: reason.title })}</p><p class="id-note">${R.hint}</p><div class="id-reason-chips">${chips}<button class="btn btn-quiet btn-sm" type="button" data-action="reason-skip">${R.skip}</button></div></div>`;
}

/** The queue and the open idea, or the empty state when nothing is left. `view` = queueView(q). */
export function triageHtml(view) {
  if (!view.current) return empty({ title: T.empty.title, body: T.empty.body, action: { label: T.actions.own, variant: 'primary', action: 'own', icon: 'bulb' } });
  // the open idea comes first in the page: on a phone its buttons sit at the top, on a PC the grid puts the queue on the left
  return html`<div class="id-triage">${focusHtml(view.current)}${queueHtml(view)}</div>`;
}

export function pageHtml(view, writing, { reason = null, settings = null } = {}) {
  return html`${headerHtml(view)}${actionsHtml({ hasIdeas: Boolean(view.current), settings })}${writingHtml(writing)}<p class="id-error" id="id-error" hidden></p>${reasonHtml(reason)}<div id="id-body" aria-busy="false">${triageHtml(view)}</div>`;
}

export function loadFailedHtml(what) {
  return html`${headerHtml(null)}<div class="id-stack">${error({ what, retryAction: 'retry' })}</div>`;
}

/** What the fact pack shows for one idea: rows = factPackRows(pack) of public/js/factpack-view.js. */
export function factsHtml(rows) {
  const F = T.facts;
  const disputes = rows.disputes.map((d) => html`<p class="id-nudge">${fmt(F.disputed, { context: d.context, values: d.values.join(' vs '), useInstead: d.useInstead })}</p>`);
  const confirmed = rows.confirmed.length
    ? html`<ol class="id-facts-list">${rows.confirmed.map((f) => html`<li>“${f.quote}” <span class="id-pub">${f.card}${f.also ? ` (+ ${f.also})` : ''}</span>${f.disputed && f.sayInstead ? html` <strong>${f.sayInstead}</strong>` : ''}</li>`)}</ol>`
    : html`<p class="id-note">${F.none}</p>`;
  const refused = rows.doNotUse.map((d) => html`<p class="id-note">${fmt(F.refused, { url: d.url, reason: d.reason })}</p>`);
  return html`<p class="id-note"><strong>${rows.summary}</strong></p>${disputes}${confirmed}${refused}`;
}
