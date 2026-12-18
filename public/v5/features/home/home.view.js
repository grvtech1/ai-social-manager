// App v5 P1A: the Home renderers. Pure: model in, markup out (core/html.js escapes every value). No style attributes:
// look frames use classes (css/home.css) and board covers are <img> elements.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';

const H = STRINGS.home;

/**
 * The preflight band: ONE small chip ("Setup needs 3 things", strong when a row blocks) that opens the full list
 * (block rows, then lighter warn rows). Nothing when there are no rows.
 */
export function bandView(rows) {
  if (!rows.length) return html``;
  const level = rows.some((r) => r.level === 'block') ? 'block' : 'warn';
  const label = fmt(rows.length === 1 ? H.setupOne : H.setupMany, { n: rows.length });
  const blocking = rows.filter((r) => r.level === 'block').length;
  const heard = blocking ? html`<span class="sr">${fmt(blocking === 1 ? H.setupBlockOne : H.setupBlockMany, { n: blocking })}</span>` : '';
  const list = rows.map((r) => html`<div class="band-row ${r.level}">${icon('warn', { small: true })}<span><b>${r.message}</b></span>${r.fix ? html`<span class="fix">${r.fix}</span>` : ''}</div>`);
  return html`<details class="band" id="preflight"><summary class="band-chip ${level}">${icon('warn', { small: true })}<span>${label}</span>${heard}</summary><div class="band-list" role="group" aria-label="${H.preflightTitle}">${list}</div></details>`;
}

/** The prompt: the page's h1 labels the textarea; the main button starts the script. */
export function promptView({ busy = false, say = '', bad = false, text = '' } = {}) {
  return html`<section class="hero"><h1 id="prompt-title">${H.title}</h1>
<form class="prompt" id="prompt" novalidate><textarea class="in" id="topic" rows="2" maxlength="120" aria-labelledby="prompt-title" placeholder="${H.placeholder}">${text}</textarea>
<div class="prow"><span class="say${bad ? ' bad' : ''}" role="status" aria-live="polite">${say}</span>
<button class="btn k" type="submit"${busy ? html` disabled aria-busy="true"` : ''}>${busy ? H.writing : H.write}${icon('arrow', { small: true })}</button></div></form></section>`;
}

const lookFrame = (look) => (look.still
  ? html`<span class="fr look-${look.key}"><span class="tag ${look.tag}">${look.label}</span></span>`
  : html`<span class="fr txtcard"><span>${STRINGS.looks.text.sampleTop}<br><mark>${STRINGS.looks.text.sampleMark}</mark></span><span class="tag ${look.tag}">${look.label}</span></span>`);

/** The 6 looks, with what each is best for. Display only in this PR. */
export function looksView(looks) {
  return html`<h2 class="sec">${H.looks} <span>${H.looksNote}</span></h2>
<ul class="looks">${looks.map((l) => html`<li class="lk">${lookFrame(l)}<b>${l.label}</b><span class="d">${l.use}</span></li>`)}</ul>`;
}

const thumb = (row, colKey) => {
  if (row.coverUrl) return html`<span class="fr"><img src="${row.coverUrl}" alt="" loading="lazy" decoding="async"></span>`;
  return html`<span class="fr sc">${icon(colKey === 'scripts' ? 'pen' : 'film')}</span>`;
};

// Ready and Posted videos open the Post screen; a video in review opens Review (W3.2 S4); videos being made open the Make screen (P1D), except one that starts from his recording:
// it has no script to make shots from, so it opens the Edit screen (P1C). A video in Scripts opens the Script screen (P1B),
// except one Edit can open. `editable` (src/web/content-list.js editableVersions) means "his recording OR a lines video": the list
// has no flag that tells the two apart in Scripts, so a lines video there opens Edit too. `fromRecording` is the recording only.
const linkOf = (row, colKey) => {
  if (colKey === 'ready' || colKey === 'posted') return 'post';
  if (colKey === 'scripts') return row.editable ? 'edit' : 'script';
  if (colKey === 'making') return row.stage === 'review' ? 'review' : row.fromRecording ? 'edit' : 'make';
  return '';
};
const titleOf = (row, colKey) => {
  const to = linkOf(row, colKey);
  return to ? html`<a class="vl${colKey === 'posted' ? ' go' : ''}" href="#/${to}/${encodeURIComponent(row.id)}">${row.title}</a>` : row.title;
};
// W3.2 S4: a video in review opens Review; its Make or Edit screen stays one small link away.
const secondLink = (row, colKey) => (colKey === 'making' && row.stage === 'review'
  ? html`<a class="vl2" href="#/${row.fromRecording ? 'edit' : 'make'}/${encodeURIComponent(row.id)}">${row.fromRecording ? H.openEdit : H.openMake}</a>`
  : '');
const rowView = (row, colKey) => html`<li class="vi">${thumb(row, colKey)}<div><b${row.lang ? html` lang="${row.lang}"` : ''}>${titleOf(row, colKey)}</b><div class="m">${row.tone ? html`<span class="chip ${row.tone}">${row.note}</span>` : row.note}</div>${secondLink(row, colKey)}</div></li>`;

/** The 4 columns. `expanded`: column keys showing every row. */
export function boardView(board, { expanded = [], search = '' } = {}) {
  const head = html`<h2 class="sec">${H.videos} <span>${board.total === 1 ? H.videosOne : fmt(H.videosCount, { n: board.total })}</span></h2>`;
  if (board.searching && board.total === 0) return html`${head}<div class="board-state">${fmt(H.noMatch, { q: search.trim() })}</div>`;
  const cols = board.columns.map((c) => {
    const open = expanded.includes(c.key);
    const more = c.hidden > 0 || open
      ? html`<button type="button" class="more" data-more="${c.key}" aria-expanded="${open ? 'true' : 'false'}">${open ? H.showFewer : fmt(H.seeAll, { n: c.count })}</button>`
      : '';
    return html`<section class="col" aria-label="${c.label}"><div class="ch"><b>${c.label}</b><span class="ct">${c.count}</span></div>${c.rows.length ? html`<ul class="vis">${c.rows.map((r) => rowView(r, c.key))}</ul>` : html`<p class="empty">${H.empty}</p>`}${more}</section>`;
  });
  return html`${head}<div class="board">${cols}</div>`;
}

/** The board's place while loading failed: the reason and Try again. */
export const boardErrorView = (why) => html`<h2 class="sec">${H.videos}</h2><div class="board-state" role="alert"><span>${fmt(H.loadFailed, { why })}</span><button type="button" class="btn sm" data-retry>${H.retry}</button></div>`;
