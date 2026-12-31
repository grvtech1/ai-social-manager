// Read the actual switch set in playback order. No second short-edit algorithm.
import { html } from '../../core/html.js';
import { FIRST as F } from '../../strings/en.first.js';
import { reviewDialog } from '../../ui/review.dialog.js';
import { lengthSaid } from './clock.model.js';

const C = F.compare;

export function cutRows(doc, plan, versions) {
  const removed = new Set(versions.ids);
  const once = new Set(plan.short.out.filter((o) => o.once).map((o) => o.lineId));
  const order = new Map(plan.lines.map((l, n) => [l.id, n]));
  return doc.lines.filter((l) => l.kind !== 'retake' && (l.kind === 'kept' || removed.has(l.id)))
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
    .map(({ id, words }) => {
      const text = words.map((i) => doc.words[i]).filter((w) => !w.cut && !w.est && !w.unheard).map((w) => w.text).join(' ');
      return { id, text, removed: removed.has(id), once: removed.has(id) && once.has(id), check: id === versions.at };
    }).filter((row) => row.text);
}

/** part: the video uses another recording too, whose lines are not here: the last line of this one is then not called the end. */
export function cutsView(rows, versions, about, part = false) {
  const last = part ? -1 : rows.findLastIndex((r) => !r.removed);
  const length = (which) => lengthSaid({ about: versions.open !== which || about }, versions.seconds[which]);
  const choices = [C.all, C.short, C.removed];
  return html`<header><h2 id="fe-compare-title">${C.title}</h2><button type="button" class="btn sm" data-dismiss>${C.close}</button></header>
    <p class="review-help">${F.version.full} ${length('full')} · ${F.version.short} ${length('short')} · ${C.help}</p>
    <div class="fc-filters" role="group" aria-label="${C.title}">${choices.map((label, i) => html`<button type="button" data-filter="${i}" aria-pressed="${i === 0}">${label}</button>`)}</div>
    <div class="fc-list" tabindex="0" role="region" aria-label="${F.versions}">
      ${part ? html`<p class="fc-warning">${C.part}</p>` : ''}${F.shortCheck[versions.check] ? html`<p class="fc-warning">${F.shortCheck[versions.check]}</p>` : ''}
      ${rows.map((r, i) => html`<button type="button" class="fc-row${r.removed ? ' fc-out' : ''}" data-row-at="${i}">
        <span class="fc-label">${i + 1} · ${r.removed ? C.out : C.kept}${r.once ? html`<b>${C.once}</b>` : ''}${r.check ? html`<b>${C.check}</b>` : ''}
        ${i === last ? html`<strong>${C.end}</strong>` : ''}</span>
        <span>${r.text}</span></button>`)}
    </div>`;
}

export function compareCuts(doc, plan, model, signal, see) {
  const rows = cutRows(doc, plan, model.versions);
  const { dialog, close } = reviewDialog('fe-compare', cutsView(rows, model.versions, model.about, doc.others), signal);
  const filters = dialog.querySelectorAll('[data-filter]');
  const lines = dialog.querySelectorAll('[data-row-at]');
  dialog.addEventListener('click', (ev) => {
    const filter = ev.target.closest('[data-filter]');
    if (filter) {
      filters.forEach((b) => b.setAttribute('aria-pressed', String(b === filter)));
      const choice = filter.dataset.filter;
      lines.forEach((b, i) => { b.hidden = choice !== '0' && rows[i].removed !== (choice === '2'); });
      dialog.querySelector('.fc-list').scrollTop = 0;
    }
    const line = ev.detail < 2 && ev.target.closest('[data-row-at]'); // the second click of the double click that opened it is no choice
    if (line) {
      close();
      see(rows[line.dataset.rowAt].id);
    }
  });
  return close;
}
