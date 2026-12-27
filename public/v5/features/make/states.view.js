// App v5 P1D (PR D4): the Make screen's other states. Pure: the loading skeleton, a load error with Retry and a Fix, a
// recording-first video (Open Edit), a video with no script (Open Script), and the bands over the board (C: is low,
// this PC could not be checked, a refresh that failed). Every failure says what to do; never a raw code.
import { html } from '../../core/html.js';
import { icon } from '../../ui/icons.js';
import { STRINGS } from '../../strings/en.js';

const M = STRINGS.make;
const enc = encodeURIComponent;
const SKELETON_CARDS = 8;

/** Grey 9:16 cards that hold the place of the shots while the answer loads (no fake frames). */
export const loadingView = () => html`<div class="wrap make-page" aria-busy="true"><p class="mk-sr" role="status">${M.loading}</p>
<div class="mk-skel-head"></div><div class="mk-board mk-skel"><ul class="mk-shots mk-n8">${Array.from({ length: SKELETON_CARDS }, () => html`<li class="mk-cell"><span class="fr mk-fr mk-ghost"></span><span class="mk-gline"></span></li>`)}</ul></div></div>`;

/** A load that failed: the server's plain words, a Fix sentence, Try again and the way back. */
export const errorView = (message) => html`<div class="wrap make-page"><div class="board-state mk-state" role="alert">${icon('warn')}<div><b>${message}</b><p class="mk-fix"><b>${M.state.fix}</b> ${M.loadFix}</p></div><button type="button" class="btn sm" data-act="reload">${M.retry}</button><a class="btn sm q" href="#/videos">${M.back}</a></div></div>`;

const STATES = Object.freeze({
  recording: { words: M.recording, href: (id) => `#/edit/${enc(id)}` },
  no_script: { words: M.noScript, href: (id) => `#/script/${enc(id)}` },
  no_lines: { words: M.noLines, href: (id) => `#/script/${enc(id)}` },
});

/** A video this screen does not make shots for (yet): what it is and the one place to go instead. '' for a ready video. */
export function stateView(state) {
  const s = STATES[state.state];
  if (!s) return '';
  return html`<div class="board-state mk-state" role="status"><div><b>${s.words.title}</b><p>${s.words.message}</p></div><a class="btn sm k" href="${s.href(state.id)}">${s.words.fix}${icon('arrow', { small: true })}</a></div>`;
}

const band = (cls, title, fix) => html`<div class="mk-band ${cls}" role="status">${icon('warn', { small: true })}<b>${title}</b>${fix ? html`<span><b>${M.state.fix}</b> ${fix}</span>` : ''}</div>`;

/** The "needs a new OK" strip of Next: Check (the same strip as the Post screen, css/post.css .confirm): the server's words, two visible buttons.
 *  data-q says which question it is, so the press guard never takes the 3D question's buttons for the looks question's. */
const confirmStrip = ({ message, fix, threeD }, editable) => html`<div class="confirm" role="alert"><b>${message}</b><span>${fix || M.confirmFix}</span><div class="acts"><button type="button" class="btn sm k" data-act="apply-confirm" data-q="${threeD ? '3d' : 'looks'}">${editable ? M.confirmYesEdit : M.confirmYes}</button><button type="button" class="btn sm" data-act="apply-cancel" data-q="${threeD ? '3d' : 'looks'}">${M.confirmNo}</button></div></div>`;

/** ui = { pollError, pollFix, error, confirm }. The C: band names the server's own words; the PC band shows when the checks did not load. */
export function bandsView(state, { pollError = '', pollFix = '', error = null, confirm = null } = {}) {
  const bands = [
    state.pc.diskBlocked ? band('warn', M.diskLow, [state.pc.diskBlocked.message, state.pc.diskBlocked.fix].filter(Boolean).join(' ')) : '',
    state.pc.checked ? '' : band('warn', M.pcUnchecked, M.pcUncheckedFix),
    pollError ? band('bad', pollError, pollFix || M.fixGeneric) : '',
    error?.where === 'next' ? band('bad', error.message, error.fix || M.fixGeneric) : '',
    confirm ? confirmStrip(confirm, state.editable) : '',
  ].filter((b) => b !== '');
  return bands.length ? html`<div class="mk-bands">${bands}</div>` : '';
}
