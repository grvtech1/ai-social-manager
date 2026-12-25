// UI3 step 9 (S4): the editing parts of a picture post as markup. Quiet by default: one clear button opens the fields of the slide on show, and the
// caption is edited where it stands. Pure: the editor's view in, markup out; no style attributes, every typed character escaped. The status line, the
// Undo and Redo buttons and the counter are slots the page fills on its own (a key never redraws the fields): statusView, histView, countView.
import { html } from '../../core/html.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';

const E = PIC.edit;

const fieldView = (f) => {
  const common = html`class="pic-in pic-field" id="pic-f-${f.name}" data-field="${f.name}" autocomplete="off"${f.lang ? html` lang="${f.lang}"` : ''}`;
  const box = f.multiline
    ? html`<textarea ${common} rows="${f.list ? 4 : 3}">${f.value}</textarea>`
    : html`<input type="text" ${common} value="${f.value}">`;
  return html`<label class="pic-lab" for="pic-f-${f.name}">${f.label}</label>${box}`;
};

/** The text of the slide on show. Nothing at all while the editor is closed. */
export function fieldsView(v) {
  if (!v.open) return '';
  const { index, total, fields } = v.slide;
  const body = fields.length ? fields.map(fieldView) : html`<p class="muted">${E.noFields}</p>`;
  return html`<fieldset class="pic-fields"><legend class="pic-h">${fmt(E.fieldsLabel, { n: index + 1 })} · ${fmt(E.slideOf, { n: index + 1, total })}</legend>${body}</fieldset>`;
}

const openButton = (v) => {
  if (v.locked) return html`<p class="pic-lock">${E.lock.line}</p><button type="button" class="btn sm" data-edit="unlock" data-focus="edit-open">${E.lock.change}</button>`;
  return v.open
    ? html`<button type="button" class="btn sm" data-edit="done" data-focus="edit-open">${E.done}</button>`
    : html`<button type="button" class="btn sm" data-edit="open" data-focus="edit-open">${E.open}</button>`;
};

/** The section above the caption. `v` = the editor's view(). The slots are empty here: the page fills them (see statusView, histView). */
export function editView(v) {
  if (!v.can) return v.why ? html`<section class="pic-edit" id="pic-edit"><p class="muted pic-ro">${v.why}</p></section>` : '';
  return html`<section class="pic-edit" id="pic-edit" aria-label="${E.open}"><div class="pic-edit-top">${openButton(v)}<div class="pic-hist" id="pic-hist"></div></div>
<div class="pic-status" id="pic-status" aria-live="polite"></div><div id="pic-fields">${fieldsView(v)}</div>${conflictView(v)}</section>`;
}

/** The caption in place: the same place and heading as the caption he reads, as a box. */
export function captionEditView(v) {
  const c = v.caption;
  return html`<section class="pic-caption" aria-labelledby="pic-cap-h"><h2 id="pic-cap-h" class="pic-h">${E.captionLabel}</h2>
<textarea class="pic-in pic-field pic-caption-in" id="pic-f-caption" data-field="caption" rows="6" autocomplete="off" aria-describedby="pic-count">${c.text}</textarea>
<p class="pic-count-line" id="pic-count"></p>
<label class="pic-lab" for="pic-f-hashtags">${E.tagsLabel}</label><input class="pic-in pic-field" type="text" id="pic-f-hashtags" data-field="hashtags" autocomplete="off" value="${c.tags}">
<p class="muted pic-help">${fmt(E.tagsHelp, { max: c.limit.tags })}</p></section>`;
}

/** How long the caption is, in words; a warning when Instagram would refuse it. */
export function countView(v) {
  const { counts, limit } = v.caption;
  const bad = counts.overCaption || counts.overInstagram;
  return html`<span class="${bad ? 'bad' : ''}">${fmt(E.captionCount, { chars: counts.chars, max: limit.caption })}</span> <span class="${counts.overInstagram ? 'bad' : ''}">${fmt(E.withTags, { n: counts.withTags, max: limit.withTags })}</span>`;
}

/** The status in words (a live region), the notice about brought-back text, a hashtag problem. `status` = statusOf(...). */
export function statusView(status, v) {
  const line = status.text
    ? html`<p class="pic-say-line ${status.kind}" role="${status.alert ? 'alert' : 'status'}">${status.text}</p>${status.action ? html`<button type="button" class="btn sm" data-edit="${status.action.key}" data-focus="edit-retry">${status.action.label}</button>` : ''}`
    : '';
  const notice = v.notice ? html`<p class="muted pic-notice">${v.notice}</p>` : '';
  const tags = v.caption.tagsError ? html`<p class="pic-note">${fmt(E.tagsBad, { why: v.caption.tagsError })}</p>` : '';
  return html`${line}${notice}${tags}`;
}

/** Undo and Redo: two buttons with words. None while there is nothing to go back to or forward to, or the post is locked. */
export function histView(v) {
  if (!v.can || v.locked || !(v.canUndo || v.canRedo)) return '';
  return html`<button type="button" class="btn sm" data-edit="undo" aria-label="${E.undoLabel}"${v.canUndo ? '' : html` disabled`}>${E.undo}</button><button type="button" class="btn sm" data-edit="redo" aria-label="${E.redoLabel}"${v.canRedo ? '' : html` disabled`}>${E.redo}</button>`;
}

/** The post changed under him: what differs, the saved version beside his text, two choices. Nothing when there is no conflict. */
export function conflictView(v) {
  if (!v.conflict) return '';
  const C = E.conflict;
  const rows = v.conflict.changes.length
    ? v.conflict.changes.map((c) => html`<div class="pic-cf-row"><b>${c.where}</b><p><span class="muted">${C.theirs}</span> ${c.theirs}</p><p><span class="muted">${C.mine}</span> ${c.mine}</p></div>`)
    : html`<p>${C.same}</p>`;
  return html`<div class="pic-conflict" role="group" aria-labelledby="pic-cf-h"><h3 id="pic-cf-h" class="pic-cf-title">${C.title}</h3><p>${C.body}</p>${rows}
<div class="pic-cf-acts"><button type="button" class="btn k" data-edit="keep" data-focus="cf-keep">${C.keep}</button><button type="button" class="btn" data-edit="use" data-focus="cf-use">${C.use}</button></div></div>`;
}

/** The two questions of editing, in native dialogs: change an approved post (it takes the approval back) and leave with text that is not saved. */
export function editAskView(v) {
  if (v.ask === 'unlock') {
    const L = E.lock;
    return html`<dialog class="pic-dlg" id="pic-edit-dialog" role="alertdialog" aria-labelledby="pic-ed-t" aria-describedby="pic-ed-b"><h2 id="pic-ed-t">${L.title}</h2><p id="pic-ed-b">${L.body}</p>
<div class="pic-dlg-acts"><button type="button" class="btn" data-edit="unlock-stay">${L.stay}</button><button type="button" class="btn k" data-edit="unlock-go">${L.go}</button></div></dialog>`;
  }
  if (v.ask === 'leave') {
    const L = E.leave;
    return html`<dialog class="pic-dlg" id="pic-edit-dialog" role="alertdialog" aria-labelledby="pic-ed-t" aria-describedby="pic-ed-b"><h2 id="pic-ed-t">${L.title}</h2><p id="pic-ed-b">${L.body}</p>
<div class="pic-dlg-acts"><button type="button" class="btn" data-edit="leave-stay">${L.stay}</button><button type="button" class="btn k" data-edit="leave-go">${L.go}</button></div></dialog>`;
  }
  return '';
}
