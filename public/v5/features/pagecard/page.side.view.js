// "Show a web page", the slip beside the print: his marks, the stamps, how big it is in the video, three small frames, and the way
// to put it on the line (his own look first). Pure.
import { html } from '../../core/html.js';
import { ownFile } from '../../core/own-path.js';
import { fmt } from '../../strings/en.js';
import { PAGECARD as W } from '../../strings/en.pagecard.js';
import { frameBlock, MOST_MARKS, MOST_STAMPS, needsLook, putBlock, signOf, STAMP_KINDS } from './page.model.js';

const off = (yes) => (yes ? html` aria-disabled="true"` : '');
const option = (value, words, chosen) => html`<option value="${value}"${value === chosen ? html` selected` : ''}>${words}</option>`;

function markRow(mark, i, at, said) {
  const n = i + 1;
  return html`<li class="pc-mark${at === false ? ' missing' : ''}"><div class="pc-mark-top"><p><b class="pc-n">${n}</b> <q>${mark.text}</q></p><button type="button" class="link pc-remove" data-act="remove-mark" data-i="${i}" data-focus="remove-${i}" aria-label="${fmt(W.removeMark, { n })}">${W.remove}</button></div>${at === false ? html`<p class="pc-why bad">${W.missing}</p>` : null}<div class="pc-row">
<label class="pc-small"><span>${W.style}</span><select data-mark-style="${i}" data-focus="style-${i}">${option('marker', W.marker, mark.style)}${option('box', W.box, mark.style)}</select></label>
<label class="pc-small"><span>${W.when}</span><select data-mark-word="${i}" data-focus="word-${i}">${option('', W.spread, mark.word)}${said.map((word) => option(word, word, mark.word))}</select></label></div></li>`;
}

function marksView(screen, draft, places, ui) {
  return html`<section class="pc-part" aria-labelledby="pc-marks-h"><h3 id="pc-marks-h">${W.marks}</h3>
${draft.marks.length ? html`<ol class="pc-marks">${draft.marks.map((m, i) => markRow(m, i, places === null ? null : places[i] !== null && places[i], screen.said))}</ol>` : html`<p class="pc-why">${W.noMarks}</p>`}
${ui.pickSaid && ui.pickShown ? html`<p class="pc-said">${ui.pickSaid}${draft.first !== null ? html` <button type="button" class="link" data-act="restart" data-focus="restart">${W.cancelFirst}</button>` : null}</p>` : null}
${draft.marks.length < MOST_MARKS ? html`<div class="pc-typed"><label class="pc-field"><span>${W.typeLabel}</span><input type="text" name="typed" value="${ui.typed}" maxlength="300" autocomplete="off" data-focus="typed"></label><button type="button" class="btn sm" data-act="add-typed" data-focus="add-typed">${W.typeAdd}</button></div>` : null}</section>`;
}

function stampsView(draft) {
  const row = (s, i) => html`<li class="pc-stamp-row"><input type="text" class="k-${s.kind}" maxlength="28" value="${s.text}" data-stamp-text="${i}" data-focus="stamp-${i}" aria-label="${fmt(W.stampWords, { n: i + 1 })}"><select data-stamp-kind="${i}" data-focus="kind-${i}" aria-label="${fmt(W.stampKind, { n: i + 1 })}">${STAMP_KINDS.map((k) => option(k, W.kinds[k], s.kind))}</select><button type="button" class="link pc-remove" data-act="remove-stamp" data-i="${i}" data-focus="unstamp-${i}" aria-label="${fmt(W.removeStamp, { n: i + 1 })}">${W.remove}</button></li>`;
  return html`<section class="pc-part" aria-labelledby="pc-stamps-h"><h3 id="pc-stamps-h">${W.stamps}</h3>${draft.stamps.length ? html`<ul class="pc-stamps">${draft.stamps.map(row)}</ul>` : html`<p class="pc-why">${W.stampsHint}</p>`}${draft.stamps.length < MOST_STAMPS ? html`<button type="button" class="btn sm" data-act="add-stamp" data-focus="add-stamp">${W.stampAdd}</button>` : null}</section>`;
}

function bigView(screen, draft, page) {
  const radio = (value, words) => html`<label class="pc-check"><input type="radio" name="show" value="${value}" data-focus="show-${value}"${draft.show === value ? html` checked` : ''}><span>${words}</span></label>`;
  const box = (name, words, on) => html`<label class="pc-check"><input type="checkbox" name="${name}" data-focus="${name}"${on ? html` checked` : ''}><span>${words}</span></label>`;
  const hides = (page?.blurred?.pii?.length ?? 0) + (page?.blurred?.images?.length ?? 0) + (page?.blurred?.fields?.length ?? 0) > 0;
  const size = screen.faceFirst ? html`<section class="pc-part" aria-labelledby="pc-big-h"><h3 id="pc-big-h">${W.big}</h3><fieldset class="pc-show"><legend class="sr">${W.big}</legend>${radio('half', W.half)}${radio('full', W.fullScreen)}</fieldset></section>` : null;
  return html`${size}<section class="pc-part" aria-labelledby="pc-hide-h"><h3 id="pc-hide-h">${W.hiddenHead}</h3>${box('blurImages', W.blur, draft.blurImages)}${box('coverFields', W.cover, draft.coverFields)}${hides ? html`<p class="pc-why">${W.hidden}</p>` : null}${draft.type || draft.click ? html`<p class="pc-why">${W.alsoKept}</p>` : null}</section>`;
}

function framesView(draft, places, ui) {
  const why = frameBlock(draft, places);
  const frames = ui.frames;
  const stale = frames && frames.sign !== signOf(draft);
  return html`<section class="pc-part" aria-labelledby="pc-look-h"><h3 id="pc-look-h">${W.look}</h3>
<button type="button" class="btn sm" data-act="frames" data-focus="frames"${off(ui.busy || why)}${ui.busy === 'frames' ? html` aria-busy="true"` : ''}${why ? html` aria-describedby="pc-frames-why"` : ''}>${W.framesButton}</button>
${why ? html`<p class="pc-why" id="pc-frames-why">${why}</p>` : null}${ui.busy === 'frames' ? html`<p class="pc-said wait">${W.looking}</p>` : null}${ui.framesError ? html`<p class="pc-said bad">${ui.framesError}</p>` : null}
${frames ? html`<div class="pc-frames${stale ? ' stale' : ''}">${frames.files.filter((f) => ownFile(f)).map((f, i) => html`<a href="${f}" target="_blank" rel="noopener" data-focus="frame-${i}"><img src="${f}" alt="${fmt(W.frameAlt, { n: i + 1 })}" width="108" height="192"></a>`)}</div><p class="pc-why">${stale ? W.stale : fmt(frames.full ? W.framesFull : W.framesHalf, { s: frames.seconds })}</p>${!stale && frames.missing.length ? html`<p class="pc-why bad">${fmt(W.previewMissing, { list: frames.missing.join(', ') })}</p>` : null}` : null}</section>`;
}

function putView(screen, draft, places, ui, from) {
  const why = putBlock(screen, draft, places);
  const open = places !== null;
  const look = !open || !draft.asset ? null : needsLook(draft)
    ? html`<label class="pc-check pc-privacy"><input type="checkbox" name="looked" data-focus="looked"${draft.looked ? html` checked` : ''}><span>${W.privacy}</span></label><p class="pc-why">${W.privacyHint}</p>`
    : html`<p class="pc-why">${W.looked}</p>`;
  const ask = ui.ask === 'put' ? html`<section class="confirm pc-ask" role="group" aria-labelledby="pc-ask-h" aria-describedby="pc-ask-l"><b id="pc-ask-h">${W.ask.title}</b><span id="pc-ask-l">${W.ask.line}</span><div class="acts"><button type="button" class="btn sm" data-act="ask-no" data-ask="no" data-focus="ask-no">${W.ask.keep}</button><button type="button" class="btn sm y" data-act="ask-go" data-focus="ask-go">${W.ask.go}</button></div></section>` : null;
  return html`<section class="pc-part pc-put">${screen.laptop && from === 'edit' ? html`<p class="pc-why">${W.whenNext}</p>` : null}${screen.laptop ? look : null}
${ui.putError ? html`<p class="pc-said bad">${ui.putError}</p>` : null}
${ask ?? html`${screen.laptop ? html`<button type="button" class="btn y pc-main" data-act="put" data-focus="put"${off(ui.busy || why)}${ui.busy === 'put' ? html` aria-busy="true"` : ''}${why ? html` aria-describedby="pc-put-why"` : ''}>${ui.busy === 'put' ? W.putting : W.put}</button>` : null}${why ? html`<p class="pc-why" id="pc-put-why">${why}</p>` : null}`}</section>`;
}

/** The question before he leaves with marks that are not on the line. */
export const leaveView = () => html`<section class="confirm pc-leave" role="group" aria-labelledby="pc-leave-h" aria-describedby="pc-leave-l"><b id="pc-leave-h">${W.leave.title}</b><span id="pc-leave-l">${W.leave.line}</span><div class="acts"><button type="button" class="btn sm" data-act="leave-no" data-ask="no" data-focus="leave-no">${W.leave.keep}</button><button type="button" class="btn sm y" data-act="leave-go" data-focus="leave-go">${W.leave.go}</button></div></section>`;

/** The whole slip. `places` = where each mark stands on the open picture, or null while it is not open. `from` = the screen he came from. */
export function sideView(screen, draft, page, places, ui, from) {
  if (!draft.asset) return null;
  return html`${marksView(screen, draft, places, ui)}${stampsView(draft)}${bigView(screen, draft, page)}${framesView(draft, places, ui)}${putView(screen, draft, places, ui, from)}`;
}
