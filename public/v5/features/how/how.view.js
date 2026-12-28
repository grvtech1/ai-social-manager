// "How it looks": the choices as strips of paper beside the drawing, and the strip at the foot with the one press. Pure:
// model in, markup out.
import { html } from '../../core/html.js';
import { placeNames } from '../../core/place-names.js';
import { fmt } from '../../strings/en.js';
import { HOW as W } from '../../strings/en.how.js';
import { REMAKE } from '../../strings/en.remake.js';
import { icon } from '../../ui/icons.js';
import { CARDS, LOOKS, ORDERS, ROOMS, controlsOf, effective, endsOk } from './how.model.js';
import { cardPrint } from './how.sketch.js';
import { toEditView } from '../script/ways.view.js';
import { stageTrackView } from '../post/post.view.js';

const off = (yes) => (yes ? html` aria-disabled="true"` : '');

export const topView = ({ back, title = '', lang = '', id = '' }) => html`<div class="ptop hw-top"><a class="back" href="${back.href}">${icon('back', { small: true })}${back.label}</a><h1 class="vt"${lang ? html` lang="${lang}"` : ''}>${title}</h1>${stageTrackView(1, { links: { 0: `#/script/${encodeURIComponent(id)}`, 2: `#/edit/${encodeURIComponent(id)}` }, ahead: true })}</div>`;
export const headView = () => html`<header class="hw-head"><h2>${W.title}</h2><p>${W.intro}</p></header>`;
export const loadingView = () => html`<div class="board-state" role="status"><span>${W.loading}</span></div>`;
export const failedView = (problem) => html`<div class="board-state hw-wide" role="alert"><b>${problem.message}</b>${problem.fix ? html`<span>${problem.fix}</span>` : null}${problem.final ? html`<a class="btn" href="#/videos">${W.videos}</a>` : html`<button type="button" class="btn" data-act="reload" data-focus="reload">${W.again}</button>`}</div>`;
export const blockView = (block) => html`<div class="board-state hw-wide" role="status"><span>${block.text}</span>${block.href ? html`<a class="btn" href="${block.href}">${block.words}</a>` : null}</div>`;

/** One choice among a few, as words on paper; the chosen one has the marker drawn under it. */
const option = (name, value, label, on, extra = '') => html`<label class="hw-opt"><input type="radio" name="${name}" value="${value}" data-focus="${name}-${value}"${on ? html` checked` : ''}>${extra}<span>${label}</span></label>`;
const strip = (name, title, body, note = null) => html`<div class="hw-strip hw-s-${name}" role="radiogroup" aria-labelledby="hw-t-${name}"><p class="hw-title" id="hw-t-${name}">${title}</p><div class="hw-opts">${body}</div>${note ? html`<p class="hw-note">${note}</p>` : null}</div>`;

export function whoView(screen, draft) {
  const avatar = draft.mode === 'avatar' ? `${W.who.marked}${screen.copiedVoice ? ` ${W.who.copied}` : ''}` : null;
  const name = draft.mode === 'none' ? null : screen.files[draft.mode]?.original_name;
  const file = name ? html`<span class="hw-file">${fmt(W.who.file, { name })}</span> ` : null;
  return strip('mode', W.who.title, screen.modes.map((m) => option('mode', m, W.who[m], draft.mode === m)), file || avatar ? html`${file}${avatar}` : null);
}

/** The slider has no value in its markup: the route sets it, so that dragging is never interrupted by a redraw. */
export const standView = (screen, draft) => (controlsOf(screen, draft).stand
  ? html`<div class="hw-strip hw-stand"><label for="hw-stand">${W.stand.title}</label><div class="hw-slide"><span aria-hidden="true">${W.stand.lower}</span><input id="hw-stand" type="range" name="focusY" min="0" max="1" step="0.02" aria-label="${W.stand.label}" data-focus="focusY"><span aria-hidden="true">${W.stand.higher}</span></div></div>`
  : html``);

/** `held`: why the slider moves nothing in the drawing (sketch.model.js heldAt), or ''. */
export const standNote = (held, studio) => (studio || held ? html`<p class="hw-note">${studio ? W.stand.studio : W.stand[held]}</p>` : html``);

/** Behind him, his recording's look and the half screen's order: only what means something for this draft. */
export function himView(screen, draft) {
  const can = controlsOf(screen, draft);
  const now = effective(screen, draft);
  const room = can.room ? strip('background', W.room.title, ROOMS.map((v) => option('background', v, W.room[v], now.background === v)),
    now.background === 'studio' ? html`${W.room.note} ${W.room.picture} <a class="link" href="#/files">${W.openFiles}</a>` : null) : null;
  const looks = can.look ? strip('look', W.look.title, LOOKS.map((v) => option('look', v, W.look[v], now.look === v))) : null;
  const order = can.order ? strip('splitOrder', W.order.title, ORDERS.map((v) => option('splitOrder', v, W.order[v], now.splitOrder === v))) : null;
  return html`${room}${looks}${order}`;
}

export function linesView(screen, draft, lang = '') {
  const can = controlsOf(screen, draft);
  if (can.allHalf) return html`<div class="hw-strip"><p class="hw-title">${W.lines.title}</p><p class="hw-note">${W.lines.allHalf}</p></div>`;
  if (!can.first) return html``;
  const now = effective(screen, draft);
  if (!can.lines.length) return html`<div class="hw-strip"><p class="hw-title">${W.lines.title}</p><p class="hw-note">${W.lines.none}</p></div>`;
  return html`<div class="hw-strip"><p class="hw-title">${W.lines.title}</p><ol class="hw-lines">${can.lines.map((line) => html`<li class="${draft.view === `line:${line.id}` ? 'seen' : ''}"><button type="button" class="hw-words" data-act="see" data-line="${line.id}" data-focus="see-${line.id}"><b>${fmt(W.lines.line, { n: line.n })}</b> <q${lang ? html` lang="${lang}"` : ''}>${line.words}</q></button><div class="hw-pair" role="radiogroup" aria-label="${fmt(W.lines.group, { n: line.n })}">${['half', 'full'].map((v) => option(`line:${line.id}`, v, W.lines[v], now.showOf(line) === v))}</div></li>`)}</ol></div>`;
}

export function cardsView(screen, draft) {
  const now = effective(screen, draft);
  return strip('cardStyle', W.cards.title, CARDS.map((v) => option('cardStyle', v, W.cards[v], now.cardStyle === v, cardPrint(v === 'auto' ? screen.autoCard : v))));
}

export function firstView(screen, draft) {
  if (!controlsOf(screen, draft).first) return html``;
  const { coldOpen } = effective(screen, draft);
  const options = [
    option('coldOpen', 'off', W.first.face, coldOpen === null),
    screen.openers.length ? option('coldOpen', 'auto', W.first.auto, coldOpen === 'auto') : null,
    screen.openers.map((o) => option('coldOpen', o.id, fmt(W.first.line, { n: o.n }), coldOpen === o.id)),
  ];
  const note = !screen.openers.length ? W.first.none : coldOpen === 'auto' && screen.coldMode === 'off' ? W.first.off : null;
  return strip('coldOpen', W.first.title, options, note);
}

/** What the press would end or start that he must say yes to, as the check found it (money and auto-post in Check's words). */
function costs(check) {
  const P = W.press;
  return [
    endsOk(check) ? (check.waitingPostIds?.length ? P.endsOkPosts : P.endsOk) : null,
    check?.paidVoice ? REMAKE.paid : null,
    check?.autoPost ? REMAKE.autoOn : null,
  ].filter(Boolean);
}

/** What the press starts and ends, one sentence after another. `ui.check` is the server's answer for exactly these choices. */
export function sayPress(screen, draft, ui, somethingChanged) {
  const P = W.press;
  if (!screen.laptop) return [P.phone];
  if (!somethingChanged) return [ui.done ?? P.nothing];
  if (ui.checkError) return [ui.checkError];
  if (!ui.check) return [P.checking];
  if (ui.check.unchanged) return [P.same];
  const { waitingFor, appVoice, endsPlanOk } = ui.check;
  return [
    waitingFor ? fmt(P.waits, { what: placeNames(waitingFor) }) : P.starts,
    appVoice ? P.appVoice : null,
    endsPlanOk ? P.endsPlan : null,
    ...costs(ui.check),
  ].filter(Boolean);
}

export function pressView(screen, draft, ui, somethingChanged) {
  const P = W.press;
  const says = sayPress(screen, draft, ui, somethingChanged);
  const ready = screen.laptop && somethingChanged && ui.check && !ui.check.unchanged && !ui.checkError;
  const openCheck = ui.done && !somethingChanged ? html`<a class="btn k" href="#/review/${encodeURIComponent(screen.id)}">${W.openCheck}</a>` : null; // after a save: the next step
  // with nothing changed (or on the phone) there is nothing to press: the sentence says why, in place of a grey button
  const use = screen.laptop && somethingChanged ? html`<button type="button" class="btn y" data-act="use" data-focus="use"${off(!ready || ui.saving)}>${ui.saving ? P.saving : P.use}</button>` : null;
  const error = ui.saveError ? html`<p class="hw-said bad" role="alert">${ui.saveError}${toEditView({ toEdit: ui.toEdit ? screen.id : null })}</p>` : null;
  if (ui.asking) {
    return html`${error}<div class="hw-ask" role="alertdialog" aria-labelledby="hw-ask-t"><p id="hw-ask-t">${costs(ui.check).map((s) => html`<span>${s}</span> `)}${P.ask}</p><button type="button" class="btn y" data-act="anyway" data-focus="anyway">${P.anyway}</button><button type="button" class="btn" data-act="back" data-focus="back">${P.keep}</button></div>`;
  }
  return html`${error}<div class="hw-foot"><p class="hw-say">${says.map((s) => html`<span>${s}</span> `)}</p>${openCheck}${somethingChanged ? html`<button type="button" class="btn" data-act="reset" data-focus="reset">${P.reset}</button>` : null}${use}</div>`;
}

export const leaveView = () => html`<div class="hw-ask hw-leave" role="alertdialog" aria-labelledby="hw-leave-t"><p id="hw-leave-t">${W.leave.text}</p><button type="button" class="btn" data-act="leave-yes" data-focus="leave-yes">${W.leave.yes}</button><button type="button" class="btn k" data-act="leave-no" data-focus="leave-no">${W.leave.no}</button></div>`;
