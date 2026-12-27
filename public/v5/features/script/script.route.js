// App v5 P1B (PR B5): the Script screen (#/script/<contentId>). Browser only: it hands the controller the real calls and timers,
// draws the pure views and turns clicks and keys into controller calls (script.events.js). Every value reaches the page through
// the escaping views; no inline style or script.
import { api } from '../../../v2/core/dom.js';
import { html } from '../../core/html.js';
import { STRINGS, fmt } from '../../strings/en.js';
import { loadScript, scriptApi } from './script.api.js';
import { createScriptController } from './script.controller.js';
import { scriptView } from './script.view.js';
import { clickAction, keyAction, askingOf, runAction, focusSelector } from './script.events.js';
import { createWriteGuard } from '../../core/write-guard.js';
import { browserStorage, createDrafts } from '../../core/drafts.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const S = STRINGS.script;
const ID = /^[\w-]{1,80}$/;
const POLL_MS = 5000;
const MAX_POLLS = 36; // 3 minutes of waiting for a script that is still being written

const plainPage = (text, { retry = false } = {}) => String(html`<div class="wrap script-page"><div class="board-state" role="alert"><span>${text}</span>${retry ? html`<button type="button" class="btn sm" data-act="reload">${S.retryLoad}</button>` : ''}<a class="btn sm" href="#/videos">${S.back}</a></div></div>`);

// The boxes he types in: a redraw keeps the caret where it was.
const TEXT_BOXES = Object.freeze(['ask-text', 'le-text', 'ways-own', 'tell-own', 'al-words', 'al-note']);

/** The focused control and the caret of every text box, read before a redraw: { sel, carets } or null. A press on Save has the focus, not the box. */
const focusOf = (view) => {
  const active = document.activeElement;
  if (!view.contains(active)) return null;
  const boxes = TEXT_BOXES.map((id) => view.querySelector(`#${id}`)).filter(Boolean);
  return { sel: focusSelector(active), carets: Object.fromEntries(boxes.map((e) => [e.id, [e.selectionStart, e.selectionEnd]])) };
};

/** Puts the focus back: the controller's hint when its control can take it now, else the control he was using. */
function restoreFocus(view, ctl, kept) {
  const sel = ctl.takeFocus((s) => { const e = view.querySelector(s); return Boolean(e) && !e.disabled; }) ?? kept?.sel;
  const el = sel ? view.querySelector(sel) : null;
  if (!el || el.disabled) return;
  focusInPlace(el);
  const caret = kept?.carets[el.id];
  if (caret) el.setSelectionRange(...caret);
}

/** Clicks, keys and typing on the screen become controller calls. All listeners go when `signal` aborts. */
export function wireEvents(view, ctl, signal) {
  const allow = createWriteGuard();
  view.addEventListener('click', (ev) => {
    if (ctl.ui.menu && !ev.target.closest('.lmenu, [data-tag]')) ctl.closeMenu({ focus: false }); // a click elsewhere: the focus stays where it went
    const a = clickAction(ev.target.closest('button'));
    if (!a) return;
    if (['plan', 'hook', 'undo', 'editConfirm', 'oldConfirm', 'waysAsk', 'waysTake', 'waysConfirm', 'waysUndo', 'tellSay', 'tellYes', 'tellUndo', 'twoAsk', 'twoConfirm', 'twoNone', 'addSave', 'addYes'].includes(a.type) || (a.type === 'fix' && a.action !== 'reload')) {
      if (!allow(JSON.stringify(a))) return;
    }
    runAction(ctl, a);
  }, { signal });
  document.addEventListener('click', (ev) => {
    // The path was fixed when the click started: the clicked tag is drawn anew by now, so view.contains(ev.target) would say "outside".
    if (ctl.ui.menu && !ev.composedPath().includes(view)) ctl.closeMenu({ focus: false });
  }, { signal });
  view.addEventListener('keydown', (ev) => {
    const a = keyAction(ev, { menuOpen: Boolean(ctl.ui.menu), asking: askingOf(ctl.ui) });
    if (!a) return;
    if (a.prevent) ev.preventDefault();
    runAction(ctl, a);
  }, { signal });
  view.addEventListener('input', (ev) => {
    if (ev.target.id === 'ask-text') ctl.askInput(ev.target.value); // no redraw: the caret stays where he types
    if (ev.target.id === 'le-text') ctl.editInput(ev.target.value);
    if (ev.target.id === 'ways-own') ctl.waysType(ev.target.value);
    if (ev.target.id === 'tell-own') ctl.tellType(ev.target.value);
    if (ev.target.id === 'al-words') ctl.addType('words', ev.target.value);
    if (ev.target.id === 'al-note') ctl.addType('note', ev.target.value);
  }, { signal });
  view.addEventListener('change', (ev) => { // the two lists of a new line
    if (ev.target.id === 'al-file') ctl.addChoose('file', ev.target.value);
    if (ev.target.id === 'al-name') ctl.addChoose('name', ev.target.value);
  }, { signal });
}

export async function mount(view, route) {
  const id = route.rest[0];
  if (!id || !ID.test(id)) {
    view.innerHTML = plainPage(S.noId);
    view.removeAttribute('aria-busy');
    return () => {};
  }
  const stop = new AbortController();
  let alive = true;
  let root = null; // this screen's top element: gone from the view = another screen is shown, so nothing more is drawn
  const here = () => alive && Boolean(root) && view.contains(root);

  function draw() {
    if (!here()) return;
    const kept = focusOf(view);
    const state = ctl.state;
    view.innerHTML = state ? String(scriptView(state, ctl.viewUi(), { id })) : plainPage(fmt(S.loadFailed, { why: ctl.loadError }), { retry: true });
    root = view.firstElementChild;
    view.removeAttribute('aria-busy');
    restoreFocus(view, ctl, kept);
  }

  const ctl = createScriptController({
    id,
    load: () => loadScript(api, id),
    calls: scriptApi(api),
    drafts: createDrafts({ storage: browserStorage() }), // the words of a new line, while he goes to add a file
    redraw: draw,
    timers: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (n) => window.clearTimeout(n) },
    go: (url) => window.location.assign(url),
    pollMs: POLL_MS,
    maxPolls: MAX_POLLS,
  });
  wireEvents(view, ctl, stop.signal);
  view.innerHTML = String(html`<div class="wrap script-page"><p class="board-state" role="status">${S.loading}</p></div>`);
  root = view.firstElementChild;
  ctl.start().catch(() => { if (here()) draw(); }); // the controller shows its own errors; this only keeps the page from staying blank
  return () => { alive = false; stop.abort(); ctl.stop(); };
}
