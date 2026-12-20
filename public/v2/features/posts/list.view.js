// R4-V2 P6-B1: the Image posts list. listHtml() turns the list model (posts.api.js buildList) into markup: the page header with the day line,
// the filter bar with one number per filter (each number is the length of the list it shows), and a grid of post cards (a stack of the first
// two slides, the state tag, the title, kind and look, where it was posted). ONE primary button: Make a post (the empty state carries its
// own instead). Also here, because the detail page needs them too: postTag() and askDialog() (a small form in a pp-dialog).
// Every text comes from strings/en.js (block `posts`); a title from the data is escaped by the html`` door. No inline style, no handler attribute.
import { html } from '../../core/dom.js';
import { button, icon, fmt, fmtHtml, plural, attr, safeLang } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { optionCard } from '../../ui/option-card.js';
import { field } from '../../ui/field.js';
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { STRINGS } from '../../strings/en.js';
import { FILTERS, LIMITS } from './posts.api.js';

const T = STRINGS.posts;
const TAG = Object.freeze({
  making: ['t-writing', 'pen'], review: ['t-review', 'eye'], approved: ['t-ready', 'send'], publishing: ['t-scheduled', 'send'],
  published: ['t-live', 'check'], partial: ['t-live', 'check'], unconfirmed: ['t-review', 'eye'], failed: ['t-fix', 'x'], rejected: ['t-idea', 'x'], other: ['t-idea', 'alert'],
});
const PLATFORM = Object.freeze({ instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube' });
const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** The state sticker: icon AND word, always. `word` = the state as the server wrote it, for a state this page does not know. */
export function postTag(key, word = '') {
  const [cls, glyph] = TAG[key] ?? TAG.other;
  return html`<span class="tag ${cls}" data-state="${key}">${icon(glyph)}${T.states[key] ?? word}</span>`;
}

function stack(card) {
  if (!card.images.length) return html`<span class="pp-stack pp-stack-ghost" aria-hidden="true"><span class="pp-slide pp-g2"></span><span class="pp-slide pp-g1"></span></span>`;
  const [front, back] = card.images;
  return html`<span class="pp-stack" aria-hidden="true">${back ? html`<img class="pp-slide pp-peek" src="${back}" alt="" loading="lazy" decoding="async" width="432" height="540">` : ''}<img class="pp-slide pp-front" src="${front}" alt="" loading="lazy" decoding="async" width="432" height="540">${card.slideCount ? html`<span class="pp-count">${plural(card.slideCount, T.list.slides)}</span>` : ''}</span>`;
}

/** The raw error text behind a plain sentence: a details, escaped by the html door, never open by default. */
export function technicalHtml(text) {
  return html`<details class="small pp-tech"><summary>${T.reasons.technical}</summary><p class="pp-techtext">${text}</p></details>`;
}

function card(c, tools = false) {
  const tag = tools && c.shape ? T.design.tags[c.shape] : '';
  const from = tools && c.madeFrom ? html`<p class="pp-pcard-from small">${fmtHtml(T.design.tags.madeFrom, { title: html`<a class="pp-link" href="#/posts/${encodeURIComponent(c.madeFrom.postId)}">${c.madeFrom.title}</a>` })}</p>` : '';
  const meta = [tag, T.kinds[c.kind] ?? c.kind, STRINGS.posts.templates[c.template]?.name ?? c.template, c.slideCount ? '' : T.list.aboutMinute].filter(Boolean).join(' · ');
  const posted = c.postedOn.length ? fmt(T.list.postedOn, { names: LIST.format(c.postedOn.map((p) => PLATFORM[p])) }) : T.list.notPosted;
  return html`<li class="pp-pcard" data-state="${c.key}"><a class="pp-pcard-link" href="${c.href}">${stack(c)}<span class="pp-pcard-top">${postTag(c.tag, c.state)}</span><span class="pp-pcard-title"${attr('lang', safeLang(c.lang))}>${c.title}</span><span class="pp-pcard-meta small">${meta}</span></a><p class="pp-pcard-posted small">${c.reason ? c.reason.plain : c.line ?? posted}</p>${c.reason?.technical ? technicalHtml(c.reason.technical) : ''}${from}</li>`;
}

function filterBar(model) {
  const items = FILTERS.map((f) => html`<label><input type="radio" name="pfilter" value="${f}"${attr('checked', f === model.filter ? true : null)}><span>${T.filters[f]} <span class="num">${model.counts[f]}${model.capped ? "+" : ""}</span></span></label>`);
  return html`<fieldset class="seg pp-pfilter"><legend class="u-sr-only">${T.filters.label}</legend>${items}</fieldset>`;
}

function summary(model) {
  const needs = model.needsYou ? plural(model.needsYou, T.summary.needs) : T.summary.none;
  return html`<strong>${needs}</strong> · ${model.capped ? fmt(T.summary.totalCapped, { n: LIMITS.listCap }) : plural(model.total, T.summary.total)}`;
}

const moreTools = () => button({ variant: 'quiet', size: 'sm', label: T.moreTools, href: '#/posts/tools' });

function emptyState(tools = false) {
  return html`<div class="pp-pempty"><div class="pp-ghostcar" aria-hidden="true"><span class="pp-slide pp-g3"></span><span class="pp-slide pp-g2"></span><span class="pp-slide pp-g1"></span></div><div>${tools ? html`<h2 class="pp-h2">${T.design.empty}</h2>` : html`<h2 class="pp-h2">${T.empty.title}</h2><p>${T.empty.body}</p>`}<p>${button({ variant: 'neo', label: T.make.button, icon: 'plus', action: 'make' })}</p><p class="small pp-muted">${T.empty.note}</p><p>${moreTools()}</p></div></div>`;
}

/** The list body. `ui` = { strip, error, designTools }. A filter with no posts says so; the page with no posts at all shows the empty state. */
export function listHtml(model, ui = {}) {
  const head = html`${pageHeader({ strip: ui.strip, title: T.title, summaryHtml: model.empty ? '' : summary(model) })}${ui.error ? html`<div class="errbox pp-perr" id="pp-perr">${icon('alert')}<p class="errbox-what">${ui.error}</p></div>` : ''}`;
  if (model.empty) return html`${head}<div class="pp-posts">${emptyState(ui.designTools === true)}</div>`;
  const grid = model.cards.length
    ? html`<ul class="pp-pgrid" aria-label="${T.list.label}">${model.cards.map((c) => card(c, ui.designTools === true))}</ul>`
    : html`<p class="pp-muted">${T.list.noneShown}</p>`;
  return html`${head}<div class="pp-posts"><div class="pp-pbar">${filterBar(model)}<span class="pp-prow">${moreTools()}${button({ variant: 'neo', label: T.make.button, icon: 'plus', action: 'make' })}</span></div>${model.capped ? html`<p class="small pp-muted">${T.summary.capNote}</p>` : ""}<p class="small pp-muted pp-keyhint">${T.list.keysHint}</p>${grid}${model.hidden ? html`<p class="pp-more">${button({ label: fmt(T.list.showMore, { n: model.hidden }), action: 'show-more' })}</p>` : ''}</div>`;
}

export function errorHtml(what) {
  return html`${pageHeader({ title: T.title })}<div class="pp-posts"><div class="errbox">${icon('alert')}<p class="errbox-what">${what}</p><div class="errbox-act">${button({ label: T.list.retry, icon: 'refresh', action: 'retry' })}</div></div></div>`;
}

// ---------- dialogs ----------
const KINDS = Object.freeze(['news', 'daily', 'work']);

/** The Make a post form (kind, then what it is about). With the design tools on it first asks what to make: a carousel or a short guide. */
export function makeFormHtml({ designTools = false } = {}) {
  const kinds = KINDS.map((k, i) => optionCard({ type: 'radio', name: 'kind', value: k, title: T.kinds[k], sub: T.make.kindHints[k], checked: i === 0 }));
  const shapes = designTools ? html`<fieldset class="pp-kinds"><legend class="field-label">${T.design.make.what}</legend>${[['carousel', T.design.make.carousel], ['guide', T.design.make.guide]].map(([value, title], i) => optionCard({ type: 'radio', name: 'shape', value, title, checked: i === 0 }))}</fieldset>` : '';
  return html`${shapes}<fieldset class="pp-kinds"><legend class="field-label">${T.make.kind}</legend>${kinds}</fieldset>${field({ id: 'pm-note', label: T.make.note, type: 'textarea', hint: T.make.noteHint, max: 500, attrs: { rows: 3, 'data-form': 'note' } })}`;
}

/**
 * A small form in a dialog: Cancel, then the primary. Resolves to read(bodyEl) when the primary is used, otherwise null (Esc, Cancel, the backdrop).
 * `bodyHtml` is markup (html`` result); the first field gets focus. Enter in a one-line field sends.
 */
export function askDialog({ title, bodyHtml, confirmLabel, cancelLabel, read, danger = false, doc = globalThis.document }) {
  let bodyEl = null;
  const cancel = dialogButton(doc, { label: cancelLabel, variant: 'quiet', role: 'cancel', onClick: () => dialog.close(null) });
  const ok = dialogButton(doc, { label: confirmLabel, variant: danger ? 'danger' : 'primary', role: 'confirm', onClick: () => dialog.close(read(bodyEl)) });
  const dialog = createDialog({
    doc, title, danger, footer: [cancel, ok], sheet: true, content: (el) => { bodyEl = el; el.innerHTML = String(bodyHtml); },
  });
  dialog.bodyEl.addEventListener('keydown', (ev) => { if (!danger && ev.key === 'Enter' && ev.target?.tagName === 'INPUT') { ev.preventDefault(); ok.click(); } });
  return dialog.open().closed.then((value) => value ?? null);
}
