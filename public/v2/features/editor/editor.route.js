// E1-A: editor route — #/videos/<id>/edit in the v2 UI.
// Loads the editor draft, wires the store, renders the workspace shell (top bar + banner + panels area).
// The timeline (E1-B) and panels (E1-C) mount into named slots; this file owns only the outer layout.
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, mount, api } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { STRINGS } from '../../strings/en.js';
import { createEditorStore } from './store.js';
import { loadDraft, sendCommand, undoDraft, redoDraft, resetDraft, applyDraft, restoreDraftVersion } from './editor.api.js';
import { createEditorKeys } from './keys.js';
import { topBarHtml } from './top-bar.js';
import { bannerHtml, emptyBannerHtml } from './banners.js';
import { isLaptopHost } from '../../shared/laptop-host.js';

const T = STRINGS.editor;

// The outer layout: top bar, banner strip, main workspace (timeline + panels slots).
const workspaceFrame = () => html`
<div class="ed-workspace" data-keys="off">
  <div id="ed-topbar"></div>
  <div id="ed-banner" role="status" aria-live="polite"></div>
  <div class="ed-main">
    <div id="ed-timeline" class="ed-timeline-slot" aria-label="${T.timeline.previewLabel}"></div>
    <div id="ed-panels" class="ed-panels-slot"></div>
    <div id="ed-inspector" class="ed-inspector-slot"></div>
  </div>
</div>`;

const noVersionFrame = () => html`
<div class="ed-workspace ed-workspace--empty">
  <a class="ed-back-link" href="#/videos">${T.topBar.back}</a>
  <div class="ed-empty-state">
    <p class="ed-empty-state__title">${T.noVersion}</p>
    <p class="ed-empty-state__hint">${T.noVersionHint}</p>
  </div>
</div>`;

function getTitle(viewEl) {
  // Try to read the video title from the data layer set by the Videos page; fall back to the string.
  return viewEl?.dataset?.videoTitle ?? T.title;
}

export function render(viewEl, rest /*, params */) {
  const id = rest?.[0];
  if (!id) {
    mount(viewEl, html`<p>${T.noVersion}</p>`);
    return;
  }

  const store = createEditorStore();
  let keyCtl = null;
  let alive = true;

  const $ = (sel) => viewEl.querySelector(sel);

  function repaintTopBar() {
    const el = $('#ed-topbar');
    if (!el) return;
    const videoTitle = getTitle(viewEl);
    mount(el, topBarHtml(store.get(), videoTitle, {
      onBack: () => { globalThis.location.hash = '#/videos'; },
      onUndo: () => sendEditorCmd(() => undoDraft(api, id, store.get().draft?.rev)),
      onRedo: () => sendEditorCmd(() => redoDraft(api, id, store.get().draft?.rev)),
      onVersions: () => openVersions(),
      onApply: () => applyAll(),
    }));
  }

  function repaintBanner() {
    const el = $('#ed-banner');
    if (!el) return;
    const state = store.get();
    mount(el, bannerHtml(state, {
      onReload: () => loadEditor(),
      onReset: () => sendEditorCmd(() => resetDraft(api, id, state.draft?.rev)),
      onDismissError: () => { /* the store does not have a dismissError method; a reload clears it */ loadEditor(); },
    }));
  }

  function repaint() {
    if (!alive) return;
    repaintTopBar();
    repaintBanner();
    // The timeline and panels are mounted by E1-B and E1-C modules when they are merged.
    // For now, their slots are present but empty.
  }

  async function sendEditorCmd(fn) {
    if (store.get().inflight) return;
    try {
      store.commandStarted();
      const draft = await fn();
      store.commandDone(draft);
    } catch (err) {
      store.commandFailed({ status: err?.statusCode ?? err?.status ?? 0, message: err?.message ?? String(err) });
      announce('assertive', err?.message ?? T.banners.error.dismiss);
    }
  }

  async function applyAll() {
    await sendEditorCmd(() => applyDraft(api, id, store.get().draft?.rev));
  }

  async function openVersions() {
    // E1-A: open the versions sheet (E1-B renders it; here we set up the data only).
    // The sheet element is mounted by E1-B; for now log intent.
    const draft = store.get().draft;
    if (!draft) return;
    // The versions list is part of the draft: draft.history shows applied commands.
    // Full version list from the server is a separate endpoint (future); for E1-A we show draft history.
  }

  async function loadEditor() {
    store.draftLoadFailed && store.get().status === 'error' ? null : null; // reset before reload
    try {
      const draft = await loadDraft(api, id);
      store.draftLoaded(draft);
    } catch (err) {
      const isEmpty = err?.statusCode === 409 && err?.message?.toLowerCase().includes('create');
      if (isEmpty) {
        mount(viewEl, noVersionFrame());
        return;
      }
      store.draftLoadFailed(err?.message ?? 'The editor could not load. Try again.');
    }
  }

  // ── Mount and start ──────────────────────────────────────────────────────────────────────────
  mount(viewEl, workspaceFrame());
  document.documentElement.dataset.route = 'edit';

  store.subscribe(repaint);

  keyCtl = createEditorKeys({
    doc: document,
    actions: {
      undo: () => sendEditorCmd(() => undoDraft(api, id, store.get().draft?.rev)),
      redo: () => sendEditorCmd(() => redoDraft(api, id, store.get().draft?.rev)),
      apply: () => applyAll(),
      keys: () => { /* keys sheet — will be wired in a later pass */ },
      deselect: () => store.select(null),
    },
  });

  // Load draft asynchronously (the skeleton is already shown by the loading status).
  loadEditor();

  return {
    destroy() {
      alive = false;
      keyCtl?.destroy();
      delete document.documentElement.dataset.route;
    },
  };
}
