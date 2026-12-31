// Settings, "Old files and disk room": the films of posted videos as markup, under the row of the clean-up. One line and
// "See them"; opened, the Facebook copies first (the safer choice), then the videos with a tick box each, and a foot that
// stays in sight with what is ticked. A question stands where it was asked. Pure: state in, markup out (core/html.js escapes
// every value). Nothing here carries a style attribute (the CSP blocks it).
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { films as W } from '../../strings/en.films.js';
import { linkView } from '../../ui/film-gone.js';
import { button, flag, messageView, stateLine } from './ops.view.parts.js';
import { fill, plural, sizeText } from './ops.text.model.js';
import { filmsModel, sizeLine } from './ops.films.model.js';

const DAY = (timeZone) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone });

/** The question about a press: Keep first (the page starts focus there), then the one button that deletes. */
function askView(confirm) {
  const w = confirm.words;
  return html`<div class="confirm ops-confirm films-ask" role="alertdialog" aria-labelledby="films-q" aria-describedby="films-q-d" data-ops-confirm="${confirm.kind}"><b id="films-q">${w.title}</b><p id="films-q-d">${w.effect}</p><div class="acts">${button({ act: 'cancel', fid: 'cancel:cleanup', label: w.cancelLabel, part: 'cleanup' })}${button({ act: 'confirm', fid: 'confirm:cleanup', label: w.confirmLabel, part: 'cleanup', primary: true })}</div></div>`;
}

const rowView = (row, day) => html`<li class="films-row"><input type="checkbox" id="film-${row.id}" data-ops-pick="film" data-key="${row.id}" data-fid="film:${row.id}" aria-label="${fill(W.tick, { title: row.title })}"${flag('checked', row.ticked)}>
<label class="films-cover" for="film-${row.id}">${row.coverUrl ? html`<img src="${row.coverUrl}" alt="" loading="lazy">` : ''}</label>
<div class="films-what"><label for="film-${row.id}"${row.lang ? html` lang="${row.lang}"` : ''}>${row.title}</label><span>${fill(W.posted, { date: day.format(new Date(row.postedAt)) })}</span><span class="films-links">${row.links.map(linkView)}</span></div>
<span class="films-size">${sizeText(row.bytes)}</span></li>`;

function panelView(m, state, { timeZone }, message) {
  const asked = state.confirm?.kind === 'films-delete' ? state.confirm : null;
  const locked = state.busy !== null;
  const askedCopies = asked?.target.what === 'copies';
  const tool = (act, label, more = {}) => html`<button type="button" class="btn sm" data-ops="${act}" data-part="cleanup" data-fid="${more.fid ?? act}"${more.key ? html` data-key="${more.key}" aria-pressed="${m.sort === more.key ? 'true' : 'false'}"` : ''}>${label}</button>`;
  const copies = m.copies.count
    ? html`<div class="films-copies"><p>${sizeLine(W.copiesLine, m.copies.bytes)}</p>${askedCopies ? askView(asked) : button({ act: 'act', kind: 'films-delete', key: 'copies', fid: 'films-copies', part: 'cleanup', label: W.copiesButton, locked })}</div>`
    : '';
  const day = DAY(timeZone);
  const list = m.rows.length
    ? html`<div class="films-tools">${tool('films-sort', W.oldest, { key: 'old', fid: 'films-sort:old' })}${tool('films-sort', W.largest, { key: 'big', fid: 'films-sort:big' })}${tool('films-old', W.tickOld)}</div><ul class="films-rows">${m.rows.map((r) => rowView(r, day))}</ul>`
    : html`<p class="set-hint">${W.nothingNow}</p>`;
  const later = m.later.count ? html`<p class="set-hint">${plural(m.later.count, W.later, { size: sizeText(m.later.bytes) })}</p>` : '';
  const ticked = m.ticked.count ? plural(m.ticked.count, W.ticked, { size: sizeText(m.ticked.bytes) }) : W.noneTicked;
  const press = () => html`<p role="status">${ticked}</p>${button({ act: 'act', kind: 'films-delete', key: 'films', fid: 'films-delete', part: 'cleanup', label: W.delete, locked: locked || !m.ticked.count })}`;
  const foot = m.rows.length ? html`<div class="films-foot">${asked && !askedCopies ? askView(asked) : html`${message}${press()}`}</div>` : '';
  return html`<section class="films-panel" id="films-panel" aria-label="${W.list}">${copies}${list}${later}${foot}</section>`;
}

/**
 * What stands under the clean-up's row: nothing while no posted video is on this computer, else the line, and the list once he
 * opens it. What came of a press is said in the foot of the open list, where he is, and still said when the list is gone.
 */
export function filmsView(state, ctx) {
  const src = state.src.films;
  const message = state.notes.cleanup?.place === 'films' ? messageView(state.notes.cleanup, 'cleanup') : '';
  const wrap = (body) => html`<div class="films">${body}</div>`;
  if (src.status === 'failed') return wrap(html`${message}<p class="films-failed" role="alert">${W.failed} ${button({ act: 'retry', fid: 'retry:films', label: S.retry, part: 'cleanup' })}</p>`);
  if (!src.data) return src.status === 'loading' ? stateLine('cleanup', src) : '';
  const m = filmsModel(src.data, ctx.picks?.films);
  if (!m.bytes) return message ? wrap(message) : '';
  const inFoot = m.open && m.rows.length > 0;
  const line = html`<p class="films-line">${sizeLine(W.line, m.bytes)} <button type="button" class="btn sm" data-ops="films-open" data-part="cleanup" data-fid="films-open" aria-expanded="${m.open ? 'true' : 'false'}" aria-controls="films-panel">${m.open ? W.hide : W.see}</button></p>`;
  return wrap(html`${line}${inFoot ? '' : message}${m.open ? panelView(m, state, ctx, inFoot ? message : '') : ''}`);
}
