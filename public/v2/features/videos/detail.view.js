// R4-V2 P4-B2: the video page: head (title, stage tracker, Edit video), the 9:16 player with the warning ticks, the status box (one
// sentence, one button) and four tabs (pp-tabs): Checks, Script, Takes (the v1 AI Edit panel, mounted through the legacy modules) and
// Details. detailHtml() and the panel builders return escaped markup from a model (videos.api.js buildDetailModel); mountDetail() adds
// the player, the tabs and the events. The approve gate is paintGate(): ticks and reasons move the button and its visible reason.
import { html, mount } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { STRINGS } from '../../strings/en.js';
import { icon, attr, safeLang, fmt, plural, button } from '../../ui/button.js';
import { poster } from '../../ui/poster.js';
import { stageTracker } from '../../ui/stage-tracker.js';
import { statusBox } from '../../ui/status-box.js';
import { field } from '../../ui/field.js';
import { error as errorBox, announceError } from '../../ui/state.js';
import { createTabs } from '../../ui/pp-tabs.js';
import { createPlayer } from '../../ui/pp-player.js';
import { approveGate, reasonOk } from './videos.api.js';

const T = STRINGS.videos;
const lines = (text) => html`<ul class="cg-list">${text}</ul>`;

function editLink(m) {
  return m.editHref ? html`<p class="vd-edit"><a class="btn" href="${m.editHref}">${icon('pen')}${T.detail.edit}</a><span class="vd-hint">${T.detail.editHint}</span></p>` : '';
}

/** The whole page of one video except the player, the tabs and their panels (mountDetail adds those into the slots). */
export function detailHtml(m) {
  const s = m.status;
  const primary = s.primary ? { id: 'vd-primary', ...s.primary } : undefined;
  const noVideo = m.player ? '' : html`<div class="stage">${poster({ video: { title: m.title, short: m.title }, size: 'lg' })}</div><p class="vd-note">${T.detail.noVideo}</p>`;
  return html`<p class="vd-back"><a class="btn btn-quiet back" href="#/videos">${icon('chev-l')}${T.detail.back}</a></p><header class="vd-head">${m.eyebrow ? html`<p class="mono vd-eyebrow">${m.eyebrow}</p>` : ''}<h2 class="vd-title" id="vd-title"${attr('lang', safeLang(m.lang))}>${m.title}</h2>${stageTracker({ stage: m.stage })}${editLink(m)}</header><div data-slot="error"></div><div class="vd-grid"><div class="vd-player" data-slot="player">${noVideo}</div>${statusBox({ stage: m.stage, overlay: m.overlay, line: s.line, sub: s.sub, primary })}<div class="vd-tabs" data-slot="tabs"></div></div>`;
}

// ---------- the Checks tab ----------
const manualText = (total, left) => (left ? plural(left, T.checks.manualLeft) : fmt(T.checks.manualDone, { n: total }));
const chip = (c) => html`<button class="tcbtn" type="button" data-seek="${c.t}" aria-label="${fmt(T.checks.seekFrom, { time: c.label })}">${c.label}</button>`;
const warnItem = (w) => html`<li><span class="warn-at">${w.chips.map(chip)}</span><span><strong>${w.label}</strong> ${w.detail}</span></li>`;
const manualItem = (x) => html`<label><input type="checkbox" data-manual="${x.id}"${attr('checked', x.checked ? true : null)}><span>${x.label}${x.detail ? html` <span class="vd-hint">${x.detail}</span>` : ''}</span></label>`;
const mustFixItem = (x) => html`<li><strong>${x.label}</strong> ${x.fix ?? x.detail}<br>${T.checks.mustFix}</li>`;
const reasonField = (x, i) => field({ id: `reason-${i}`, label: `${x.label}: ${T.checks.reasonLabel}`, value: x.reason, max: 300, attrs: { 'data-reason': x.id } });

const passedGroup = (c) => html`<details class="checkgroup"><summary><span class="cg-good">${icon('check')}</span>${plural(c.passed.length, T.checks.passed)}${icon('chev-r', 'chev')}</summary>${lines(c.passed.map((x) => html`<li>${x.label}</li>`))}</details>`;
const warnsGroup = (c, approved) => (c.warns.length ? html`<details class="checkgroup" open><summary><span class="cg-warn">${icon('alert')}</span>${plural(c.warns.length, T.checks.warns)}${icon('chev-r', 'chev')}</summary><ul class="warnlist">${c.warns.map(warnItem)}</ul><p class="cg-body">${approved ? T.checks.warnsDone : T.checks.warnsNote}</p></details>` : '');
const failsGroup = (c) => (c.fails.length ? html`<section class="checkgroup"><p class="cg-h"><span class="cg-bad">${icon('x')}</span>${plural(c.fails.length, T.checks.fails)}</p>${lines(c.mustFix.map(mustFixItem))}${c.overridable.map(reasonField)}</section>` : '');
const manualGroup = (c) => (c.manual.length ? html`<fieldset class="checkgroup"><legend class="u-sr-only">${T.checks.manual}</legend><p class="cg-h"><span class="cg-you">${icon('hand')}</span><span id="manual-h">${manualText(c.manual.length, c.manual.filter((x) => !x.checked).length)}</span></p><div class="checklist">${c.manual.map(manualItem)}</div></fieldset>` : '');

/** The Checks tab: before approval the warnings (with a seek chip for every moment named), failures and the checks to tick; after it a short summary. */
export function checksPanelHtml(m) {
  const c = m.checks;
  if (!c) return html`<p class="vd-note">${T.checks.none}</p>`;
  if (m.stage !== 'review') {
    const head = m.approved ? html`<p class="cg-h"><span class="cg-good">${icon('check')}</span>${fmt(T.checks.approved, { n: m.versionNo ?? 1 })}</p>` : '';
    return html`${head}${passedGroup(c)}${warnsGroup(c, m.approved)}`;
  }
  return html`${passedGroup(c)}${warnsGroup(c, false)}${failsGroup(c)}${manualGroup(c)}`;
}

const scriptPanelHtml = (m) => (m.script.lines.length
  ? html`<ol class="script-lines"${attr('lang', safeLang(m.script.lang))}>${m.script.lines.map((l) => html`<li>${l}</li>`)}</ol>${m.script.canRecord ? button({ size: 'sm', label: T.script.recordLink, action: 'record' }) : ''}`
  : html`<p class="vd-note">${T.script.empty}</p>`);
const detailsPanelHtml = (m) => html`<dl class="kv">${m.details.map((r) => html`<div><dt>${r.k}</dt><dd>${r.v}</dd></div>`)}</dl>`;

// ---------- mounting ----------
function mountPlayer(slotEl, p) {
  const player = createPlayer({ video: { src: p.src, poster: p.poster, duration: p.duration }, chapters: p.chapters, warnings: p.warnings, labels: T.player });
  const stage = slotEl.ownerDocument.createElement('div');
  stage.className = 'stage';
  stage.append(player.el);
  slotEl.append(stage);
  return player;
}

/** Shows a failed action above the player (an error box and the assertive region; a toast is never used for an error). */
export function showActionError(root, what) {
  const slot = root.querySelector('[data-slot="error"]');
  if (slot) mount(slot, errorBox({ what }));
  announceError(what);
}

/**
 * root = the element holding detailHtml(m). deps = { tab, detail, refresh, onTick(id, on), onReason(id, text) }.
 * Returns { tabs, player, destroy }. The Takes tab loads the v1 AI Edit panel the first time it is shown, through the legacy module.
 */
export function mountDetail(root, m, deps) {
  let alive = true;
  const player = m.player ? mountPlayer(root.querySelector('[data-slot="player"]'), m.player) : null;
  let takesStarted = false;
  const startTakes = () => {
    const panel = root.querySelector('.pp-tabs__panel[data-tab="takes"]');
    if (takesStarted || !panel) return;
    takesStarted = true;
    mount(panel, html`<p class="vd-note">${T.takes.loading}</p>`);
    import('../../../js/views/studio-aiedit.js')
      .then((v1) => v1.mountAiEdit(panel, deps.detail, deps.refresh, () => alive && tabs.selectedId() === 'takes'))
      .catch((err) => { if (alive) { mount(panel, html`<p class="vd-note">${fmt(T.takes.failed, { why: err.message })}</p>`); announceError(fmt(T.takes.failed, { why: err.message })); } });
  };
  const tabs = createTabs({
    label: T.detail.tabsLabel, selected: deps.tab ?? m.defaultTab, onSelect: (id) => { if (id === 'takes') startTakes(); },
    tabs: [
      { id: 'checks', label: T.detail.tabs.checks, panel: (el) => mount(el, checksPanelHtml(m)) },
      { id: 'script', label: T.detail.tabs.script, panel: (el) => mount(el, scriptPanelHtml(m)) },
      { id: 'takes', label: T.detail.tabs.takes, panel: (el) => mount(el, html`<p class="vd-note">${T.takes.loading}</p>`) },
      { id: 'details', label: T.detail.tabs.details, panel: (el) => mount(el, detailsPanelHtml(m)) },
    ],
  });
  root.querySelector('[data-slot="tabs"]').append(tabs.el);
  if (tabs.selectedId() === 'takes') startTakes();

  const locked = Boolean(m.status.primary?.locked); // Approve is grey for a reason the ticks cannot change (stale checks)
  function paintGate() {
    const btn = root.querySelector('#vd-primary');
    if (!btn || m.stage !== 'review' || !m.checks || locked) return;
    const boxes = [...root.querySelectorAll('[data-manual]')];
    const left = boxes.filter((b) => !b.checked).length;
    const gate = approveGate({ manual: boxes.length, ticked: boxes.length - left, mustFix: m.checks.mustFix.length, needReason: [...root.querySelectorAll('[data-reason]')].filter((f) => !reasonOk(f.value)).length });
    let why = root.querySelector('#vd-primary-why');
    if (!gate.enabled && !why) {
      why = btn.ownerDocument.createElement('span');
      why.id = 'vd-primary-why';
      why.className = 'btn-why';
      btn.parentElement.append(why); // the button is the last child of the status box, so the reason follows it, as in detailHtml()
    }
    if (why) { why.textContent = gate.reason; why.hidden = gate.enabled; }
    if (gate.enabled) { btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-describedby'); } else { btn.setAttribute('aria-disabled', 'true'); btn.setAttribute('aria-describedby', 'vd-primary-why'); }
    const head = root.querySelector('#manual-h');
    if (head) head.textContent = manualText(boxes.length, left);
    if (!gate.enabled) delete btn.dataset.said;
    else if (!btn.dataset.said) { btn.dataset.said = 'yes'; announce('polite', T.gate.ready); }
  }

  root.addEventListener('change', (ev) => {
    const box = ev.target.closest?.('[data-manual]');
    if (!box) return;
    deps.onTick(box.dataset.manual, box.checked);
    paintGate();
  });
  root.addEventListener('input', (ev) => {
    const input = ev.target.closest?.('[data-reason]');
    if (!input) return;
    deps.onReason(input.dataset.reason, input.value);
    paintGate();
  });
  root.addEventListener('click', (ev) => {
    const at = ev.target.closest?.('[data-seek]');
    if (!at || !player) return;
    player.seek(Number(at.dataset.seek));
    root.querySelector('.pp-player__range')?.focus();
  });
  return Object.freeze({ tabs, player, destroy() { alive = false; player?.destroy(); } });
}
