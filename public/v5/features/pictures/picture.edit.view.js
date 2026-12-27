// UI3 step 9 (S4): the editing parts of a picture post as markup. Quiet by default: one clear button opens the fields of the slide on show, and the
// caption is edited where it stands. While the fields are open the bar at the bottom holds only the save status, Undo, Redo and Done (Approve and Reject
// are back after Done). Pure: the editor's view in, markup out; no style attributes, every typed character escaped. The status line, Undo and Redo and
// the counter are slots the page fills on its own (a key never redraws the fields): statusView, histView, countView.
import { html } from '../../core/html.js';
import { PIC } from '../../strings/en.pictures.js';
import { MAKE } from '../../strings/en.pictures-make.js';
import { fmt } from '../../strings/en.js';

const E = PIC.edit;
const STARS = /\*[^*\s][^*]*\*/;
const num = (n) => Number(n).toLocaleString('en-US');

/** One line is a box that grows with its text (the end is never cut off); Enter does not add a second line (picture.edit.wire.js). */
const fieldView = (f, hint) => {
  const common = html`class="pic-in pic-field" id="pic-f-${f.name}" data-field="${f.name}" autocomplete="off" aria-describedby="pic-note-${f.name}"${f.lang ? html` lang="${f.lang}"` : ''}`;
  const rows = f.multiline ? (f.list ? 4 : 3) : Math.min(6, Math.max(1, Math.ceil(String(f.value).length / 26)));
  const box = html`<textarea ${common} rows="${rows}"${f.multiline ? '' : html` data-one="1"`}>${f.value}</textarea>`;
  return html`<label class="pic-lab" for="pic-f-${f.name}">${f.label}</label>${box}<p class="pic-field-note" id="pic-note-${f.name}" data-note="${f.name}"></p>${hint ? html`<p class="muted pic-help">${E.starHint}</p>` : ''}`;
};

/** Slides the text has and the pictures do not (the picture is not drawn yet): said in words, never a second total. */
export const noPictureLine = (v) => {
  const { from, to } = v.slide.missing ?? {};
  if (!from) return '';
  return from === to ? fmt(E.noPicture, { n: from }) : fmt(E.noPictures, { from, to });
};

/** The page shows fewer pictures than there are slides: the text panel walks over the slides itself. */
const walkView = (index, total) => html`<div class="pic-walk"><button type="button" class="btn sm" data-edit="text-prev" data-focus="walk-prev"${index === 0 ? html` disabled` : ''}>${E.walkPrev}</button><button type="button" class="btn sm" data-edit="text-next" data-focus="walk-next"${index >= total - 1 ? html` disabled` : ''}>${E.walkNext}</button></div>`;

/** The text of the slide on show. Nothing at all while the editor is closed. */
export function fieldsView(v) {
  if (!v.open) return '';
  const { fields, index, total, walk } = v.slide;
  const starAt = fields.findIndex((f) => STARS.test(String(f.value)));
  const body = fields.length ? fields.map((f, i) => fieldView(f, i === starAt)) : html`<p class="muted">${E.noFields}</p>`;
  const gap = noPictureLine(v);
  return html`<fieldset class="pic-fields"><legend class="pic-h">${walk ? fmt(E.walkLegend, { n: index + 1, total }) : E.fieldsLabel}</legend>${walk ? walkView(index, total) : ''}${gap ? html`<p class="muted pic-help">${gap}</p>` : ''}${body}</fieldset>`;
}

/** The two ways in: the text, the slides (an approved post asks first to take the approval back). While one is open, Done sits in the bar (editBarView). */
const openButtons = (v) => html`${v.locked ? html`<p class="pic-lock">${E.lock.line}</p>` : ''}<button type="button" class="btn sm" data-edit="${v.locked ? 'unlock' : 'open'}" data-focus="edit-open">${E.open}</button>${v.single ? '' : html`<button type="button" class="btn sm" data-edit="${v.locked ? 'unlock-slides' : 'slides'}" data-focus="slides-open"${v.waiting ? html` disabled` : ''}>${v.waiting ? MAKE.slides.waiting : MAKE.slides.open}</button>`}`;

/** The section above the caption. `v` = the editor's view(). The slots are empty here: the page fills them (see statusView, histView). */
export function editView(v) {
  if (!v.can) return v.why ? html`<section class="pic-edit" id="pic-edit"><p class="muted pic-ro">${v.why}</p></section>` : '';
  if (v.open) return html`<section class="pic-edit" id="pic-edit" aria-label="${E.open}">${conflictView(v)}<div id="pic-notice"></div><div id="pic-fields">${fieldsView(v)}</div></section>`;
  return html`<section class="pic-edit" id="pic-edit" aria-label="${E.open}"><div class="pic-edit-top">${openButtons(v)}<div class="pic-hist" id="pic-hist"></div></div>
<div class="pic-status" id="pic-status" aria-live="polite"></div><div id="pic-notice"></div><div id="pic-fields"></div></section>`;
}

/** The bar while the text or the slides are open: the status in words, Undo, Redo and Done. Null when the bar is the usual one. */
export function editBarView(v) {
  if (!v.can || !(v.open || v.arranging)) return null;
  return html`<div class="pic-bar-in pic-edit-bar"><div class="pic-status" id="pic-status" aria-live="polite"></div>${v.arranging ? html`<p class="muted pic-bar-idle">${MAKE.slides.saves}</p>` : ''}<div class="pic-bar-acts"><div class="pic-hist" id="pic-hist"></div><button type="button" class="btn k" data-edit="done" data-focus="${v.arranging ? 'slides-open' : 'edit-open'}">${E.done}</button></div></div>`;
}

/** The caption in place: the same place and heading as the caption he reads, as a box. */
export function captionEditView(v) {
  const c = v.caption;
  return html`<section class="pic-caption" aria-labelledby="pic-cap-h"><h2 id="pic-cap-h" class="pic-h">${E.captionLabel}</h2>
<textarea class="pic-in pic-field pic-caption-in" id="pic-f-caption" data-field="caption" rows="6" autocomplete="off" aria-describedby="pic-count pic-note-caption">${c.text}</textarea>
<p class="pic-field-note" id="pic-note-caption" data-note="caption"></p><p class="pic-count-line" id="pic-count"></p>
<label class="pic-lab" for="pic-f-hashtags">${E.tagsLabel}</label><input class="pic-in pic-field" type="text" id="pic-f-hashtags" data-field="hashtags" autocomplete="off" aria-describedby="pic-note-hashtags" value="${c.tags}"><p class="pic-field-note" id="pic-note-hashtags" data-note="hashtags"></p>
<p class="muted pic-help">${fmt(E.tagsHelp, { max: c.limit.tags })}</p></section>`;
}

/** How long the caption is, in one number (hashtags included, what Instagram counts). The caption's own limit only when it is close or broken. */
export function countView(v) {
  const { counts, limit } = v.caption;
  const near = (n, max) => n >= max * 0.9;
  const main = html`<span class="${counts.overInstagram ? 'bad' : ''}">${fmt(E.countMain, { n: num(counts.withTags), max: num(limit.withTags) })}</span>`;
  const alone = counts.overCaption || near(counts.chars, limit.caption)
    ? html` <span class="${counts.overCaption ? 'bad' : ''}">${fmt(E.countAlone, { chars: num(counts.chars), max: num(limit.caption) })}</span>`
    : '';
  return html`${main}${alone}`;
}

/** The status in words (a live region) and its one way on. `status` = statusOf(...). */
export function statusView(status) {
  if (!status.text) return '';
  return html`<p class="pic-say-line ${status.kind}" role="${status.alert ? 'alert' : 'status'}">${status.text}</p>${status.action ? html`<button type="button" class="btn sm" data-edit="${status.action.key}" data-focus="edit-retry">${status.action.label}</button>` : ''}`;
}

/** The notice about text that was brought back. */
export const noticeView = (v) => (v.notice ? html`<p class="muted pic-notice">${v.notice}</p>` : '');

/** What is said under a box: a count near the limit, or why the text is refused. `note` = { text, bad } or nothing. */
export const noteView = (note) => (note ? html`<span class="${note.bad ? 'bad' : 'muted'}">${note.text}</span>` : '');

/** Undo and Redo: two buttons with words. None while there is nothing to go back to or forward to, or the post is locked. */
export function histView(v) {
  if (!v.can || v.locked || !(v.canUndo || v.canRedo)) return '';
  return html`<button type="button" class="btn sm" data-edit="undo" data-focus="undo" aria-label="${E.undoLabel}"${v.canUndo ? '' : html` disabled`}>${E.undo}</button><button type="button" class="btn sm" data-edit="redo" data-focus="redo" aria-label="${E.redoLabel}"${v.canRedo ? '' : html` disabled`}>${E.redo}</button>`;
}

/** The post changed under him: what differs, the saved version beside his text, two choices. At the top of the panel. Nothing when there is no conflict. */
export function conflictView(v) {
  if (!v.conflict) return '';
  const C = E.conflict;
  const rows = v.conflict.changes.length
    ? v.conflict.changes.map((c) => html`<div class="pic-cf-row"><b>${c.where}</b><p><span class="muted">${C.theirs}</span> ${c.theirs}</p><p><span class="muted">${C.mine}</span> ${c.mine}</p></div>`)
    : html`<p>${C.same}</p>`;
  return html`<div class="pic-conflict" id="pic-conflict" role="group" tabindex="-1" aria-labelledby="pic-cf-h"><h3 id="pic-cf-h" class="pic-cf-title">${C.title}</h3><p>${C.body}</p>${rows}
<p class="muted pic-cf-help">${C.keepHelp}</p><p class="muted pic-cf-help">${C.useHelp}</p>
<div class="pic-cf-acts"><button type="button" class="btn k" data-edit="keep" data-focus="cf-keep">${C.keep}</button><button type="button" class="btn" data-edit="use" data-focus="cf-use">${C.use}</button></div></div>`;
}

/** The two questions of editing, in native dialogs: change an approved post (it takes the approval back) and leave with text that is not saved. */
export function editAskView(v) {
  if (v.ask === 'unlock') {
    const L = E.lock;
    const slides = v.wants === 'slides';
    const body = slides ? `${L.slidesBody}${v.oneToo ? ` ${L.slidesOne}` : ''}` : L.body;
    return html`<dialog class="pic-dlg" id="pic-edit-dialog" role="alertdialog" aria-labelledby="pic-ed-t" aria-describedby="pic-ed-b"><h2 id="pic-ed-t">${L.title}</h2><p id="pic-ed-b">${body}</p>
<div class="pic-dlg-acts"><button type="button" class="btn" data-edit="unlock-stay">${L.stay}</button><button type="button" class="btn k" data-edit="unlock-go">${slides ? L.slidesGo : L.go}</button></div></dialog>`;
  }
  if (v.ask === 'leave') {
    const L = E.leave;
    return html`<dialog class="pic-dlg" id="pic-edit-dialog" role="alertdialog" aria-labelledby="pic-ed-t" aria-describedby="pic-ed-b"><h2 id="pic-ed-t">${L.title}</h2><p id="pic-ed-b">${L.body}</p>
<div class="pic-dlg-acts"><button type="button" class="btn" data-edit="leave-stay">${L.stay}</button><button type="button" class="btn k" data-edit="leave-go">${L.go}</button></div></dialog>`;
  }
  return '';
}
