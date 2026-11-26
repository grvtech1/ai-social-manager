// v2 Videos fix (9 Nov), group 2: the actions of a video page, next to "Edit video". The everyday ones are buttons (Regenerate, Reject);
// the rare ones are in ONE More menu (pp-menu: keys, phone, 44 px). Each action opens one small dialog (pp-dialog: focus trap, Esc) with
// one plain question and one button; Reject and Cancel say what will happen; Undo is offered where the server can take it back
// (Regenerate while its job has not started; Change time in the route). A few older tools open their own old dialog directly.
import { html, mount } from '../../core/dom.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, fmt, button } from '../../ui/button.js';
import { field } from '../../ui/field.js';
import { createMenu } from '../../ui/pp-menu.js';
import { createDialog, dialogButton } from '../../ui/pp-dialog.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { remakeOptions } from './actions.model.js';
import * as api from './actions.api.js';
import { failText } from '../../core/request.js';

const A = STRINGS.videos.acts;
const PLATFORM = STRINGS.videos.platforms;
const enc = encodeURIComponent;

/** The row under the title: the everyday buttons and the place of the More menu (mountMenu fills it). Nothing when nothing applies. */
export function actionsHtml(m) {
  const a = m.actions;
  if (!a || (!a.row.length && !a.menu.length)) return html``;
  return html`<div class="vd-acts" role="group" aria-label="${A.label}">${a.row.map((id) => button({ label: A.row[id], action: `act-${id}` }))}${a.menu.length ? html`<span class="vd-menu" data-slot="menu"></span>` : ''}</div>`;
}

/** The More menu's entries: plain words, Cancel marked as dangerous, a phone-locked entry says so in its own label. */
export const menuItems = (a) => a.menu.map((id) => Object.freeze({ id, label: a.locked.includes(id) ? A.menu[`${id}Phone`] : A.menu[id], ...(id === 'cancel' ? { danger: true } : {}) }));

/** Builds the More menu into the row of `root`. Returns the pp-menu handle (its button is where focus comes back), or null. */
export function mountMenu(root, m, onSelect) {
  const slot = root.querySelector('.vd-acts [data-slot="menu"]');
  if (!slot || !m.actions?.menu.length) return null;
  const doc = root.ownerDocument;
  const trigger = doc.createElement('span');
  trigger.className = 'vd-menu__t';
  mount(trigger, html`${icon('more')}<span>${A.more}</span>`);
  const menu = createMenu({ label: A.moreLabel, trigger, items: menuItems(m.actions), onSelect, doc });
  slot.append(menu.el);
  return menu;
}

// ---------- the dialogs ----------
const fieldError = (message, selector) => Object.assign(new Error(message), { field: selector });
const enough = (text) => (String(text ?? '').match(/[\p{L}\p{N}]/gu) ?? []).length >= 3;

let errCount = 0;
/**
 * One question, one button. onConfirm(bodyEl) may throw: the message shows in the dialog, which stays open, and focus moves to the field
 * (or the button) the message is about, described by it. No new live region (the page keeps its two; one outside a modal is not read).
 */
function formDialog({ doc, title, body, confirmLabel, keepLabel, danger = false, opener, onConfirm, wire = null }) {
  let sending = false;
  const content = doc.createElement('div');
  content.className = 'vd-dlg';
  mount(content, body);
  wire?.(content);
  const err = doc.createElement('p');
  err.className = 'vd-dlg__err';
  err.id = `vd-dlg-err-${(errCount += 1)}`;
  err.hidden = true;
  content.append(err);
  const describe = (el) => { const ids = (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean); if (!ids.includes(err.id)) el.setAttribute('aria-describedby', [...ids, err.id].join(' ')); };
  const keep = dialogButton(doc, { label: keepLabel, variant: 'quiet', role: 'cancel', onClick: () => { if (!sending) dialog.close(null); } });
  const go = dialogButton(doc, {
    label: confirmLabel, variant: danger ? 'danger' : 'primary', role: 'primary', onClick: async () => {
      if (sending) return;
      sending = true;
      go.setAttribute('aria-busy', 'true');
      err.hidden = true;
      try {
        dialog.close(await onConfirm(content) ?? true);
      } catch (e) {
        err.textContent = e.field ? e.message : failText(e, fmt(A.failed, { why: e.message }));
        err.hidden = false;
        const target = (e.field ? content.querySelector(e.field) : null) ?? go;
        describe(target);
        target.focus();
      } finally {
        sending = false;
        go.removeAttribute('aria-busy');
      }
    },
  });
  const dialog = createDialog({ doc, title, content, footer: [keep, go], danger, opener });
  dialog.open();
  return dialog.closed.then((r) => r ?? null);
}

async function regenerate(ctx) {
  const R = A.regen;
  const options = remakeOptions(ctx.input);
  const ask = html`<div class="vd-dlg__ask" data-ask${attr('hidden', options[0] === 'script' ? null : true)}>${field({ id: 'regen-ask', label: R.ask, type: 'textarea', hint: R.askHint, max: 600 })}</div>`;
  const pick = html`<fieldset class="vd-dlg__pick"><legend class="vd-dlg__q">${R.question}</legend>${options.map((o, i) => html`<label class="vd-dlg__opt"><input type="radio" name="regen-stage" value="${o}"${attr('checked', i === 0 ? true : null)}><span><span class="vd-dlg__name">${R[o]}</span><span class="vd-dlg__say">${R[`${o}Say`]}</span></span></label>`)}</fieldset>`;
  const result = await formDialog({
    doc: ctx.doc, title: R.title, body: html`${pick}${ask}`, confirmLabel: R.start, keepLabel: R.keep, opener: ctx.opener,
    // the instructions box belongs to "Write a new script" only: it shows when that choice is made
    wire: (el) => el.addEventListener('change', (ev) => { if (ev.target.name === 'regen-stage') el.querySelector('[data-ask]').hidden = ev.target.value !== 'script'; }),
    onConfirm: async (el) => {
      const stage = el.querySelector('input[name="regen-stage"]:checked')?.value ?? options[0];
      const job = await api.remake(ctx.id, stage, stage === 'script' ? el.querySelector('#regen-ask').value : '');
      return { stage, job };
    },
  });
  if (!result) return;
  const text = R.toast[result.stage];
  const undo = result.job?.id ? { label: A.undo, onUndo: () => ctx.guard(async () => { try { await api.stopJob(ctx.id, result.job.id); } catch (e) { throw new Error(failText(e, R.tooLate)); } await ctx.toast(R.undone); }) } : null;
  await ctx.toast(text, undo ? { undo, announce: fmt(A.undoSaid, { text }) } : {});
}

async function reject(ctx) {
  const J = A.reject;
  const done = await formDialog({
    doc: ctx.doc, title: J.title, danger: true, confirmLabel: J.confirm, keepLabel: J.keep, opener: ctx.opener,
    body: html`<p class="vd-dlg__say">${J.say}</p>${field({ id: 'reject-why', label: J.ask, type: 'textarea', required: true, max: 500 })}`,
    onConfirm: async (el) => {
      const why = el.querySelector('#reject-why').value;
      if (!enough(why)) throw fieldError(J.need, '#reject-why');
      await api.rejectVideo(ctx.id, why);
    },
  });
  if (done) await ctx.toast(J.toast); // no Undo: the server has no way back from Rejected but a new script
}

async function cancel(ctx) {
  const C = A.cancel;
  if (!(await confirmDialog({ title: C.title, body: C.say, confirmLabel: C.confirm, cancelLabel: C.keep, danger: true, opener: ctx.opener, doc: ctx.doc }))) return;
  const r = await api.cancelVideo(ctx.id);
  const still = (r?.alreadyOnPlatforms ?? []).map((p) => PLATFORM[p.platform] ?? p.platform);
  await ctx.toast(still.length ? fmt(C.stillOn, { platforms: still.join(', ') }) : C.toast);
  ctx.go('#/videos'); // it has left the list: back to the list, not to a page that says it is gone
}

async function hinglish(ctx) {
  const V = A.variant;
  if (!(await confirmDialog({ title: V.title, body: V.say, confirmLabel: V.confirm, cancelLabel: V.keep, opener: ctx.opener, doc: ctx.doc }))) return;
  const r = await api.makeHinglish(ctx.id);
  await ctx.toast(V.toast);
  if (r?.contentId) ctx.go(`#/videos/${enc(r.contentId)}`);
}

/** Nothing is posted, so no question first: the package is made, then one dialog says where it is. */
async function exportIt(ctx) {
  const X = A.export;
  const r = await api.exportPackage(ctx.id);
  const video = /^\/files\/[^\s"'<>]+$/.test(String(r?.videoUrl ?? '')) ? r.videoUrl : null;
  const close = dialogButton(ctx.doc, { label: X.close, variant: 'primary', role: 'primary', onClick: () => dialog.close(true) });
  const dialog = createDialog({
    doc: ctx.doc, title: X.title, footer: [close], opener: ctx.opener, initialFocus: '[data-dialog-role="primary"]',
    content: (el) => mount(el, html`<p class="vd-dlg__say">${X.say}</p><p><code class="vd-dlg__path">${r?.dir ?? ''}</code></p>${video ? html`<p><a class="btn" href="${video}" download>${X.video}</a></p>` : ''}<p class="vd-dlg__hint">${X.after}</p>`),
  });
  await dialog.open().closed;
}

function onlyLaptop(ctx, id) {
  const P = A.phone;
  const ok = dialogButton(ctx.doc, { label: P.ok, variant: 'primary', role: 'primary', onClick: () => dialog.close(true) });
  const dialog = createDialog({ doc: ctx.doc, title: P.title, content: P[id], footer: [ok], opener: ctx.opener, describeBody: true, initialFocus: '[data-dialog-role="primary"]' });
  return dialog.open().closed;
}

/** Retry on a post waiting for his check uploads again: he is told to look at the account first, and only his confirm sends it. */
async function retryChecked(ctx) {
  const R = A.retry;
  const { postId, platform } = ctx.status.secondary;
  const vars = { platform: PLATFORM[platform] ?? platform };
  if (!(await confirmDialog({ title: fmt(R.title, vars), body: fmt(R.say, vars), confirmLabel: R.confirm, cancelLabel: R.keep, danger: true, opener: ctx.opener, doc: ctx.doc }))) return;
  await api.retryPost(ctx.id, postId);
  await ctx.toast(STRINGS.videos.done.retry);
}

/** "Not on my account" on a post waiting for his check: he is warned of a second post, and only his confirm closes it. */
async function closeChecked(ctx) {
  const N = A.notMine;
  const { postId, platform } = ctx.status.secondary;
  const vars = { platform: PLATFORM[platform] ?? platform };
  if (!(await confirmDialog({ title: fmt(N.title, vars), body: fmt(N.say, vars), confirmLabel: N.confirm, cancelLabel: N.keep, danger: true, opener: ctx.opener, doc: ctx.doc }))) return;
  await api.closePost(ctx.id, postId);
  await ctx.toast(N.toast);
}

// The older tools not rebuilt here open their own dialog directly (not the whole old page). They read d.item and call refresh when done.
const OLD = Object.freeze({
  upload: async (ctx) => (await import('../../../js/views/studio-editor.js')).openAssetUpload(ctx.item, ctx.reload),
  aiclips: async (ctx) => (await import('../../../js/views/ai-clips.js')).openAiClips(ctx.item, ctx.reload),
  image: async (ctx) => (await import('../../../js/views/studio.js')).openImageGen(ctx.item, ctx.reload),
  compare: async (ctx) => (await import('../../../js/views/ai-compare.js')).openAiCompare({ task: 'script', contentId: ctx.id, onPicked: () => ctx.reload() }),
  manual: async (ctx) => (await import('../../../js/views/studio.js')).openManual(ctx.item, ctx.reload, { platform: ctx.platform }), // ctx.platform: the post waiting for his check
  feedback: async (ctx) => (await import('../../../js/views/feedback-box.js')).openFeedback(ctx.item),
});
const NATIVE = Object.freeze({ regenerate, reject, cancel, variant: hinglish, export: exportIt, moreTools: (ctx) => ctx.go(`#/videos/${enc(ctx.id)}/tools`) });
// The status box's two buttons on a post waiting for his check (videos.api.js checkStatus): ctx.status holds the post.
const CHECK = Object.freeze({
  'manual-check-link': (ctx) => OLD.manual({ ...ctx, platform: ctx.status.primary.platform }),
  'manual-check-retry': retryChecked,
  'manual-check-close': closeChecked,
});

/**
 * Runs one action. ctx = { id, item (d.item), input (actionInput), actions (videoActions), doc, opener, reload(), go(hash), toast(text, opts),
 * guard(work) (runs work and shows a failure in the page's error slot) }. A failure of a confirmed action throws (the caller shows it).
 */
export async function runAction(id, ctx) {
  if (Object.hasOwn(CHECK, id)) return CHECK[id](ctx); // offered by the status box, not by the row or the menu
  if (ctx.actions.locked.includes(id)) return onlyLaptop(ctx, id);
  if (![...ctx.actions.row, ...ctx.actions.menu].includes(id)) return undefined; // an action this video does not offer does nothing
  return (NATIVE[id] ?? OLD[id])(ctx);
}
