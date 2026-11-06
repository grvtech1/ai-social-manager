// R4-V2 P6.5: the markup of recording mode. Every state has the page title (h1) and at most ONE primary button; the line is escaped text.
// The rail and bars are hidden by the CSS on :root[data-route="record"], so this page is the whole screen.
import { html } from '../../core/dom.js';
import { button, attr, fmt } from '../../ui/button.js';
import { loading, error as errorBox } from '../../ui/state.js';
import { STRINGS as S } from '../../strings/en.js';
import { frames, isDone } from './record.model.js';

const T = S.record;

const videoHref = (id) => `#/videos/${encodeURIComponent(id)}`;
const head = (title) => html`<header class="pp-rec__head"><p class="strip mono">${T.strip}</p><h1 class="pp-rec__title" tabindex="-1">${title}</h1></header>`;
const shell = (title, body) => html`<div class="pp-rec">${head(title)}${body}</div>`;

const film = (st) => html`<ol class="pp-rec__film" aria-label="${T.filmLabel}">${frames(st).map((f) => html`<li class="pp-rec__frame is-${f}"></li>`)}</ol>`;

function lineScreen(model, st) {
  const count = fmt(T.line, { n: st.index + 1, total: st.total });
  return html`<p class="pp-rec__count">${count}</p>${film(st)}<p class="pp-rec__line"${attr('lang', model.lang || null)}>${model.lines[st.index]}</p>
    <div class="pp-rec__actions">${st.index > 0 ? button({ size: 'lg', label: T.back, action: 'back', keyshortcuts: 'ArrowLeft' }) : ''}${button({ variant: 'primary', size: 'lg', label: T.next, action: 'next', keyshortcuts: 'Space' })}</div>`;
}

const doneScreen = (id, st) => html`<p class="pp-rec__count">${fmt(T.line, { n: st.total, total: st.total })}</p>${film(st)}<h2 class="pp-rec__done">${T.doneTitle}</h2><p class="pp-rec__sub">${T.doneBody}</p>
  <div class="pp-rec__actions">${button({ size: 'lg', label: T.readAgain, action: 'back', keyshortcuts: 'ArrowLeft' })}${button({ variant: 'primary', size: 'lg', label: T.addTakes, href: `${videoHref(id)}?tab=takes` })}</div>`;

const emptyScreen = (id) => html`<p class="pp-rec__sub">${T.empty}</p><div class="pp-rec__actions">${button({ variant: 'primary', size: 'lg', label: T.toVideo, href: videoHref(id) })}</div>`;

/** The page for a loaded video: model = linesFrom(detail), st = the position. */
export function recordHtml(id, model, st) {
  const title = model.title || T.title;
  if (!model.lines.length) return shell(title, emptyScreen(id));
  const body = isDone(st) ? doneScreen(id, st) : lineScreen(model, st);
  return shell(title, html`${body}<p class="pp-rec__hint">${T.hint}</p><p class="pp-rec__leave">${button({ variant: 'quiet', size: 'sm', label: T.leave, href: videoHref(id) })}</p>`);
}

export const loadingHtml = () => shell(T.title, loading({ shape: 'page' }));
/** A sentence that says what failed; `retry` adds the one Try again button. */
export const problemHtml = (what, retry = false) => shell(T.title, errorBox({ what, retryAction: retry ? 'retry' : undefined }));
