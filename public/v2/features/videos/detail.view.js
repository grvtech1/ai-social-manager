// The video page draws the preview, review action and sections from buildDetailModel. The Takes panel loads the legacy editor on demand.
// The review action follows the creator's checks. The publishing panel reports the recorded state of each destination.
import { html, mount } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { whereToFix } from '../../shared/where-to-fix.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, safeLang, fmt, plural, button } from '../../ui/button.js';
import { poster } from '../../ui/poster.js';
import { stageTracker } from '../../ui/stage-tracker.js';
import { statusBox } from '../../ui/status-box.js';
import { error as errorBox, announceError } from '../../ui/state.js';
import { createTabs } from '../../ui/pp-tabs.js';
import { createPlayer } from '../../ui/pp-player.js';
import { approveGate, manualKey } from './approve.model.js';
import { actionsHtml } from './actions.view.js'; // the tools panel (groups of visible buttons): actions.view.js
import { acceptHtml, acceptedHtml } from './qc-accept.view.js';
import { buildFbReview } from '../../shared/publish-extras.js';

const T = STRINGS.videos;
const lines = (text) => html`<ul class="cg-list">${text}</ul>`;

function editLink(m) {
  return m.editHref ? html`<p class="vd-edit"><a class="btn" href="${m.editHref}">${icon('pen')}${T.detail.edit}</a><span class="vd-hint">${T.detail.editHint}</span></p>` : '';
}

const reviewPrimary = (m, gate = m.gate) => {
  const p = m.status.primary;
  if (m.stage !== 'review' || p?.action !== 'approve' || p.locked || gate.enabled) return p;
  // the reason ("Tick 6 checks to approve") is read with the button, not only seen next to it (code review, 22 Nov)
  return { action: 'open-checks', label: gate.left ? plural(gate.left, T.gate.goTo) : T.actions.checkAgain, describedBy: 'vd-primary-why' };
};

/** The status box: one tag, one sentence, one button. */
export function statusHtml(m) {
  const s = m.status;
  const review = m.stage === 'review';
  const primary = reviewPrimary(m);
  const reason = review && s.primary?.action === 'approve' && !s.primary.locked
    ? html`<span id="vd-primary-why" class="btn-why"${attr('hidden', m.gate.enabled ? true : null)}>${m.gate.reason}</span>` : '';
  return statusBox({ stage: m.stage, overlay: m.overlay, line: s.line, sub: s.sub === m.reviewCounts ? '' : s.sub,
    summary: m.reviewCounts, note: review && s.line !== T.status.review ? T.status.review : '', reason,
    primary: primary ? { id: 'vd-primary', ...primary } : undefined, secondary: s.secondary ? { id: 'vd-secondary', ...s.secondary } : undefined });
}

/** The whole page of one video except the player, the tabs and their panels (mountDetail adds those into the slots). */
export function detailHtml(m) {
  // no file to play: the real cover when the video has one (the list's picture), the drawn poster only when it has none
  const still = m.coverUrl
    ? html`<span class="vthumb vd-cover"><img src="${m.coverUrl}" alt="${m.title}" width="1080" height="1920" decoding="async"></span>`
    : poster({ video: { title: m.title, short: m.title }, size: 'lg' });
  const noVideo = m.player ? '' : html`<div class="vd-draft"><div class="stage">${still}</div><p class="vd-note">${m.coverUrl ? T.detail.noFile : T.detail.noVideo}</p></div>`;
  const meta = [m.eyebrow, m.versionNo == null ? '' : fmt(T.detail.version, { n: m.versionNo })].filter(Boolean).join(' · ');
  const tools = html`<div class="vd-tools">${editLink(m)}${actionsHtml(m)}</div>`;
  const publishing = m.defaultTab === 'publishing';
  const player = html`<div class="vd-player" data-slot="player">${noVideo}</div>`;
  const tabs = html`<div class="vd-tabs" data-slot="tabs"></div>`;
  // 7 Dec: the status box (what is wrong, what to do) comes first and the tools panel directly under it, before the tabs, at every stage.
  // (mountDetail moves it after the tabs on a phone in review and publishing, where watching and approving come first.)
  return html`<p class="vd-back"><a class="btn btn-quiet back" href="#/videos">${icon('chev-l')}${T.detail.back}</a></p><header class="vd-head">${meta ? html`<p class="mono vd-eyebrow">${meta}</p>` : ''}<h2 class="vd-title" id="vd-title"${attr('lang', safeLang(m.lang))}>${m.title}</h2><div data-slot="tracker">${stageTracker({ stage: m.stage })}</div></header><div data-slot="error"></div><div class="vd-grid"><div class="vd-status" data-slot="status">${statusHtml(m)}</div>${tools}${publishing ? html`${tabs}${player}` : html`${player}${tabs}`}<div class="vd-numbers" data-slot="numbers"></div></div><div class="vd-bar" data-slot="bar" hidden></div>`;
}

// ---------- the Checks tab ----------
const manualText = (total, left) => (left ? plural(left, T.checks.manualLeft) : fmt(T.checks.manualDone, { n: total }));
const chip = (c) => html`<button class="tcbtn" type="button" data-seek="${c.t}" aria-label="${fmt(T.checks.seekFrom, { time: c.label })}">${c.label}</button>`;
const warnItem = (w) => html`<li><span class="warn-at">${w.chips.map(chip)}</span><span><strong>${w.label}</strong> ${w.detail}</span></li>`;
const manualItem = (x) => html`<label><input type="checkbox" data-manual="${x.id}"${attr('checked', x.checked ? true : null)}><span>${x.label}${x.detail ? html` <span class="vd-hint">${x.detail}</span>` : ''}</span></label>`;

const passedGroup = (c) => html`<details class="checkgroup"><summary><span class="cg-good">${icon('check')}</span>${plural(c.passed.length, T.checks.passed)}${icon('chev-r', 'chev')}</summary>${lines(c.passed.map((x) => html`<li>${x.label}</li>`))}</details>`;
const warnsGroup = (c, approved) => (c.warns.length ? html`<details class="checkgroup" open><summary><span class="cg-warn">${icon('alert')}</span>${plural(c.warns.length, T.checks.warns)}${icon('chev-r', 'chev')}</summary><ul class="warnlist">${c.warns.map(warnItem)}</ul><p class="cg-body">${approved ? T.checks.warnsDone : T.checks.warnsNote}</p></details>` : '');
// The failing checks and his one tick (qc-accept.view.js): hard ones say how to fix; the taste ones share one box.
const failsGroup = (m) => acceptHtml(m.accept, { chip });
const manualGroup = (c) => (c.manual.length ? html`<fieldset class="checkgroup"><legend class="u-sr-only">${T.checks.manual}</legend><p class="cg-h"><span class="cg-you">${icon('hand')}</span><span id="manual-h">${manualText(c.manual.length, c.manual.filter((x) => !x.checked).length)}</span></p><div class="checklist">${c.manual.map(manualItem)}</div></fieldset>` : '');

/** The Checks tab: before approval the warnings (with a seek chip for every moment named), failures and the checks to tick; after it a short summary. */
export function checksPanelHtml(m) {
  const c = m.checks;
  if (!c) return html`<p class="vd-note">${T.checks.none}</p>`;
  if (m.stage !== 'review') {
    const head = m.approved ? html`<p class="cg-h"><span class="cg-good">${icon('check')}</span>${fmt(T.checks.approved, { n: m.versionNo ?? 1 })}</p>` : '';
    return html`${head}${acceptedHtml(m.accept)}${passedGroup(c)}${warnsGroup(c, m.approved)}`;
  }
  return html`${failsGroup(m)}${manualGroup(c)}${warnsGroup(c, false)}${passedGroup(c)}`;
}

const scriptPanelHtml = (m) => (m.script.lines.length
  ? html`<ol class="script-lines"${attr('lang', safeLang(m.script.lang))}>${m.script.lines.map((l) => html`<li>${l}</li>`)}</ol>${m.script.canRecord ? button({ size: 'sm', label: T.script.recordLink, action: 'record' }) : ''}`
  : html`<p class="vd-note">${T.script.empty}</p>`);
const detailsPanelHtml = (m) => html`<dl class="kv">${m.details.map((r) => html`<div><dt>${r.k}</dt><dd>${r.v}</dd></div>`)}</dl>`;
const publishingPanelHtml = (m) => html`<h3 class="vd-publish-title">${T.destinations.heading}</h3>${m.destinations?.length
  ? html`<dl class="vd-destinations">${m.destinations.map((p) => html`<div><dt>${p.label}</dt><dd><strong>${p.status}</strong><span>${[p.earlier ? T.destinations.earlier : '', p.when, p.previous].filter(Boolean).join(' · ')}</span>${p.note ? html`<span>${p.note}</span>` : ''}${p.offer ? html`<span>${p.offer.text}</span><span><button class="btn btn-primary btn-sm" type="button" data-action="catch-up" data-post="${p.offer.postId}" data-key="${p.offer.key}">${p.offer.button}</button></span>` : ''}</dd></div>`)}</dl>`
  : html`<p class="vd-note">${T.destinations.none}</p>`}${m.remainingPlatforms?.length && m.status.primary?.action !== 'publish'
  ? html`<p class="vd-publish-action">${button({ label: T.actions.publishRemaining, action: 'publish-remaining' })}</p>` : ''}${m.destinations?.some((p) => p.key === 'reconcile' || p.key === 'check')
  ? html`<p class="vd-publish-action">${button({ label: T.destinations.recovery, href: '#/settings/accounts?tab=tools' })}</p>` : ''}`;

// ---------- mounting ----------
function mountPlayer(slotEl, p) {
  const player = createPlayer({ video: { src: p.src, poster: p.poster, duration: p.duration }, chapters: p.chapters, warnings: p.warnings, labels: T.player });
  const stage = slotEl.ownerDocument.createElement('div');
  stage.className = 'stage';
  stage.append(player.el);
  slotEl.append(stage);
  if (p.source) { // Slice 1A B2: the steps are not matched to scenes; the file it came from helps find the part
    const note = slotEl.ownerDocument.createElement('p');
    note.className = 'vd-note';
    note.setAttribute('data-source', '');
    note.textContent = fmt(T.detail.source, { name: p.source });
    slotEl.append(note);
  }
  return player;
}

/** Shows a failed action above the player (an error box and the assertive region; a toast is never used for an error). */
export function showActionError(root, raw) {
  const what = whereToFix(raw).text; // a v1 page name in the server's words becomes the v2 place
  const slot = root.querySelector('[data-slot="error"]');
  if (slot) mount(slot, errorBox({ what }));
  announceError(what);
}

/** Calls cb(true|false) with whether el is on the screen; returns stop(). Without IntersectionObserver the bar simply never shows. */
function watchOnScreen(el, cb) {
  const IO = globalThis.IntersectionObserver;
  if (typeof IO !== 'function') return () => {};
  const io = new IO((entries) => cb(entries.at(-1).isIntersecting));
  io.observe(el);
  return () => io.disconnect();
}

/**
 * root = the element holding detailHtml(m). deps = { tab, detail, refresh, onTick(id, on), onAccept(on), onScreen(key, on) } (onAccept: his one
 * "I watched this version" tick; onScreen: his box for one flagged screen).
 * deps.observe(el, cb) -> stop() is for tests. Returns { tabs, player, update(model, detail), destroy }. The Takes tab loads the v1 AI Edit panel the first time it is shown, through the legacy module.
 * The page draws every video into the SAME root, so destroy() must take the root's listeners off: a paint that stayed listening would
 * answer the next video's ticks. update() puts a newer model of the same video (its state or jobs changed) into the status box, the
 * tracker and the panels whose words changed; the player and the tab strip are not rebuilt.
 */
export function mountDetail(root, m, deps) {
  let alive = true;
  let model = m;
  let answer = deps.detail;
  const markLayout = (model) => {
    const flags = { 'data-review-compact': model.stage === 'review', 'data-publish-stage': model.defaultTab === 'publishing' };
    for (const [attr, show] of Object.entries(flags)) { if (show) root.setAttribute(attr, ''); else root.removeAttribute(attr); }
  };
  markLayout(m);
  const player = m.player ? mountPlayer(root.querySelector('[data-slot="player"]'), m.player) : null;
  let takesStarted = false;
  // toClips: the page was opened to add his clips (New video, or the end of the recording page), and they come below four other steps
  const startTakes = ({ toClips = false } = {}) => {
    const panel = root.querySelector('.pp-tabs__panel[data-tab="takes"]');
    if (takesStarted || !panel) return;
    takesStarted = true;
    mount(panel, html`<p class="vd-note">${T.takes.loading}</p>`);
    import('../../../js/views/studio-aiedit.js')
      .then((v1) => v1.mountAiEdit(panel, answer, refreshTakes, () => alive && tabs.selectedId() === 'takes'))
      .then(() => { if (toClips && alive) panel.querySelector('#ae-takes')?.scrollIntoView({ block: 'start' }); })
      .catch((err) => { if (alive) { mount(panel, html`<p class="vd-note">${fmt(T.takes.failed, { why: err.message })}</p>`); announceError(fmt(T.takes.failed, { why: err.message })); } });
  };
  // the panel redraws itself from a fresh answer, as the v1 page did: draw the video page again, then start the panel again
  const refreshTakes = async () => {
    await deps.refresh();
    if (alive) { takesStarted = false; if (tabs.selectedId() === 'takes') startTakes(); }
  };
  const PANELS = { checks: checksPanelHtml, script: scriptPanelHtml, details: detailsPanelHtml, publishing: publishingPanelHtml };
  let drawn = {}; // the markup each panel was last given
  const paintPanel = (id, el) => { const markup = PANELS[id](model); drawn = { ...drawn, [id]: String(markup) }; mount(el, markup); };
  const tabs = createTabs({
    label: T.detail.tabsLabel, selected: deps.tab ?? m.defaultTab, onSelect: (id) => { if (id === 'takes') startTakes(); },
    tabs: [
      { id: 'checks', label: T.detail.tabs.checks, panel: (el) => paintPanel('checks', el) },
      { id: 'publishing', label: T.detail.tabs.publishing, panel: (el) => paintPanel('publishing', el) },
      { id: 'script', label: T.detail.tabs.script, panel: (el) => paintPanel('script', el) },
      { id: 'takes', label: T.detail.tabs.takes, panel: (el) => mount(el, html`<p class="vd-note">${T.takes.loading}</p>`) },
      { id: 'details', label: T.detail.tabs.details, panel: (el) => paintPanel('details', el) },
    ],
  });
  root.querySelector('[data-slot="tabs"]').append(tabs.el);
  if (tabs.selectedId() === 'takes') startTakes({ toClips: deps.fresh && deps.tab === 'takes' });

  // Facebook cut review row: shown below the status when fbNeedsReview is true.
  // deps.approveFbCut(id): POST /api/content/:id/fb-version/ok; deps.onFbDone: refresh after OK.
  const doc = root.ownerDocument;
  const fbReview = buildFbReview(doc, {
    h: (d, tag, attrs = {}, ...kids) => {
      const e = d.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? '' : String(v));
      e.append(...kids); return e;
    },
  }, {
    videoId: m.id,
    fbNeedsReview: Boolean(deps.fbNeedsReview),
    fbUrl: deps.fbUrl ?? null,
    approveFbCut: deps.approveFbCut ?? (() => Promise.resolve()),
    onDone: deps.onFbDone ?? deps.refresh ?? (() => {}),
  });
  root.querySelector('[data-slot="status"]')?.after(fbReview.node);

  // The tools panel sits right under the status box (before the tabs) at every stage. Only on a phone, in review and publishing, where watching
  // and approving come first, it follows the tabs. It is moved in the page itself, so what is seen is what the keyboard and a screen reader walk.
  const oneColumn = () => {
    const grid = root.querySelector('.vd-grid');
    const columns = grid ? String(globalThis.getComputedStyle?.(grid)?.gridTemplateColumns ?? 'none') : 'none';
    return columns !== 'none' && columns.trim().split(/\s+/).length === 1;
  };
  function placeTools() {
    const tools = root.querySelector('.vd-tools');
    const anchor = (model.stage === 'review' || model.defaultTab === 'publishing') && oneColumn() ? root.querySelector('[data-slot="tabs"]') : fbReview.node;
    if (!tools || !anchor || tools.previousElementSibling === anchor) return;
    const held = tools.contains(doc.activeElement) ? doc.activeElement : null; // moving a node drops the focus that sits in it
    anchor.after(tools);
    held?.focus();
  }

  function openChecks() {
    tabs.select('checks');
    const panel = root.querySelector('.pp-tabs__panel[data-tab="checks"]');
    const firstManual = panel.querySelector('[data-manual]:not(:checked)');
    const firstPrivacy = panel.querySelector('[data-privacy]:not(:checked)');
    const firstFix = panel.querySelector('.checkgroup');
    const firstAccept = panel.querySelector('[data-accept]:not(:checked)');
    const target = model.status.primary?.action === 'approve'
      ? firstManual ?? firstAccept ?? panel : firstPrivacy ?? firstFix ?? firstManual ?? panel;
    if (!target.matches('input, button, [tabindex]')) {
      // focusable only while it holds focus: a lasting tabindex left the panel in the focus graph after a redraw (code review, 22 Nov)
      target.setAttribute('tabindex', '-1');
      target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  }

  let gateOpen = m.stage === 'review' && m.gate.enabled; // Approve is ready is said when the gate opens, not on every redraw
  function paintGate() {
    const btn = root.querySelector('#vd-primary');
    if (!btn || model.stage !== 'review' || !model.checks) return;
    const boxes = [...root.querySelectorAll('[data-manual]')];
    const left = boxes.filter((b) => !b.checked).length;
    const head = root.querySelector('#manual-h');
    if (head) head.textContent = manualText(boxes.length, left);
    const primary = model.status.primary;
    if (primary?.action !== 'approve' || primary.locked) return;
    const accept = root.querySelector('[data-accept]');
    const screensDone = model.accept?.privacy?.done && !model.accept.screenRow ? 1 : 0; // every flagged screen confirmed: not a fix any more
    const gate = approveGate({ manual: boxes.length, ticked: boxes.length - left, mustFix: model.checks.mustFix.length - screensDone, needTick: accept && !accept.checked ? 1 : 0 });
    const next = reviewPrimary(model, gate);
    btn.textContent = next.label;
    btn.setAttribute('data-action', next.action);
    if (next.describedBy) btn.setAttribute('aria-describedby', next.describedBy); else btn.removeAttribute('aria-describedby');
    const why = root.querySelector('#vd-primary-why');
    if (why) { why.textContent = gate.reason; why.hidden = gate.enabled; }
    if (gate.enabled && !gateOpen) announce('polite', T.gate.ready);
    gateOpen = gate.enabled;
    paintBar();
  }

  const onChange = (ev) => {
    const accept = ev.target.closest?.('[data-accept]');
    if (accept) { deps.onAccept?.(accept.checked); return; } // the page draws the new model (status line, gate) through update()
    const screen = ev.target.closest?.('[data-privacy]');
    if (screen) { deps.onScreen?.(screen.dataset.privacy, screen.checked); return; } // his own look at one flagged screen, the same way
    const box = ev.target.closest?.('[data-manual]');
    if (!box) return;
    deps.onTick(box.dataset.manual, box.checked);
    paintGate();
  };
  const onClick = (ev) => {
    const at = ev.target.closest?.('[data-seek]');
    if (!at || !player) return;
    player.seek(Number(at.dataset.seek));
    root.querySelector('.pp-player__range')?.focus();
  };
  root.addEventListener('change', onChange);
  root.addEventListener('click', onClick);

  // The button he just pressed (Approve, Publish, Try again) is replaced by the redraw, and focus would fall to the page. When focus was in
  // the status box it goes to the new button; with no button (the app is working now) to the sentence, which a screen reader then reads.
  function redrawStatus(next) {
    const slot = root.querySelector('[data-slot="status"]');
    const active = root.ownerDocument.activeElement;
    const hadFocus = Boolean(active && slot.contains(active));
    mount(slot, statusHtml(next));
    const target = hadFocus ? (slot.querySelector('#vd-primary') ?? slot.querySelector('.status-line')) : null;
    if (target) {
      if (!target.matches('a, button')) target.setAttribute('tabindex', '-1');
      target.focus();
    }
    watchPrimary();
    paintBar();
  }

  // D2: on a phone the main button scrolls away while he ticks the checks below it. While the real one is off the screen it is repeated in a
  // bar above the bottom nav (the same action, the same state and the same reason); on the screen the bar holds nothing, so there is one main button.
  const observe = deps.observe ?? watchOnScreen;
  let stopWatching = () => {};
  let primaryOnScreen = true;
  function watchPrimary() {
    stopWatching();
    const btn = root.querySelector('#vd-primary');
    if (!btn || model.stage === 'review') { primaryOnScreen = true; stopWatching = () => {}; }
    else stopWatching = observe(btn, (on) => { primaryOnScreen = on; paintBar(); });
  }
  function paintBar() {
    const bar = root.querySelector('[data-slot="bar"]');
    if (!bar) return;
    const btn = root.querySelector('#vd-primary');
    const doc = root.ownerDocument;
    const hadFocus = bar.contains(doc.activeElement);
    const action = btn?.getAttribute('data-action');
    if (primaryOnScreen || !btn || btn.localName !== 'button' || !action) {
      bar.replaceChildren();
      bar.hidden = true;
      if (hadFocus) btn?.focus();
      return;
    }
    const copy = doc.createElement('button');
    copy.setAttribute('type', 'button');
    copy.className = 'btn btn-neo vd-bar__btn';
    copy.setAttribute('data-action', action);
    copy.textContent = btn.textContent;
    const parts = [copy];
    if (btn.getAttribute('aria-disabled') === 'true') {
      copy.setAttribute('aria-disabled', 'true');
      const why = root.querySelector('#vd-primary-why')?.textContent ?? '';
      if (why) {
        const line = doc.createElement('p');
        line.id = 'vd-bar-why';
        line.className = 'vd-bar__why';
        line.textContent = why;
        copy.setAttribute('aria-describedby', line.id);
        parts.push(line);
      }
    }
    bar.replaceChildren(...parts);
    bar.hidden = false;
    if (hadFocus) copy.focus();
  }

  function update(next, nextAnswer) {
    const wasReview = model.stage === 'review';
    const wasPublishing = model.defaultTab === 'publishing';
    const checksChanged = manualKey(answer) !== manualKey(nextAnswer);
    model = next;
    answer = nextAnswer;
    const publishing = next.defaultTab === 'publishing';
    markLayout(next);
    if (wasPublishing !== publishing) {
      const panel = root.querySelector('[data-slot="tabs"]');
      const stage = root.querySelector('[data-slot="player"]');
      if (publishing) stage.before?.(panel); else stage.after?.(panel);
    }
    placeTools();
    gateOpen = next.stage === 'review' && next.gate.enabled;
    redrawStatus(next);
    mount(root.querySelector('[data-slot="tracker"]'), stageTracker({ stage: next.stage }));
    for (const id of Object.keys(PANELS)) {
      const panel = root.querySelector('.pp-tabs__panel[data-tab="' + id + '"]');
      if (panel && ((id === 'checks' && checksChanged) || String(PANELS[id](next)) !== drawn[id])) repaintKeepingFocus(id, panel);
    }
    if (wasReview && next.defaultTab === 'publishing') tabs.select('publishing');
    paintGate();
  }
  // A redrawn panel puts focus back on the control he was on (the "I watched this version" box has an id), not on the page.
  function repaintKeepingFocus(id, panel) {
    const was = root.ownerDocument.activeElement;
    const focused = was && panel.contains(was) ? was : null;
    paintPanel(id, panel);
    if (!focused) return;
    const replacement = [...panel.querySelectorAll('[id], [data-manual], [data-privacy]')].find((el) =>
      (focused.id && el.id === focused.id) || (focused.dataset.manual && el.dataset.manual === focused.dataset.manual)
        || (focused.dataset.privacy && el.dataset.privacy === focused.dataset.privacy));
    replacement?.focus({ preventScroll: true });
  }
  watchPrimary();
  placeTools();
  const watchSize = globalThis.ResizeObserver ? new globalThis.ResizeObserver(placeTools) : null; // a window made narrow or wide moves it again
  watchSize?.observe(root);
  return Object.freeze({
    tabs, player, update, openChecks,
    destroy() {
      alive = false;
      stopWatching();
      watchSize?.disconnect();
      player?.destroy();
      root.removeEventListener('change', onChange);
      root.removeEventListener('click', onClick);
    },
  });
}
