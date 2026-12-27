// "Have I shown this before?": the slip on the Check desk. Two small prints side by side, held by one strip of tape, the words
// beside them. Pure: model in, markup out (core/html.js escapes every value). No style attributes: css/review.css.
import { html } from '../../core/html.js';
import { SEEN as T } from '../../strings/en.seen.js';

/** The place on the page. The panel (seen.panel.js) fills it; the status line stays so a screen reader hears the answer once. */
export const seenPanel = () => html`<section class="box rv-seen" data-seen tabindex="-1" aria-label="${T.title}" hidden>
  <p class="seen-live" data-seen-status role="status"></p><div data-seen-body></div></section>`;

export const lookingView = () => html`<p class="seen-quiet">${T.looking}</p>`;

export const failedView = () => html`<p class="seen-quiet">${T.failed}</p><button type="button" class="btn sm" data-seen-retry>${T.retry}</button>`;

/** A print: a picture with its date and time under it, as on a photo. Pressed, it plays or opens the video at that time. */
function printView(p) {
  const frame = p.url ? html`<img src="${p.url}" alt="" width="270" height="480">` : html`<span class="print-none">${p.note}</span>`;
  const inner = html`${frame}<span class="print-when"><b>${p.label}</b> ${p.date}</span><span class="print-at">${p.at}</span>`;
  if (p.seek !== undefined) return html`<button type="button" class="print" data-seek="${p.seek}" aria-label="${p.name}">${inner}</button>`;
  if (p.href) return html`<a class="print" href="${p.href}" aria-label="${p.name}">${inner}</a>`;
  return html`<span class="print">${inner}</span>`;
}

const itemView = (i) => html`<li class="seen-item">
  <div class="seen-pair">${printView(i.now)}${printView(i.then)}</div>
  <div class="seen-words"><p class="seen-say">${i.say}</p>${i.lines.map((line) => html`<p class="seen-line">${line}</p>`)}
    ${i.link ? html`<p class="seen-older"><span>${i.link.title}</span><a class="tlink" href="${i.link.href}" aria-label="${i.link.name}">${i.link.text}</a></p>` : ''}</div></li>`;

const notesView = (notes) => notes.map((note) => html`<p class="seen-quiet">${note}</p>`);

export function seenView(m) {
  if (!m.found) {
    // What he does every time is inside; a limit of the answer (not all could be compared) stays in sight under the closed line.
    const inside = [...(m.said ? [m.said] : []), ...m.notes.slice(0, m.usualNotes)];
    return html`<details class="seen-none"><summary><b class="seen-h">${T.title}</b> <span>${m.short}</span></summary>${notesView(inside)}<p class="seen-quiet">${m.onlyApp}</p></details>${notesView(m.notes.slice(m.usualNotes))}`;
  }
  const list = (items) => html`<ul class="seen-list">${items.map(itemView)}</ul>`;
  return html`<h3 class="sh seen-h">${T.title}</h3><p class="seen-sum"><b>${m.summary}</b>. ${T.onlyYou}</p>${list(m.open)}${m.folded.length ? html`<details class="seen-fold"><summary>${m.foldText}</summary>${list(m.folded)}</details>` : ''}${m.retryPictures ? html`<p class="seen-retry"><button type="button" class="btn sm" data-seen-pictures>${T.retryPictures}</button></p>` : ''}${notesView([...m.notes, m.onlyApp])}`;
}
