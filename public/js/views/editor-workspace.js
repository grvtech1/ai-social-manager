// Full-screen editor, #/editor/<id> (28 Oct 2026, his ask: the editing tabs "bahar hona chahiye, andar hai"):
// a step rail (Cut → Captions → Hook → Sounds → Cover → Export), the step in the centre, the 9:16 preview on the
// right, Back/Next below. Steps reuse the video page's own panels (editor-workspace-step.js); the non-editing tabs
// (Checks, Script, Sources, Platforms, History, DM setup) stay on the video page. Only Apply queues a render.
import { api, html, mount, raw, esc, toast, badge, edgeFade, keepTabInView, scrollBehavior, state } from '../lib.js';
import { videoHref, videosListHref } from '../app-links.js';
import { STEPS, mountStep } from './editor-workspace-step.js';
import { mountSuggest } from './editor-suggest.js';
import { mountChanges } from './editor-changes.js';
import { stepDone } from '../editor-changes-model.js';
import { canPreviewPart } from '../can-do.js';
import { EDITOR_WS } from '../strings.js';
import { FINISHED_NOTICE, mayReplace } from '../finished-video.js';

// Only a dialog that is really open owns the keyboard: the classic page always holds its closed "More" menu (hidden).
const DIALOGS = 'dialog[open], [role="dialog"][aria-modal="true"]';
const dialogOpen = (doc) => [...doc.querySelectorAll(DIALOGS)].some((d) => !d.closest('[hidden]'));

// -1 back, 1 forward, 0 not a bracket. The physical key comes first (Shift types "{" and "}"); the typed character
// covers a keyboard that has its bracket on another key.
const bracketDirection = (e) => ({ BracketLeft: -1, BracketRight: 1 }[e.code] ?? { '[': -1, ']': 1 }[e.key] ?? 0);

// ── Range preview helpers (F4: moved from studio-editor modal to the workspace) ──────────────

function rangeStatus(box, text, isError = false) {
  const s = box.querySelector('[data-range-status]');
  if (!s) return;
  s.textContent = text;
  s.dataset.tone = isError ? 'error' : 'pending';
}

/** Start polling job `jobId`; returns a `cancel()` function that stops the loop immediately. */
function pollRangeJob(box, jobId) {
  let cancelled = false;
  let timerId = null;
  const cancel = () => { cancelled = true; clearTimeout(timerId); timerId = null; };
  const attempt = async () => {
    if (cancelled) return;
    timerId = null;
    try {
      const j = await api('GET', `/api/jobs/${jobId}`).catch(() => null);
      if (cancelled) return;
      if (!j) { rangeStatus(box, 'Preview ready — reload the page.'); return; }
      if (j.status === 'succeeded' && j.result?.url) {
        const result = box.querySelector('[data-range-result]');
        if (result) mount(result, html`<video controls playsinline preload="metadata" src="${j.result.url}" class="range-preview-video" aria-label="Range preview (draft scenes)"></video>`);
        rangeStatus(box, `Section ready: scenes ${(j.result.sceneFrom ?? 0) + 1}–${(j.result.sceneTo ?? 0) + 1} ✓`);
        box.querySelector('[data-range-go]')?.removeAttribute('disabled');
        // terminal state — no further setTimeout
      } else if (['failed', 'cancelled'].includes(j.status)) {
        rangeStatus(box, `Range preview failed: ${j.error ?? 'something went wrong'}`, true);
        box.querySelector('[data-range-go]')?.removeAttribute('disabled');
        // terminal state — no further setTimeout
      } else {
        timerId = setTimeout(attempt, 2000);
      }
    } catch { if (!cancelled) rangeStatus(box, 'Preview status not received — reload the page.'); }
  };
  timerId = setTimeout(attempt, 2000);
  return cancel;
}

/**
 * Wire the range preview button in `box`.
 * Returns a `cancelAll()` function that cancels any active poll — call it on unmount or remount.
 */
function wireRangePreview(box, { id, versionId, finishedVideo = false }) {
  let activePollCancel = null;
  const cancelAll = () => { activePollCancel?.(); activePollCancel = null; };
  const btn = box.querySelector('[data-range-go]');
  if (!btn) return cancelAll;
  const renderBtn = box.querySelector('[data-range-render]');
  if (renderBtn) {
    renderBtn.addEventListener('click', async () => {
      if (!mayReplace(finishedVideo)) return;
      renderBtn.disabled = true;
      try {
        await api('POST', `/api/content/${encodeURIComponent(id)}/regenerate`, { stage: 'render' });
        toast('Render started. Come back when it finishes.');
      } catch (err) {
        toast(`Render failed: ${err.message}`, 'bad');
        renderBtn.disabled = false;
      }
    });
  }
  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    cancelAll(); // cancel any previous poll if user clicks the button again
    const from = Number(box.querySelector('[data-range-from]').value);
    const to = Number(box.querySelector('[data-range-to]').value);
    if (to < from) { rangeStatus(box, '"To" scene cannot come before "From"', true); return; }
    btn.disabled = true;
    rangeStatus(box, 'Queuing…');
    try {
      const r = await api('POST', `/api/content/${encodeURIComponent(id)}/editor/range-draft`, { versionId, sceneFrom: from, sceneTo: to });
      rangeStatus(box, 'Render running…');
      if (r.job?.id) activePollCancel = pollRangeJob(box, r.job.id);
    } catch (err) {
      rangeStatus(box, `Failed: ${err.message}${err.hint ? ` — ${err.hint}` : ''}`, true);
      btn.disabled = false;
    }
  });
  return cancelAll;
}

const activeStep = new Map();          // contentId → last step, so coming back opens where he left
// Applying a draft makes a new version, which revokes an approval and cancels a schedule: ask twice there.
const GUARDED = new Set(['approved', 'scheduled']);
// The server refuses to apply over these (edit-drafts.js assertEditableState): the editor opens to look, not to apply.
const LOCKED = { published: 'published', uploading: 'uploading', cancelled: 'cancelled' };
const endpoint = (id, action = '') => `/api/content/${encodeURIComponent(id)}/editor${action ? `/${action}` : ''}`;

export async function render(el, [id], params = {}) {
  if (!id) {
    mount(el, html`<div class="empty">Choose a video first: <a href="${videosListHref()}">Videos</a></div>`);
    return null;
  }
  // #/editor/<id>?step=captions opens that step (the video page's step chips link here)
  if (STEPS.some((s) => s.key === params.step)) activeStep.set(id, params.step);
  const load = async () => {
    const [d, jobs, draft] = await Promise.all([
      api('GET', `/api/content/${encodeURIComponent(id)}`),
      api('GET', `/api/content/${encodeURIComponent(id)}/jobs`),
      api('GET', endpoint(id)).catch(() => null),
    ]);
    return { d, jobs, draft };
  };
  return mountWorkspace(el, { id, load, focus: params.changes ? 'changes' : params.suggest ? 'suggest' : null });
}

/** The workspace itself; `load` returns { d, jobs } (the video page's detail), so tests can mount it on a fixture. `focus`: 'changes' | 'suggest' moves the focus to that section once it is up (the chat reply's links). */
export async function mountWorkspace(el, { id, load, focus = null }) {
  let data = await load();
  let disposed = false;
  let cleanupStep = null;
  let cancelRangePoll = null;          // cancel fn for the active range-preview poll (or null)
  let epoch = 0;
  let draftState = null;               // { dirty, rev } from the last draft a step saw
  let recoveryShown = false;           // Slice 6 (M2): show crash-recovery banner at most once per workspace open
  let suggest = null;                  // R5 P5a: the Suggest edits panel (it stays hidden unless the server says the feature is on)
  let suggestEl = null;                // its section: kept across redraws of the shell, so a refresh does not lose his ticks
  let changes = null;                  // R5 P5b: the Changes log (hidden until the server answers with a draft)
  // R5: Suggestions and the Changes log exist only with the switch on (Settings > AI): off, nothing is drawn and nothing is asked
  const proposalsOn = () => state.settings?.aiEdit?.proposals === true;
  const step = () => activeStep.get(id) ?? STEPS[0].key;
  const index = () => STEPS.findIndex((s) => s.key === step());

  function shell() {
    const { item, version, urls } = data.d;
    // C2 Slice 3: if no render yet, show a single block instead of the full editor UI
    if (!urls?.video) {
      mount(el, html`<div class="ew ew-no-render">
        <header class="ew-top">
          <a class="ew-back" href="${videoHref(item.id)}" aria-label="Back to the video page">← Video</a>
          <div class="ew-title"><strong>${item.title}</strong></div>
        </header>
        <div class="ew-no-render-block">
          <p>Make the full video first.</p>
          <a class="btn primary" href="${videoHref(item.id)}">Go to video page</a>
        </div>
      </div>`);
      return false;   // no-render block; callers must skip preview/chrome/showStep
    }
    mount(el, html`<div class="ew" data-ew-step="${step()}">
      <header class="ew-top">
        <a class="ew-back" href="${videoHref(item.id)}" aria-label="Back to the video page">← Video</a>
        <div class="ew-title"><strong>${item.title}</strong><span class="row small">${badge(item.state)}${version ? html`<span class="muted">v${version.version_no}</span>` : ''}</span></div>
        <span class="ew-count" aria-live="polite"></span>
        <span class="ew-draft small" aria-live="polite"></span>
        <button class="btn primary" type="button" data-ew-apply disabled>${EDITOR_WS.EDITOR_APPLY_BTN}</button>
      </header>
      ${GUARDED.has(item.state) ? html`<div class="alert warn ew-guard" role="note"><span><strong>This video is ${item.state === 'scheduled' ? 'scheduled' : 'approved'}.</strong> Changes save to the draft. Applying creates a new version and removes approval${item.state === 'scheduled' ? ' and schedule' : ''}.</span></div>` : ''}
      ${LOCKED[item.state] ? html`<div class="alert info ew-guard" role="note"><span><strong>This video is ${LOCKED[item.state]}.</strong> View only: apply will not run and the live post will not change. To make changes, create a new editable video.</span></div>` : ''}
      <div class="alert warn ew-guard" role="note" data-ew-finished hidden><span>${FINISHED_NOTICE}</span></div>
      <div class="alert info ew-guard" role="note" data-ew-recovery hidden>
        <span>Incomplete edit found — continue from there?</span>
        <button class="btn sm" type="button" data-ew-recovery-keep>Yes, keep going</button>
        <button class="btn sm" type="button" data-ew-recovery-discard>Discard old version</button>
      </div>
      <div class="ew-body">
        <nav class="ew-steps" role="tablist" aria-label="Editor steps" aria-orientation="vertical">
          ${STEPS.map((s, i) => html`<button type="button" role="tab" id="ew-tab-${s.key}" data-step="${s.key}" aria-controls="ew-panel"><span class="ew-num" aria-hidden="true">${i + 1}</span><span class="ew-step-text"><strong>${s.label}</strong><small>${s.hint}</small></span></button>`)}
        </nav>
        <div class="ew-main">
          ${proposalsOn() ? html`<section class="ew-suggest" data-ew-suggest hidden></section>` : ''}
          <section class="ew-panel" id="ew-panel" role="tabpanel" tabindex="-1"></section>
          ${proposalsOn() ? html`<section class="ew-changes" data-ew-changes hidden></section>` : ''}
        </div>
        <aside class="ew-preview" aria-label="Video preview"></aside>
      </div>
      <footer class="ew-foot"><button class="btn" type="button" data-ew-prev></button><span class="ew-keys small muted" aria-hidden="true">Space play/pause · [ / ] seek</span><button class="btn primary" type="button" data-ew-next></button></footer>
    </div>`);
    const tabs = el.querySelector('.ew-steps');
    tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-step]'); if (b) go(b.dataset.step); });
    tabs.addEventListener('keydown', (e) => {
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const next = e.key === 'Home' ? STEPS[0].key : e.key === 'End' ? STEPS.at(-1).key : STEPS[(index() + keys[e.key] + STEPS.length) % STEPS.length].key;
      go(next);
      el.querySelector(`#ew-tab-${next}`)?.focus();
    });
    el.querySelector('[data-ew-prev]').addEventListener('click', () => { if (index() > 0) go(STEPS[index() - 1].key); });
    el.querySelector('[data-ew-next]').addEventListener('click', () => { if (index() < STEPS.length - 1) go(STEPS[index() + 1].key); });
    el.querySelector('[data-ew-apply]').addEventListener('click', apply);
    // Slice 6 (M2): "Haan, jaari rakho" dismisses the crash-recovery banner.
    el.querySelector('[data-ew-recovery-keep]')?.addEventListener('click', () => {
      el.querySelector('[data-ew-recovery]')?.setAttribute('hidden', '');
    });
    // Slice 6 (M2): "Purana hatao" resets the draft to the last applied version (two-click confirm pattern).
    el.querySelector('[data-ew-recovery-discard]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.dataset.confirm !== '1') {
        btn.dataset.confirm = '1';
        btn.textContent = 'Are you sure? All changes will be lost';
        btn.classList.add('danger');
        return;
      }
      delete btn.dataset.confirm;
      btn.disabled = true;
      try {
        const draft = await api('GET', endpoint(id));
        await api('POST', endpoint(id, 'reset'), { rev: draft.rev });
        toast('Draft reset — starting from the base version.');
        el.querySelector('[data-ew-recovery]')?.setAttribute('hidden', '');
        draftState = null;
        await refresh();
      } catch (err) {
        toast(`Reset failed: ${err.message}`, 'bad');
        btn.disabled = false;
        btn.textContent = 'Discard old version';
        btn.classList.remove('danger');
      }
    });
    edgeFade(tabs);                    // the phone's sideways step bar fades where more steps wait
    return true;                       // full editor rendered; callers may proceed with preview/chrome/showStep
  }

  // Slice 6 (M2): show the crash-recovery banner once when the editor opens and finds a dirty draft
  // whose updated_at is older than 10 minutes — the same rule as recoverDrafts() in edit-drafts.js.
  // A draft the user is actively editing (updated_at is recent) never triggers the banner.
  function showRecoveryBannerOnce(draft) {
    if (recoveryShown || !draft?.dirty) return;
    const cutoff = Date.now() - 10 * 60 * 1000;
    if (!draft.updatedAt || new Date(draft.updatedAt).getTime() >= cutoff) return;
    recoveryShown = true;
    const banner = el.querySelector('[data-ew-recovery]');
    if (banner) banner.removeAttribute('hidden');
  }

  // R5 P5a: the first draw mounts the panel; a later redraw of the shell puts the same section (and its state) back.
  function keepSuggest() {
    const slot = el.querySelector('[data-ew-suggest]');
    if (!slot) { suggest?.destroy(); suggest = null; suggestEl = null; return; }
    if (suggestEl) { slot.replaceWith(suggestEl); return; }
    suggestEl = slot;
    suggest = mountSuggest(slot, {
      id,
      onApplied: () => { draftState = null; showStep(); },   // the draft changed: the step reads it again
      draft: () => draftState && { baseVersionId: draftState.baseVersionId, draftRev: draftState.rev }, // the one on the screen: a request is about it
      video: () => el.querySelector('.ew-panel video') ?? el.querySelector('.ew-preview video'),
    });
  }

  // R5 P5b: "Preview new part" in the Changes log uses the range preview of the preview pane, and only while that pane shows and can run.
  const previewPart = {
    can: () => el.querySelector('[data-range-go]:not([aria-disabled="true"])') !== null && getComputedStyle(el.querySelector('.ew-preview')).display !== 'none',
    run: (sceneIndex) => {
      const [from, to] = ['[data-range-from]', '[data-range-to]'].map((sel) => el.querySelector(sel));
      if (!from || !to || !from.querySelector(`option[value="${sceneIndex}"]`)) return;
      from.value = String(sceneIndex);
      to.value = String(sceneIndex);
      el.querySelector('[data-range-go]').click();
      el.querySelector('[data-range-status]')?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
    },
  };

  // the chat reply's links (#/editor/<id>?changes=1 or ?suggest=1): the focus goes to that section's heading once it is drawn
  async function focusSection(which) {
    await (which === 'changes' ? changes : suggest)?.ready;
    const heading = el.querySelector(which === 'changes' ? '#chg-title' : '#sg-title');
    if (disposed || !heading || heading.closest('[hidden]')) return;
    heading.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
    heading.focus({ preventScroll: true });
  }

  // the log is drawn again with each redraw of the shell; Go back and Redo moved the draft, so the step on screen reads it again
  function keepChanges() {
    changes?.destroy();
    const slot = el.querySelector('[data-ew-changes]');
    if (!slot) { changes = null; return; }
    changes = mountChanges(slot, { id, preview: previewPart, onChanged: () => { draftState = null; showStep(); } });
  }

  function preview() {
    const { urls, version } = data.d;
    const box = el.querySelector('.ew-preview');
    const scenes = version?.package?.scenes ?? [];
    const fromOpts = raw(scenes.map((s, i) => `<option value="${i}">${esc(`Scene ${i + 1} · ${s.role ?? s.id}`)}</option>`).join(''));
    const toOpts = raw(scenes.map((s, i) => `<option value="${i}"${i === scenes.length - 1 ? ' selected' : ''}>${esc(`Scene ${i + 1} · ${s.role ?? s.id}`)}</option>`).join(''));
    mount(box, html`
      ${urls?.video
        ? html`<div class="phone"><video controls playsinline preload="metadata" src="${urls.video}" ${urls.cover ? raw(`poster="${esc(urls.cover)}"`) : ''}></video></div><p class="help">Last applied version. Changes appear after applying the draft.</p>`
        : html`<div class="empty">No video yet. Apply a draft (or render from the video page) — it will appear here.</div>`}
      ${scenes.length >= 1 ? (() => {
        const pg = canPreviewPart({ urls });
        return html`
        <div class="ew-range">
          <p class="small muted">Preview a section (before applying)</p>
          <div class="ew-range-row">
            <label class="field small"><span>From</span><select data-range-from>${fromOpts}</select></label>
            <label class="field small"><span>To</span><select data-range-to>${toOpts}</select></label>
          </div>
          ${pg.ok
            ? html`<button class="btn small" type="button" data-range-go>Preview this section</button>`
            : html`<span class="can-do-wrap"><button class="btn small" type="button" data-range-go aria-disabled="true">Preview this section</button><span class="can-do-reason" role="note">${pg.reason}</span><button class="btn sm" type="button" data-range-render>Render</button></span>`}
          <span class="ew-range-status small" data-range-status aria-live="polite"></span>
          <div data-range-result></div>
        </div>`;
      })() : ''}
    `);
    cancelRangePoll?.(); // cancel any active poll before wiring the new preview pane
    cancelRangePoll = wireRangePreview(box, { id, versionId: version?.id, finishedVideo: data.d.finishedVideo });
  }

  function syncStepDone() {
    const s = STEPS[index()];
    const history = data.draft?.history ?? [];
    el.querySelectorAll('.ew-steps [data-step]').forEach((b) => {
      const sk = b.dataset.step;
      const isDone = !data.draft?.stale && stepDone(history, sk);
      b.classList.toggle('done', isDone && sk !== s.key);
      const numEl = b.querySelector('.ew-num');
      if (numEl) numEl.textContent = isDone && sk !== s.key ? '✓' : STEPS.findIndex((st) => st.key === sk) + 1;
    });
  }

  function chrome() {
    const i = index();
    const s = STEPS[i];
    el.querySelector('.ew').dataset.ewStep = s.key;
    el.querySelectorAll('.ew-steps [data-step]').forEach((b) => {
      const on = b.dataset.step === s.key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    el.querySelector('.ew-panel').setAttribute('aria-labelledby', `ew-tab-${s.key}`);
    // C2 Slice 3: "Step N of 7: Label" — no middle-dot meta string
    el.querySelector('.ew-count').textContent = `Step ${i + 1} of ${STEPS.length}: ${s.label}`;
    syncStepDone();
    const prev = el.querySelector('[data-ew-prev]');
    const next = el.querySelector('[data-ew-next]');
    prev.hidden = i === 0;
    prev.textContent = i > 0 ? `← ${STEPS[i - 1].label}` : '';
    next.hidden = i === STEPS.length - 1;
    next.textContent = i < STEPS.length - 1 ? `Next: ${STEPS[i + 1].label} →` : '';
    keepTabInView(el.querySelector('.ew-steps'));
    draftChip();
  }

  function draftChip() {
    const chip = el.querySelector('.ew-draft');
    const applyBtn = el.querySelector('[data-ew-apply]');
    if (!chip) return;
    const locked = Boolean(LOCKED[data.d.item.state]);
    // stale: the applied version changed under this draft; the server refuses it until the draft is reset (Cut step)
    const [text, tone] = !draftState || locked ? ['', '']
      : draftState.stale ? [EDITOR_WS.EDITOR_STALE, 'warn']
        : draftState.dirty ? [EDITOR_WS.EDITOR_UNSAVED, 'pending']
          : ['✓ Applied', 'done'];
    chip.textContent = text;
    chip.dataset.tone = tone;
    applyBtn.disabled = locked || !draftState?.dirty || Boolean(draftState?.stale);
    applyBtn.hidden = locked;
    const finished = el.querySelector('[data-ew-finished]');
    finished.hidden = locked || !draftState?.finished;
  }

  async function showStep() {
    const mine = ++epoch;
    cleanupStep?.();
    cleanupStep = null;
    const panel = el.querySelector('.ew-panel');
    mount(panel, html`<div class="empty">Loading ${STEPS[index()].label.toLowerCase()}…</div>`);
    const current = () => !disposed && mine === epoch;
    try {
      const cleanup = await mountStep(step(), panel, {
        d: data.d, jobs: data.jobs, refresh, current,
        previewVideo: () => el.querySelector('.ew-preview video'),
        onDraft: (draft) => {
          draftState = { dirty: Boolean(draft.dirty), stale: Boolean(draft.stale), rev: draft.rev, finished: draft.bakedWarning === true, baseVersionId: draft.baseVersionId };
          if (Array.isArray(draft.history)) { data.draft = draft; if (current()) syncStepDone(); }
          changes?.sync(draft);
          if (current()) { showRecoveryBannerOnce(draft); draftChip(); }
        },
      });
      if (current()) cleanupStep = cleanup; else cleanup?.();
    } catch (err) {
      if (current()) mount(panel, html`<div class="alert danger" role="alert">${STEPS[index()].label} could not load: ${err.message}</div>`);
    }
    if (!draftState && current()) {
      // The steps that do not read the draft still show whether one is waiting to be applied.
      api('GET', endpoint(id)).then((draft) => { if (current()) { draftState = { dirty: Boolean(draft.dirty), stale: Boolean(draft.stale), rev: draft.rev, finished: draft.bakedWarning === true, baseVersionId: draft.baseVersionId }; showRecoveryBannerOnce(draft); draftChip(); } }).catch(() => {});
    }
  }

  function go(key) {
    if (key === step() || disposed) return;
    activeStep.set(id, key);
    chrome();
    showStep();
  }

  async function apply(e) {
    const btn = e.currentTarget;
    if (GUARDED.has(data.d.item.state) && btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = data.d.item.state === 'scheduled' ? 'Apply: schedule hatega' : 'Apply: approval hategi';
      btn.classList.add('danger');
      return;
    }
    delete btn.dataset.confirm;
    btn.disabled = true;
    let applied = false;
    try {
      const draft = await api('GET', endpoint(id));
      const result = await api('POST', endpoint(id, 'apply'), { rev: draft.rev });
      applied = true;
      toast(result.waitingFor ? `Draft applied. Waiting for ${result.waitingFor}.` : 'Draft applied. The new version renders now; review it on the video page.');
      draftState = null;
      await refresh();
    } catch (err) {
      if (applied) {
        // the apply went through; only the reload failed — nothing is left to apply, so the button stays off
        toast('Draft applied, but this page could not reload. Open the video page to see the new version.', 'bad');
        return;
      }
      toast(`${err.message}${err.hint ? ` ${err.hint}` : ''}`, 'bad');
      btn.textContent = EDITOR_WS.EDITOR_APPLY_BTN;
      btn.classList.remove('danger');
      draftChip();
    }
  }

  async function refresh() {
    if (disposed) return;
    data = await load();
    if (disposed) return;
    cleanupStep?.();
    cleanupStep = null;
    // the state may have changed (approval revoked, new version): redraw the header too; bail if now no-render
    if (!shell()) return;
    keepSuggest();
    keepChanges();
    preview();
    chrome();
    await showStep();
  }

  const onKey = (e) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || disposed) return;
    const t = e.target;
    if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable || t.closest?.('[contenteditable=""], [contenteditable="true"]'))) return;
    if (dialogOpen(el.ownerDocument)) return;
    const mod = e.ctrlKey || e.metaKey;
    const lower = String(e.key).toLowerCase();
    if (mod && !e.shiftKey && lower === 'z') {
      const undo = el.querySelector('[data-undo]');
      if (undo && !undo.disabled) { e.preventDefault(); undo.click(); }
      return;
    }
    if (mod && ((e.shiftKey && lower === 'z') || (!e.shiftKey && lower === 'y'))) {
      const redo = el.querySelector('[data-redo]');
      if (redo && !redo.disabled) { e.preventDefault(); redo.click(); }
      return;
    }
    if (mod) return;
    const vid = el.querySelector('.ew-preview video') ?? el.querySelector('.ew-panel video');
    if (!vid || !el.isConnected) return;
    if (e.key === ' ') {
      if (t?.tagName === 'VIDEO' || t?.closest?.('button, a[href], summary, [role="tab"], [role="button"]')) return;
      e.preventDefault();
      if (vid.paused) vid.play?.().catch(() => {}); else vid.pause?.();
    } else if (bracketDirection(e) && Number.isFinite(vid.duration)) {
      e.preventDefault();
      const delta = (e.shiftKey ? 1 : 0.25) * bracketDirection(e);
      vid.pause?.();
      vid.currentTime = Math.min(vid.duration, Math.max(0, vid.currentTime + delta));
    }
  };
  el.ownerDocument.addEventListener('keydown', onKey);

  if (!shell()) { el.ownerDocument.removeEventListener('keydown', onKey); return { destroy() {} }; }   // no-render guard; nothing to clean up
  keepSuggest();
  keepChanges();
  preview();
  chrome();
  await showStep();
  if (focus) focusSection(focus);
  return { destroy() { disposed = true; epoch++; el.ownerDocument.removeEventListener('keydown', onKey); suggest?.destroy(); changes?.destroy(); cleanupStep?.(); cancelRangePoll?.(); cancelRangePoll = null; el.querySelector('.ew-preview video')?.pause(); } };
}
