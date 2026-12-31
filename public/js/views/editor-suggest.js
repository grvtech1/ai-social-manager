// R5 P5a: the "Suggest edits" panel of the editor workspace (plan 2.2). The creator asks in plain words, the server (a laptop job
// that uses free Gemini) answers with a list of changes, and he ticks the ones he wants. Only "Use selected" puts anything in the
// draft; this panel never renders, saves a version, approves or publishes, and calls only the four proposal routes:
//   GET .../editor/proposal      the latest suggestion (it also says whether the feature is on: 404 = off, the panel stays hidden)
//   POST .../editor/propose      ask
//   POST .../editor/proposal/accept { proposalId, pick }     POST .../editor/proposal/skip { proposalId }
// All text from the server is shown as text (the html helper escapes it). Polls every 2 s while asking, not while the tab is hidden.
import { api, html, mount, scrollBehavior } from '../lib.js';
import { EDITOR_SUGGEST as S } from '../strings.js';
import { POLL_LIMITS, SUGGEST_LIMITS, checkRequest, errorMessage, pollDelay, suggestionModel } from '../editor-suggest-model.js';
import { cardHtml } from './editor-diff-card.js';

const NONE = suggestionModel(null);
const fill = (template, n) => template.replace('{n}', () => String(n));
const FRESH = { model: NONE, proposalId: null, picked: [], misfits: {}, general: [], notice: '', error: '', retry: null, busy: false, slow: false, timedOut: false, watching: false, attempt: 1 };

class Panel {
  constructor(el, { id, onApplied, video, draft, pollMs, slowMs, capMs, backoffAfterMs, slowPollMs }) {
    Object.assign(this, { el, base: `/api/content/${encodeURIComponent(id)}/editor`, onApplied, video, draft, pollMs, slowMs, capMs, backoffAfterMs, slowPollMs });
    this.startedAt = null;                 // when the job being watched was first seen: the 5-minute cap counts from here
    this.st = FRESH;
    this.shown = null;                     // who the panel says reads his words, of which files, with the server's mark of the takes: sent with an ask
    this.timer = null;
    this.slowTimer = null;
    this.stopPlay = null;
    this.paused = false;
    this.disposed = false;
    this.handlers = {
      click: (e) => this.click(e),
      change: (e) => { if (e.target.matches?.('[data-sg-pick]')) this.picks(); },
      submit: (e) => { if (e.target.matches?.('[data-sg-form]')) { e.preventDefault(); this.submitAsk(); } },
    };
    this.onVisible = () => { if (!document.hidden && this.paused && !this.disposed) { this.paused = false; this.tick(); } };
  }

  q(selector) { return this.el.querySelector(selector); }
  url(action) { return `${this.base}/${action}`; }

  start() {
    for (const [name, fn] of Object.entries(this.handlers)) this.el.addEventListener(name, fn);
    document.addEventListener('visibilitychange', this.onVisible);
    return this.probe();
  }

  destroy() {
    this.disposed = true;
    this.stopPolling();
    this.stopPlay?.();
    for (const [name, fn] of Object.entries(this.handlers)) this.el.removeEventListener(name, fn);
    document.removeEventListener('visibilitychange', this.onVisible);
  }

  /** The new state, then redraw what changed: the lines always; the body (cards, buttons) only when asked to. */
  set(patch, body = false) {
    this.st = { ...this.st, ...patch };
    this.paintStatus();
    this.syncControls();
    if (body) this.paintBody();
  }

  shell() {
    this.el.setAttribute('aria-labelledby', 'sg-title');
    mount(this.el, html`
      <h2 id="sg-title" class="sg-title" tabindex="-1">${S.heading}</h2>
      <form class="sg-form" data-sg-form novalidate>
        <label class="sg-label" for="sg-request">${S.requestLabel}</label>
        <textarea id="sg-request" data-sg-request maxlength="${SUGGEST_LIMITS.ASK_MAX}" rows="2" placeholder="${S.requestPlaceholder}" aria-describedby="sg-hint"></textarea>
        <p class="help sg-hint" id="sg-hint"><span data-sg-reader></span> ${S.askHint}</p>
        <button class="btn primary" type="submit" data-sg-ask>${S.askBtn}</button>
      </form>
      <p class="sg-statusline"><span class="spin" aria-hidden="true" data-sg-spin hidden></span><span class="sg-status" role="status" aria-live="polite" data-sg-status></span></p>
      <div class="alert danger sg-alert" role="alert" data-sg-alert></div>
      <div class="sg-body" data-sg-body></div>`);
    this.el.hidden = false;
  }

  // ---- the server ------------------------------------------------------------------------------------------------------
  /** 404: the feature is off (or not here, or was switched off while the page was open): nothing is drawn, nothing is asked any more. */
  hide() {
    this.stopPolling();
    this.el.hidden = true;
  }

  /** The first read failed (not a 404): one plain line, never the Ask form (a user who has it switched off must not get a form that cannot work). */
  unavailable() {
    this.el.setAttribute('aria-labelledby', 'sg-title');
    mount(this.el, html`
      <h2 id="sg-title" class="sg-title" tabindex="-1">${S.heading}</h2>
      <p class="help" data-sg-unavailable>${S.unavailable}</p>`);
    this.el.hidden = false;
  }

  async probe() {
    try {
      const view = await api('GET', this.url('proposal'));
      if (this.disposed) return;
      if (!this.q('[data-sg-form]')) this.shell();
      this.take(view, false);
    } catch (err) {
      if (this.disposed) return;
      if (err?.status === 404) { this.hide(); return; }
      if (!this.q('[data-sg-form]')) { this.unavailable(); return; }
      this.fail(err?.code ? errorMessage(err).text : S.errors.loadFailed, 'probe');
    }
  }

  /** Who reads his words, said as the server says it now. What an ask sends is what stands here, never something newer. */
  paintReader({ reader, files, takes }) {
    const named = Object.hasOwn(S.reads, reader);
    this.shown = named ? { reader, files, takes } : null;
    this.noAi = ['noKey', 'billed'].includes(reader);
    const line = this.q('[data-sg-reader]');
    if (line) mount(line, html`<strong>${reader === 'google' ? S.freeLabel : reader === 'here' ? S.hereLabel : S.noneLabel}.</strong> ${named ? S.reads[reader] : ''}`);
  }

  /** A proposal view arrived (probe, poll or re-read): still asking, or settled. */
  take(view, watchedBefore = this.st.watching) {
    this.paintReader(view ?? {});
    const model = suggestionModel(view);
    if (model.phase === 'asking') { this.asking(model); return; }
    this.stopPolling();
    this.mine = null;
    const lost = model.phase === 'none' && watchedBefore;
    const settled = lost ? { ...model, phase: 'failed', detail: S.failedLost } : model;
    this.set({ ...FRESH, attempt: this.st.attempt, notice: this.st.notice, error: this.st.error, model: settled, proposalId: view?.id ?? null, retry: settled.phase === 'failed' ? 'ask' : null }, true);
    const box = this.q('[data-sg-request]');
    if (box && !box.value && ['stale', 'failed'].includes(settled.phase)) box.value = settled.request;
    if (settled.phase === 'ready' && watchedBefore) this.focusFirst();
  }

  asking(model) {
    this.startedAt ??= Date.now();
    const elapsed = Date.now() - this.startedAt;
    if (elapsed >= this.capMs) { this.timeOut(model); return; }
    this.set({ model, watching: true, timedOut: false, notice: '', error: '', retry: null }, true);
    this.slowTimer ??= setTimeout(() => { this.slowTimer = null; if (!this.disposed) this.set({ slow: true }); }, this.slowMs);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick(), pollDelay(elapsed, { pollMs: this.pollMs, backoffAfterMs: this.backoffAfterMs, slowPollMs: this.slowPollMs }));
  }

  /** The job has run for the cap and is still not done: stop reading, say so, and leave "Check again" to him. */
  timeOut(model) {
    this.stopPolling();
    this.set({ model, watching: false, slow: false, timedOut: true, busy: false, notice: '', error: '', retry: null }, true);
  }

  stopPolling() {
    clearTimeout(this.timer);
    clearTimeout(this.slowTimer);
    this.timer = null;
    this.slowTimer = null;
    this.startedAt = null;
  }

  async tick() {
    this.timer = null;
    if (this.disposed) return;
    if (document.hidden) { this.paused = true; return; } // no polling in a hidden tab; it picks up again when the tab is back
    try {
      const view = await api('GET', this.url('proposal'));
      if (!this.disposed) this.take(view);
    } catch (err) {
      if (this.disposed) return;
      this.stopPolling();
      if (err?.status === 404) { this.hide(); return; }
      this.fail(err?.code ? errorMessage(err).text : S.errors.loadFailed, 'probe');
    }
  }

  fail(text, retry) { this.set({ error: text, retry, busy: false, watching: false }, true); }

  // ---- what he does ----------------------------------------------------------------------------------------------------
  submitAsk() {
    const box = this.q('[data-sg-request]');
    const checked = checkRequest(box.value);
    if (checked.ok) box.removeAttribute('aria-invalid');
    else { box.setAttribute('aria-invalid', 'true'); this.set({ error: checked.message }); box.focus(); return; }
    this.ask(checked.text, 1);
  }

  /** "Ask again" / "Try again": the same words, a new attempt number (so a cached answer is not handed back). */
  again() {
    const checked = checkRequest(this.st.model.request);
    if (!checked.ok) { this.q('[data-sg-request]')?.focus(); return; }
    this.ask(checked.text, Math.min(20, this.st.attempt + 1));
  }

  async ask(request, attempt) {
    if (this.st.busy || this.st.watching) return; // a job is running: a second click would only hand back the same job
    if (this.noAi) { this.set({ error: S.errors.suggest_no_ai, notice: '', retry: null }); return; } // it names no reader: nothing is sent
    this.set({ busy: true, error: '', notice: '', retry: null, attempt }, true);
    try {
      const { alreadyRunning } = await api('POST', this.url('propose'), { request, attempt, ...this.draft(), ...this.shown });
      if (this.disposed) return;
      this.set({ busy: false });
      if (alreadyRunning) { this.mine = request; this.set({ attempt: attempt - 1 }); await this.reread(); return; } // another wish is worked on: that one is shown, his own was not sent and stays in the box
      this.asking({ ...NONE, phase: 'asking', request });
    } catch (err) {
      this.actionError(err, '[data-sg-ask]');
      if (['suggest_files_changed', 'reader_changed'].includes(err?.code)) this.reread(); // the panel says again who reads what; he presses again himself
      if (err?.code === 'suggest_stale') this.onApplied(); // the edit moved on in another window: the page reads it again
    }
  }

  async use() {
    const { picked, proposalId, busy } = this.st;
    if (busy || picked.length === 0) return;
    this.set({ busy: true, error: '', misfits: {}, general: [] }, true);
    try {
      await api('POST', this.url('proposal/accept'), { proposalId, pick: picked });
      this.done(S.appliedMessage, true);
    } catch (err) {
      this.actionError(err, '[data-sg-use]');
    }
  }

  async skip() {
    if (this.st.busy) return;
    this.set({ busy: true, error: '' }, true);
    try {
      await api('POST', this.url('proposal/skip'), { proposalId: this.st.proposalId });
      this.done(S.skippedMessage, false);
    } catch (err) {
      this.actionError(err, '[data-sg-skip]');
    }
  }

  /** Applied or skipped: the suggestion is gone, the message stays, and the focus goes back to the box. */
  done(notice, applied) {
    if (this.disposed) return;
    this.stopPolling();
    this.set({ ...FRESH, attempt: this.st.attempt, notice }, true);
    const box = this.q('[data-sg-request]');
    if (box) { box.value = ''; box.focus(); }
    if (applied) this.onApplied();
  }

  actionError(err, focus) {
    if (this.disposed) return;
    const m = errorMessage(err);
    const misfits = Object.fromEntries(m.items.filter((i) => i.index !== null).map((i) => [i.index, i.reason]));
    this.set({ busy: false, error: m.text, misfits, general: m.items.filter((i) => i.index === null).map((i) => i.reason) }, true);
    this.q(focus)?.focus();
    if (m.next === 'ask' && this.st.model.phase === 'ready') this.reread();
  }

  /** After "stale", "used" or "unreadable" the server's own view says what is true now. */
  async reread() {
    try {
      const view = await api('GET', this.url('proposal'));
      if (!this.disposed) this.take(view, false);
    } catch { /* the message is already shown; he can ask again */ }
  }

  click(event) {
    const button = event.target.closest?.('button');
    if (!button || !this.el.contains(button)) return;
    if (button.matches('[data-sg-use]')) this.use();
    else if (button.matches('[data-sg-skip]')) this.skip();
    else if (button.matches('[data-sg-play]')) this.playOld(Number(button.dataset.sgPlay));
    else if (button.matches('[data-sg-again]')) this.again();
    else if (button.matches('[data-sg-retry]')) { if (this.st.retry === 'probe') this.probe(); else this.again(); }
    else if (button.matches('[data-sg-check]')) this.check();
  }

  /** "Check again" after the cap: read the job once more; if it still runs, the 5 minutes start again. */
  check() {
    this.set({ timedOut: false }, true);
    this.probe();
  }

  picks() { this.set({ picked: [...this.el.querySelectorAll('[data-sg-pick]:checked')].map((box) => Number(box.value)) }); }

  /** Play old: the render that is playing now, from the change's old start; it pauses by itself at the old end. */
  playOld(index) {
    const range = this.st.model.cards.find((c) => c.index === index)?.oldRange;
    const player = this.video();
    if (!range || !player) return;
    this.stopPlay?.();
    const stop = () => { if (player.currentTime >= range.to) this.stopPlay?.(true); };
    this.stopPlay = (pause = false) => { if (pause) player.pause(); player.removeEventListener('timeupdate', stop); this.stopPlay = null; };
    player.addEventListener('timeupdate', stop);
    player.currentTime = range.from;
    player.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
    player.play?.()?.catch?.(() => {});
  }

  // ---- drawing ---------------------------------------------------------------------------------------------------------
  statusText() {
    const { model, notice, slow, timedOut, watching } = this.st;
    if (timedOut) return S.timedOut;
    if (watching) return this.mine && this.mine !== model.request ? S.otherRuns : slow ? S.slow : S.asking;
    if (model.phase === 'ready') return model.summary;
    if (model.phase === 'stale') return S.staleMessage;
    if (model.phase === 'accepted' || model.phase === 'skipped') return S.usedMessage;
    return notice;
  }

  paintStatus() {
    const { error, model, watching } = this.st;
    const alertText = error || (model.phase === 'failed' ? `${S.failedMessage} ${model.detail}`.trim() : '');
    for (const [selector, text] of [['[data-sg-status]', this.statusText()], ['[data-sg-alert]', alertText]]) {
      const node = this.q(selector);
      if (node && node.textContent !== text) node.textContent = text;
    }
    const spin = this.q('[data-sg-spin]');
    if (spin) spin.hidden = !watching;
  }

  syncControls() {
    const { busy, picked, watching } = this.st;
    const set = (selector, fn) => { const node = this.q(selector); if (node) fn(node); };
    set('[data-sg-ask]', (n) => { n.disabled = busy || watching; });
    set('[data-sg-skip]', (n) => { n.disabled = busy; });
    set('[data-sg-use]', (n) => { n.disabled = busy || picked.length === 0; n.textContent = picked.length ? fill(S.pickCount, picked.length) : S.useBtn; });
  }

  readyHtml() {
    const { model, picked, misfits, general } = this.st;
    const playable = Boolean(this.video());
    return html`
      ${model.cards.length ? html`<ul class="sg-list" aria-label="${S.listLabel}">${model.cards.map((card) => cardHtml(card, { checked: picked.includes(card.index), fit: misfits[card.index] ?? '', canPlay: playable }))}</ul>` : ''}
      ${model.reply ? html`<p class="sg-reply">${model.reply}</p>` : ''}
      ${model.notes.map((note) => html`<p class="help">${note}</p>`)}
      ${general.map((reason) => html`<p class="sg-fit" data-sg-fit><strong>${S.noLongerFits}</strong> ${reason}</p>`)}
      ${model.cards.length ? html`<div class="sg-bar"><button type="button" class="btn primary" data-sg-use>${S.useBtn}</button><button type="button" class="btn" data-sg-skip>${S.skipBtn}</button></div>` : ''}
      ${model.skipped.length ? html`<section class="sg-skipped" data-sg-skipped aria-labelledby="sg-skipped-h"><h3 id="sg-skipped-h">${S.skippedHeading}</h3><ul>${model.skipped.map((s) => html`<li>${s.label ? html`<strong>${s.label}:</strong> ` : ''}${s.reason}</li>`)}</ul></section>` : ''}`;
  }

  paintBody() {
    const { model, retry, timedOut } = this.st;
    mount(this.q('[data-sg-body]'), html`
      ${model.phase === 'ready' ? this.readyHtml() : ''}
      ${model.phase === 'stale' ? html`<div class="sg-bar"><button type="button" class="btn primary" data-sg-again>${S.askAgainBtn}</button></div>` : ''}
      ${retry ? html`<div class="sg-bar"><button type="button" class="btn primary" data-sg-retry>${S.retryBtn}</button></div>` : ''}
      ${timedOut ? html`<div class="sg-bar"><button type="button" class="btn primary" data-sg-check>${S.checkAgainBtn}</button></div>` : ''}`);
    this.syncControls();
  }

  /** A suggestion arrived: the focus goes to its first card (or the heading when it has none), unless he is working elsewhere. */
  focusFirst() {
    const active = document.activeElement;
    if (active && active !== document.body && !this.el.contains(active)) return;
    (this.q('[data-sg-pick]') ?? this.q('.sg-title'))?.focus();
  }
}

/** Mount the panel on `el` (a section that stays empty and hidden unless the server says the feature is on). */
export function mountSuggest(el, { id, onApplied = () => {}, video = () => null, draft = () => null, pollMs = SUGGEST_LIMITS.POLL_MS, slowMs = SUGGEST_LIMITS.SLOW_MS, capMs = POLL_LIMITS.CAP_MS, backoffAfterMs = POLL_LIMITS.BACKOFF_AFTER_MS, slowPollMs = POLL_LIMITS.SLOW_POLL_MS } = {}) {
  const panel = new Panel(el, { id, onApplied, video, draft, pollMs, slowMs, capMs, backoffAfterMs, slowPollMs });
  return { ready: panel.start(), destroy: () => panel.destroy() };
}
