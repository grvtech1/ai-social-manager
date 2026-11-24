// R5 P5b: the "Changes" log of the editor workspace (plan 2.2): the steps of the draft, newest first, who made each one and why,
// what each one changed (read only when its row is opened), "Go back before this" and Redo. The server is asked for four things only:
//   GET .../editor                 the draft and its history list (one item per step; also says the draft exists)
//   GET .../editor/history/:i?rev= one step with its diff (409: the list is older than the draft, so it is read again)
//   POST .../editor/undo, .../editor/redo { rev }
// Nothing here renders, saves a version, approves or publishes: undo and redo only move the draft. Every text from the server is
// shown as text (the html helper escapes it). "Preview new part" appears only when the workspace says its range preview can run.
import { api, html, mount, raw } from '../lib.js';
import { EDITOR_CHANGES as C, EDITOR_SUGGEST as S } from '../strings.js';
import { changesModel, detailModel, errorText, isStale, runGoBack } from '../editor-changes-model.js';
import { wordRuns } from './editor-diff-card.js';

const fill = (template, a = '', b = '', c = '') => template.replace('{a}', () => String(a)).replace('{b}', () => String(b)).replace('{c}', () => String(c));

class Changes {
  constructor(el, { id, onChanged, preview, now }) {
    Object.assign(this, { el, base: `/api/content/${encodeURIComponent(id)}/editor`, onChanged, preview, now });
    this.draft = null;
    this.model = null;
    this.open = new Set();
    this.details = new Map();
    this.busy = false;
    this.disposed = false;
    this.onClick = (e) => this.click(e);
  }

  q(selector) { return this.el.querySelector(selector); }

  async start() {
    this.el.addEventListener('click', this.onClick);
    try { this.take(await api('GET', this.base)); } catch { this.el.hidden = true; } // no draft to read: nothing is drawn
  }

  destroy() {
    this.disposed = true;
    this.el.removeEventListener('click', this.onClick);
  }

  /** The draft as the workspace saw it last (a step saved something): redraw only when it moved on. */
  sync(draft) {
    if (this.disposed || this.busy || !this.model || !Array.isArray(draft?.history) || draft.rev === this.model.rev) return;
    this.take(draft);
  }

  take(draft) {
    const model = changesModel(draft, { now: this.now() });
    if (!model) { this.el.hidden = true; return; }
    const moved = model.rev !== this.model?.rev;
    if (moved) { this.open = new Set(); this.details = new Map(); }
    const at = this.el.contains(document.activeElement) ? document.activeElement.dataset : {}; // a redraw keeps the focus where it was
    const keep = at.chgToggle !== undefined ? `[data-chg-toggle="${at.chgToggle}"]` : at.chgBack !== undefined ? `[data-chg-back="${at.chgBack}"]` : null;
    Object.assign(this, { draft, model });
    if (!this.q('[data-chg-body]')) this.shell();
    this.el.hidden = false;
    this.q('[data-chg-count]').textContent = `(${model.total})`;
    this.paintList();
    this.syncControls();
    if (keep) this.q(keep)?.focus();
  }

  shell() {
    this.el.setAttribute('aria-labelledby', 'chg-title');
    mount(this.el, html`
      <div class="chg-head">
        <h2 id="chg-title" class="chg-title" tabindex="-1">${C.heading} <span data-chg-count></span></h2>
        <button type="button" class="btn sm" data-chg-redo aria-label="${C.redoLabel}">${C.redo}</button>
      </div>
      <p class="help chg-hint">${C.hint}</p>
      <p class="chg-statusline"><span class="chg-status" role="status" aria-live="polite" data-chg-status></span></p>
      <div class="chg-alert" role="alert" data-chg-alert></div>
      <div data-chg-body></div>`);
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------------
  say(status, error = '') {
    const set = (selector, text) => { const node = this.q(selector); if (node && node.textContent !== text) node.textContent = text; };
    set('[data-chg-status]', status);
    set('[data-chg-alert]', error);
  }

  syncControls() {
    const redo = this.q('[data-chg-redo]');
    if (redo) redo.disabled = this.busy || !this.model?.canRedo;
    this.el.querySelectorAll('[data-chg-back]').forEach((b) => { b.disabled = this.busy; });
  }

  paintList() {
    const { rows } = this.model;
    mount(this.q('[data-chg-body]'), rows.length === 0
      ? html`<p class="chg-empty">${C.empty}</p>`
      : html`<ol class="chg-list" aria-label="${C.listLabel}">${rows.map((row) => this.rowHtml(row))}</ol>`);
  }

  rowHtml(row) {
    const open = this.open.has(row.index);
    return html`<li class="chg-row" data-chg-row="${row.index}" data-applied="${String(row.applied)}">
      <button type="button" class="chg-toggle" data-chg-toggle="${row.index}" aria-expanded="${String(open)}" aria-controls="chg-detail-${row.index}">
        <span class="chg-label">${row.label}</span>
        <span class="chg-meta"><span class="chg-who" data-who="${row.whoKey}">${row.who}</span>${row.timeText ? html`<time datetime="${row.at}">${row.timeText}</time>` : ''}${row.applied ? '' : html`<span class="chg-undone">${C.undone}</span>`}</span>
      </button>
      ${row.why ? html`<p class="chg-why"><strong>${C.whyLabel}</strong> ${row.why}</p>` : ''}
      <div class="chg-detail" id="chg-detail-${row.index}" ${open ? '' : raw('hidden')}>${open ? this.detailHtml(row.index) : ''}</div>
      ${row.goBackCount ? html`<div class="chg-actions"><button type="button" class="btn sm" data-chg-back="${row.index}" aria-describedby="chg-note-${row.index}">${C.goBack}</button><span class="help" id="chg-note-${row.index}">${row.goBackNote}</span></div>` : ''}
    </li>`;
  }

  detailHtml(index) {
    const d = this.details.get(index);
    if (!d || d.state === 'loading') return html`<p class="help">${C.loadingDetail}</p>`;
    if (d.state === 'error') return html`<p class="chg-error">${d.text}</p>`;
    const { items, more, estimated, empty } = d.model;
    return html`${empty ? html`<p class="help">${C.noDiff}</p>` : ''}
      <ul class="chg-items">${items.map((item) => this.itemHtml(item))}</ul>
      ${more ? html`<p class="help">${fill(C.moreItems, more)}</p>` : ''}
      ${estimated ? html`<p class="help">${C.estimateNote}</p>` : ''}`;
  }

  itemHtml(item) {
    const scene = item.previewSceneId;
    const canPreview = scene !== null && this.sceneIndex(scene) >= 0 && this.preview?.can() === true;
    return html`<li class="chg-item">
      <span class="sg-kind">${S.kinds[item.kind] ?? S.kinds.other}</span> <strong class="chg-item-title">${item.title}</strong>
      <ul class="chg-lines">${item.lines.map((line) => html`<li>${line}</li>`)}</ul>
      ${item.words.length ? html`<p class="chg-words">${wordRuns(item.words, item.moreWords)}</p>` : ''}
      ${canPreview ? html`<div class="chg-actions"><button type="button" class="btn sm" data-chg-preview="${scene}" aria-label="${C.previewNew}: ${item.title}">${C.previewNew}</button></div>` : ''}
    </li>`;
  }

  paintRow(index) {
    const row = this.q(`[data-chg-row="${index}"]`);
    if (!row) return;
    const open = this.open.has(index);
    row.querySelector('[data-chg-toggle]').setAttribute('aria-expanded', String(open));
    const detail = row.querySelector('.chg-detail');
    detail.hidden = !open;
    mount(detail, open ? this.detailHtml(index) : '');
  }

  focusRow(index) { (this.q(`[data-chg-toggle="${index}"]`) ?? this.q('.chg-title'))?.focus(); }

  // ---- what he does ----------------------------------------------------------------------------------------------------
  click(event) {
    const button = event.target.closest?.('button');
    if (!button || !this.el.contains(button) || button.disabled) return;
    if (button.matches('[data-chg-toggle]')) this.toggle(Number(button.dataset.chgToggle));
    else if (button.matches('[data-chg-back]')) this.goBack(Number(button.dataset.chgBack));
    else if (button.matches('[data-chg-redo]')) this.redo();
    else if (button.matches('[data-chg-preview]')) this.previewNew(button.dataset.chgPreview);
  }

  toggle(index) {
    if (this.open.has(index)) this.open.delete(index);
    else this.open.add(index);
    this.paintRow(index);
    if (this.open.has(index) && !this.details.has(index)) this.loadDetail(index);
  }

  async loadDetail(index) {
    const rev = this.model.rev;
    this.details.set(index, { state: 'loading' });
    this.paintRow(index);
    try {
      const model = detailModel(await api('GET', `${this.base}/history/${index}?rev=${rev}`));
      if (!model) throw new Error(C.detailFailed);
      this.details.set(index, { state: 'ready', model });
    } catch (err) {
      if (this.disposed) return;
      if (isStale(err)) { await this.reload(C.listChanged); return; }
      this.details.set(index, { state: 'error', text: C.detailFailed });
      this.say('', errorText(err));
    }
    if (!this.disposed && this.model.rev === rev) this.paintRow(index);
  }

  /** The list is older than the draft: read the draft again (it closes every row) and say so. */
  async reload(message) {
    try { this.take(await api('GET', this.base)); } catch { /* the message below still tells him what to do */ }
    if (!this.disposed) this.say('', message);
  }

  async goBack(index) {
    const row = this.model.rows.find((r) => r.index === index);
    if (this.busy || !row?.goBackCount) return;
    this.busy = true;
    this.say(fill(C.progress, 0, row.goBackCount));
    this.syncControls();
    const out = await runGoBack({
      undo: (rev) => api('POST', `${this.base}/undo`, { rev }),
      rev: this.model.rev,
      count: row.goBackCount,
      onStep: (done, total) => this.say(fill(C.progress, done, total)),
    });
    this.busy = false;
    if (this.disposed) return;
    if (out.draft) { this.take(out.draft); this.onChanged(out.draft); }
    if (out.stopped) {
      if (isStale(out.stopped) || !out.draft) await this.reload(fill(C.stopped, out.done, row.goBackCount, errorText(out.stopped)));
      else this.say('', fill(C.stopped, out.done, row.goBackCount, errorText(out.stopped)));
    } else this.say(C.wentBack);
    this.syncControls();
    this.focusRow(index);
  }

  async redo() {
    if (this.busy || !this.model.canRedo) return;
    const target = Math.min(...this.model.rows.filter((r) => !r.applied).map((r) => r.index));
    this.busy = true;
    this.syncControls();
    try {
      const draft = await api('POST', `${this.base}/redo`, { rev: this.model.rev });
      this.busy = false;
      this.take(draft);
      this.onChanged(draft);
      this.say(C.redone);
      this.focusRow(target);
    } catch (err) {
      this.busy = false;
      if (this.disposed) return;
      if (isStale(err)) await this.reload(C.listChanged);
      else this.say('', errorText(err));
      this.syncControls();
    }
  }

  sceneIndex(sceneId) { return (this.draft?.project?.package?.scenes ?? []).findIndex((s) => s.id === sceneId); }

  previewNew(sceneId) {
    const index = this.sceneIndex(sceneId);
    if (index >= 0 && this.preview?.can() === true) this.preview.run(index);
  }
}

/**
 * Mount the log on `el` (a section that stays hidden until the server answers with a draft). `onChanged(draft)` is called after Go back
 * or Redo moved the draft, so the step on screen reads it again; `preview` is `{ can(): boolean, run(sceneIndex) }` or null.
 */
export function mountChanges(el, { id, onChanged = () => {}, preview = null, now = () => Date.now() } = {}) {
  const log = new Changes(el, { id, onChanged, preview, now });
  return { ready: log.start(), sync: (draft) => log.sync(draft), destroy: () => log.destroy() };
}
