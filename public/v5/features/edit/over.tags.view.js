// A file over his words where it is seen outside its own panel: the tag in the text, the print on the timeline and the row in
// the tools of a sentence. Pure: markup only. `marks`: { [first word]: { name, picture } } (over.model.js marksOf).
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { OVER } from '../../strings/en.over.js';
import { icon } from '../../ui/icons.js';
import { isOver } from './over.model.js';

const nameOf = (mark) => mark?.name || OVER.noName;
const print = (mark) => html`<span class="ov-print" aria-hidden="true">${mark?.picture ? html`<img src="${mark.picture}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
const placed = (ins, mark) => fmt(OVER.what, { name: nameOf(mark), place: OVER.places[ins.file.place].toLowerCase() });

/** In the text, after the last of its words. */
export const overTag = (ins, marks) => html`<button type="button" class="tag lk-file" data-ins="${ins.n}" data-over="${ins.fromWord}" aria-label="${fmt(OVER.tag, { name: nameOf(marks[ins.fromWord]) })}">${print(marks[ins.fromWord])}<span class="nm">${nameOf(marks[ins.fromWord])}</span></button>`;

/** On the timeline: from `x`, as long as its words. */
export function overBlock(ins, marks, { x, width, on }) {
  const mark = marks[ins.fromWord];
  return html`<svg class="blk lk-file${on ? ' on' : ''}" data-ins="${ins.n}" x="${x}" y="0" width="${width}" height="100%" role="button" aria-label="${placed(ins, mark)}"><rect class="bg" x="0" y="0" width="100%" height="100%"/>${mark?.picture ? html`<image href="${mark.picture}" x="3" y="3" width="34" height="20" preserveAspectRatio="xMidYMid slice"/>` : ''}<text x="42" y="17">${nameOf(mark)}</text></svg>`;
}

// ---- in the tools of a sentence ----
const way = (door, words) => html`<button type="button" class="btn sm" data-ov-open="${door}">${icon('film', { small: true })}${words}</button>`;
const takeOff = html`<button type="button" class="btn sm" data-look="none">${OVER.off}</button>`;

/** A card from before: a text card is drawn when its switch is on (the note above says when it is not); the others never were. */
const oldCard = (ins) => html`<p class="ov-old">${ins.look === 'text' ? html`<b>${STRINGS.edit.looks.text}</b>${ins.text ? html` <q>${ins.text}</q>` : ''}` : OVER.never}</p>${way(`card ${ins.n}`, OVER.instead)}${takeOff}`;

/** `ins`: the insert of this sentence he has chosen, or null; `cards`: text cards are drawn in his videos (Settings), so a new one is offered too. */
export function overRow(line, ins, { marks = {}, cards = false } = {}) {
  const there = isOver(ins) ? html`<button type="button" class="ov-there" data-ov-open="insert ${ins.n}">${print(marks[ins.fromWord])}<span class="nm">${placed(ins, marks[ins.fromWord])}</span></button>` : '';
  const text = cards ? html`<button type="button" class="btn sm" data-look="text">${STRINGS.edit.looks.text}</button>` : '';
  return html`<div class="ov-row"><h3 class="sh">${OVER.open}</h3>${there || (ins ? oldCard(ins) : html`${way(`line ${line.k}`, OVER.yours)}${text}`)}</div>`;
}
