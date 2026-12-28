// UI3: "add videos", drawn from its state (add.control.js): the files on the left, his tick, where they go and the one button on the right.
// Used by "Edit your recording", Record, Takes and Edit. Pure: no DOM, no inline style.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { ADD as A } from '../../strings/en.add.js';
import { freshView, sendsShortView } from '../../core/send-truth.view.js';
import { ACCEPT, counts, leftWords, rowWords, savingWords, shareWords, totalWords } from './list.model.js';
import { problemWords } from './problems.model.js';

const P = A.page;

const still = (row) => html`<span class="add-still">${row.picture ? html`<img src="${row.picture}" alt="">` : row.picture === '' ? icon('film') : ''}</span>`;

function rowState(row) {
  if (row.state === 'sending') return html`<span class="add-way"><progress max="100" value="${Math.floor(row.share * 100)}" aria-label="${row.name}"></progress><b data-share>${shareWords(row)}</b></span>`;
  if (row.state === 'saved') return html`<span class="stamp s-good">${A.savedRow}</span>`;
  if (row.state === 'failed') return '';
  return html`<button type="button" class="add-out" data-add="out" data-id="${row.id}" data-focus="out-${row.id}" aria-label="${fmt(A.outName, row)}">${icon('close', { small: true })}</button>`;
}

const failure = (row) => html`<p class="add-why">${problemWords(row.problem)}</p><p class="add-ways"><button type="button" class="btn sm" data-add="again" data-id="${row.id}" data-focus="again-${row.id}">${A.again}<span class="sr">: ${row.name}</span></button><button type="button" class="btn sm" data-add="out" data-id="${row.id}" data-focus="out-${row.id}">${A.out}<span class="sr">: ${row.name}</span></button></p>`;

/** A phone's file name has no spaces: on a narrow page it breaks at its own joints. */
const nameView = (name) => name.split(/(?<=[_-])/).map((part) => html`${part}<wbr>`);

const rowView = (row) => html`<li class="add-row" data-row="${row.id}" data-state="${row.state}">${still(row)}<span class="add-what"><b class="add-name" title="${row.name}">${nameView(row.name)}</b><span class="add-meta">${rowWords(row)}</span>${row.picture === '' && row.state !== 'failed' ? html`<span class="add-meta">${row.state === 'saved' ? A.noPictureSaved : A.noPicture}</span>` : ''}${row.late ? html`<span class="add-meta">${A.late}</span>` : ''}</span>${rowState(row)}${row.state === 'failed' ? failure(row) : ''}</li>`;

const leftOut = (left) => (left.length ? html`<div class="add-left"><ul>${leftWords(left).map((line) => html`<li>${line}</li>`)}</ul><button type="button" class="btn sm" data-add="seen">${A.leftOk}</button></div>` : '');
const chooseButton = (words, main) => html`<button type="button" class="btn ${main ? 'k' : 'sm'}" data-add="choose" data-focus="choose">${icon('film', { small: true })}${words}</button>`;

/** The files: the place to drop them, or the list in the order he filmed them. */
export function filesView({ list, left, busy }) {
  if (!list.rows.length) return html`<div class="add-empty"><p class="add-prints" aria-hidden="true">${[0, 1, 2].map(() => html`<i>${icon('play')}</i>`)}</p><h2 id="add-h">${A.drop}</h2>${chooseButton(A.choose, true)}<p class="add-small">${A.kinds}</p></div>${leftOut(left)}`;
  return html`<div class="add-head"><div><h2 id="add-h">${totalWords(list)}</h2>${list.rows.length > 1 ? html`<p class="add-small">${A.order}</p>` : ''}</div>${busy ? '' : chooseButton(A.more, false)}</div><ol class="add-rows">${list.rows.map(rowView)}</ol>${leftOut(left)}`;
}

/** Where they go, before the button that sends them. `back`: the place a setting's link comes back to. */
export const whereView = ({ fresh, truth, known, back = null }) => html`${fresh ? freshView({ truth, back, domId: 'add-sends' }) : sendsShortView({ source: 'camera', truth: known ? truth : null, back, screen: 'add', domId: 'add-sends' })}${known ? '' : html`<button type="button" class="btn sm" data-add="check" data-focus="check">${A.whereAgain}</button>`}`;

/** The words on the button. */
export function goWords({ fresh, starts, list, busy }) {
  const { saved, failed, waiting } = counts(list);
  if (busy) return savingWords(list) || (starts ? P.starting : A.savedRow);
  const goOn = saved > 0 && failed > 0 && waiting === 0;
  if (goOn) return !fresh ? A.done : saved === 1 ? P.goOne : fmt(P.goMany, { n: saved });
  if (starts) return P.go; // else no edit starts by itself, and the lines above the button say why: his videos are only saved
  const n = waiting || failed || 1;
  return n === 1 ? A.saveOne : fmt(A.saveMany, { n });
}

/** The button, what a press came to above it, and what is missing beside it, in words. */
export function goView(state) {
  const { list, consent, busy, note } = state;
  const { files, saved, failed } = counts(list);
  const beside = busy ? A.keepOpen : !files ? A.needFiles : !consent ? A.needTick : '';
  const words = A.notes[note === 'some' && failed === 1 ? 'someOne' : note];
  const said = words ? fmt(words, { go: goWords({ ...state, busy: false }), n: saved, of: files }) : '';
  return html`${said ? html`<p class="add-note">${said}</p>` : ''}<div class="add-go"><button type="submit" class="btn${files ? ' k' : ''}" data-focus="go" aria-describedby="add-beside add-sends"${busy ? html` aria-disabled="true" aria-busy="true"` : ''}>${goWords(state)}</button><p class="add-beside${note === 'files' || note === 'consent' ? ' bad' : ''}" id="add-beside">${beside}</p></div>`;
}

const about = () => html`<label class="add-about"><b>${P.about}</b><input class="in" type="text" name="about" maxlength="120" autocomplete="off" placeholder="${P.aboutNames}" aria-describedby="add-about-hint"></label><p class="add-small" id="add-about-hint">${P.aboutHint}</p>`;

/** The two sheets; what changes stands in the slots. His name for it and his tick are never drawn again. */
export const frameView = ({ fresh }) => html`<div class="add-in"><div class="add-sheets"><div class="add-sheet add-files"><section aria-labelledby="add-h" data-slot="files"></section></div><form class="add-sheet add-form" novalidate>${fresh ? about() : ''}<label class="add-tick"><input type="checkbox" name="consent">${STRINGS.edit.consent}</label><div data-slot="where"></div><div data-slot="go"></div></form></div></div><input type="file" accept="${ACCEPT}" multiple hidden data-add-field><p class="sr" role="status" aria-live="polite" data-add-say></p><div data-slot="ask"></div>`;

export const waitView = () => html`<p class="board-state" role="status">${A.whereWait}</p>`;
/** A new recording is not made from a phone: said once, in one line. */
export const phoneView = () => html`<p class="board-state">${A.phone}</p>`;

/** The question when he leaves while files are on their way: Stay is first and the default. */
export const leaveView = (n) => html`<dialog class="rec-leave" role="alertdialog" aria-labelledby="add-lt" aria-describedby="add-lb"><h2 id="add-lt">${A.leave.title}</h2><p id="add-lb">${n === 1 ? A.leave.one : fmt(A.leave.many, { n })}</p><div class="rec-row"><button type="button" class="btn k" data-add="stay">${A.leave.stay}</button><button type="button" class="btn" data-add="leave">${A.leave.go}</button></div></dialog>`;
