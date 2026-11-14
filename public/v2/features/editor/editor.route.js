// E1-A: editor route — #/videos/<id>/edit in the v2 UI.
// Loads the editor draft, wires the store, renders the workspace shell (top bar + banner + panels area).
// The timeline (E1-B) and panels (E1-C) mount into named slots; this file owns only the outer layout.
// No inline style; no unescaped data via innerHTML. R4-V2 E1.
import { html, raw, mount, api } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { STRINGS } from '../../strings/en.js';
import { createEditorStore } from './store.js';
import { loadDraft, undoDraft, redoDraft, resetDraft, applyDraft } from './editor.api.js';
import { createEditorKeys } from './keys.js';
import { topBarHtml } from './top-bar.js';
import { bannerHtml, emptyBannerHtml } from './banners.js';
import { isLaptopHost } from '../../shared/laptop-host.js';
import { inspectorGroups } from './inspector/scene.js';
import { createStoryPanel } from './panels/story.js';
import { createMediaPanel } from './panels/media.js';
import { createCardsPanel } from './panels/cards.js';
import { createMovesPanel } from './panels/moves.js';
import { createToolRow } from './tool-row.js';
// Register custom elements (side effects)
import './pp-timeline.js';
import './preview.js';
import './player-bar.js';

const T = STRINGS.editor;

// The outer layout: top bar, banner strip, main workspace (timeline + panels slots).
const workspaceFrame = () => html`
<div class="ed-workspace" data-keys="off">
  <div id="ed-topbar"></div>
  <div id="ed-banner" role="status" aria-live="polite"></div>
  <div class="ed-main">
    <div id="ed-timeline" class="ed-timeline-slot" aria-label="${T.timeline.previewLabel}">
      <pp-timeline id="pp-tl"></pp-timeline>
      <pp-preview id="pp-prev"></pp-preview>
      <pp-player-bar id="pp-bar"></pp-player-bar>
    </div>
    <div id="ed-panels" class="ed-panels-slot">
      <nav class="panel-tabs" id="ed-panel-tabs"></nav>
      <div id="ed-panel-body"></div>
    </div>
    <div id="ed-inspector" class="ed-inspector-slot"></div>
  </div>
  <div id="ed-tool-row"></div>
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
  const isLaptop = isLaptopHost();
  let keyCtl = null;
  let alive = true;
  let activePanel = 'story';

  // Panel controllers — created once after the workspace frame mounts.
  let storyPanel = null;
  let mediaPanel = null;
  let cardsPanel = null;
  let movesPanel = null;
  let toolRow = null;

  const $ = (sel) => viewEl.querySelector(sel);

  // ── Top bar ────────────────────────────────────────────────────────────────────────────────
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

  // ── Banner ─────────────────────────────────────────────────────────────────────────────────
  function repaintBanner() {
    const el = $('#ed-banner');
    if (!el) return;
    const state = store.get();
    mount(el, bannerHtml(state, {
      onReload: () => loadEditor(),
      onReset: () => sendEditorCmd(() => resetDraft(api, id, state.draft?.rev)),
      onDismissError: () => loadEditor(),
    }));
  }

  // ── Timeline ───────────────────────────────────────────────────────────────────────────────
  function repaintTimeline() {
    const tl = $('#pp-tl');
    if (!tl) return;
    const { draft, selectedId } = store.get();
    if (!draft?.project) return;
    tl.setProject(draft.project, {});
    tl.setSelected(selectedId ?? null);
    if (!tl._selectBound) {
      tl._selectBound = true;
      tl.onSelect((blockId) => {
        store.select(blockId);
        // repaint will fire via subscribe
      });
    }
  }

  // ── Inspector ──────────────────────────────────────────────────────────────────────────────
  function repaintInspector() {
    const el = $('#ed-inspector');
    if (!el) return;
    const { selectedId, draft } = store.get();
    if (!selectedId || !draft?.project) {
      mount(el, html`<p class="insp-no-selection">${T.inspector.noSelection}</p>`);
      return;
    }
    // Find selected block from story points
    const points = draft.project?.package?.story?.points ?? [];
    const block = points.find((p) => p.id === selectedId);
    const groups = inspectorGroups(block ?? null, draft);
    if (!groups.length) {
      mount(el, html`<p class="insp-no-selection">${T.inspector.noSelection}</p>`);
      return;
    }
    // Render minimal group list (full group UIs = E1-C detail; this is the scaffold)
    mount(el, html`<div class="insp-groups">
      ${raw(groups.map((g) =>
        `<div class="insp-group" id="insp-${esc(g.key)}">
          <h3 class="insp-group__title">${esc(g.label)}</h3>
          <div class="insp-row insp-placeholder" data-group="${esc(g.key)}"></div>
        </div>`
      ).join(''))}
    </div>`);
  }

  // ── Panels ─────────────────────────────────────────────────────────────────────────────────
  function mountPanels() {
    const body = $('#ed-panel-body');
    if (!body || storyPanel) return;
    const draft = store.get().draft;
    const project = draft?.project ?? null;
    const sel = store.get().selectedId ?? null;

    storyPanel = createStoryPanel(body, {
      project,
      selectedId: sel,
      onSelect: (blockId) => {
        store.select(blockId);
        // activating a scene from the story list also shows it in timeline
      },
    });
    // Media, cards, moves are hidden until their tab is active.
    // The panel tabs are mounted as simple text buttons; swapping body content on click.
    const tabs = $('#ed-panel-tabs');
    if (tabs) {
      const PANEL_LABELS = {
        story: T.panels.story,
        media: T.panels.media,
        cards: T.panels.cards,
        moves: T.panels.moves,
      };
      mount(tabs, html`<div class="panel-tab-row" role="tablist">
        ${raw(Object.entries(PANEL_LABELS).map(([k, label]) =>
          `<button class="panel-tab${activePanel === k ? ' panel-tab--active' : ''}"
            role="tab" aria-selected="${activePanel === k}" data-panel="${esc(k)}">
            ${esc(label)}
          </button>`
        ).join(''))}
      </div>`);
      tabs.querySelectorAll('[data-panel]').forEach((btn) => {
        btn.addEventListener('click', () => switchPanel(btn.dataset.panel, project, sel));
      });
    }
  }

  function switchPanel(key, project, sel) {
    if (key === activePanel) return;
    activePanel = key;
    const body = $('#ed-panel-body');
    if (!body) return;
    // Destroy old panel controller
    [storyPanel, mediaPanel, cardsPanel, movesPanel].forEach((p) => p?.destroy?.());
    storyPanel = mediaPanel = cardsPanel = movesPanel = null;

    if (key === 'story') {
      storyPanel = createStoryPanel(body, { project, selectedId: sel, onSelect: (id) => store.select(id) });
    } else if (key === 'media') {
      mediaPanel = createMediaPanel(body, { project });
    } else if (key === 'cards') {
      cardsPanel = createCardsPanel(body, { project, onSelectCard: () => {} });
    } else if (key === 'moves') {
      movesPanel = createMovesPanel(body, { project, onSaveMoves: () => {}, isLaptop });
    }

    // Update tab highlighting
    const tabs = $('#ed-panel-tabs');
    if (tabs) {
      tabs.querySelectorAll('[data-panel]').forEach((btn) => {
        const active = btn.dataset.panel === key;
        btn.classList.toggle('panel-tab--active', active);
        btn.setAttribute('aria-selected', String(active));
      });
    }
  }

  function updatePanels() {
    const { draft, selectedId } = store.get();
    const project = draft?.project ?? null;
    const sel = selectedId ?? null;
    storyPanel?.update?.({ project, selectedId: sel });
    mediaPanel?.update?.({ project });
    cardsPanel?.update?.({ project });
    movesPanel?.update?.({ project, pendingCount: 0 });
  }

  // ── Tool row (phone) ───────────────────────────────────────────────────────────────────────
  function mountToolRow() {
    const el = $('#ed-tool-row');
    if (!el || toolRow) return;
    toolRow = createToolRow(el, {
      activeKey: activePanel,
      onSwitch: (key) => {
        const { draft, selectedId } = store.get();
        if (key === 'insp') {
          repaintInspector();
        } else {
          switchPanel(key, draft?.project ?? null, selectedId ?? null);
        }
        toolRow?.update?.({ activeKey: key });
      },
    });
  }

  // ── Repaint (called on every store change) ─────────────────────────────────────────────────
  function repaint() {
    if (!alive) return;
    repaintTopBar();
    repaintBanner();
    repaintTimeline();
    updatePanels();
    repaintInspector();
  }

  // ── Commands ───────────────────────────────────────────────────────────────────────────────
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
    const draft = store.get().draft;
    if (!draft) return;
    // Full version-sheet wiring is deferred to a later pass (the data is in draft.history).
  }

  // ── Load ───────────────────────────────────────────────────────────────────────────────────
  async function loadEditor() {
    try {
      const draft = await loadDraft(api, id);
      store.draftLoaded(draft);
      // First load: mount panels (need draft data).
      mountPanels();
      mountToolRow();
    } catch (err) {
      const isEmpty = err?.statusCode === 409 && err?.message?.toLowerCase().includes('create');
      if (isEmpty) {
        mount(viewEl, noVersionFrame());
        return;
      }
      store.draftLoadFailed(err?.message ?? 'The editor could not load. Try again.');
    }
  }

  // ── Mount and start ────────────────────────────────────────────────────────────────────────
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

  loadEditor();

  return {
    destroy() {
      alive = false;
      keyCtl?.destroy();
      storyPanel?.destroy?.();
      mediaPanel?.destroy?.();
      cardsPanel?.destroy?.();
      movesPanel?.destroy?.();
      toolRow?.destroy?.();
      delete document.documentElement.dataset.route;
    },
  };
}
