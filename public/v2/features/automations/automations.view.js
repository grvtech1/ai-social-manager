// R4-V2 P6-CAL: Automations markup. A table of routines on a PC (name and sentence, when, last run, next, On/Off, Run now), cards under 64 rem.
// The On/Off switch exists only where the app has a real one; the other rows say "Always on". The pause card below holds the four pauses of the app.
// Every text comes from strings/en.js (block `automations`). No inline style, no handler attribute: the route binds the click and key listeners.
import { html } from '../../core/dom.js';
import { pageHeader } from '../../ui/page-header.js';
import { button, icon, attr } from '../../ui/button.js';
import { switchControl } from '../../ui/switch.js';
import { loading, error, empty } from '../../ui/state.js';
import { STRINGS } from '../../strings/en.js';
import { summaryText, groupText } from './automations.model.js';

const T = STRINGS.automations;
const RESULT = Object.freeze({ done: ['t-live', 'check', 'live', T.result.done], fail: ['t-fix', 'x', 'fix', T.result.fail], wait: ['t-wait', 'pause', 'wait', T.result.wait] });

export const headerHtml = (model) => pageHeader({ strip: T.strip, title: T.title, summaryHtml: model ? summaryText(model.summary) : '' });

function chip(result) {
  const meta = RESULT[result];
  return meta ? html`<span class="tag ${meta[0]}" data-stage="${meta[2]}">${icon(meta[1])}${meta[3]}</span>` : '';
}

// On the phone address the server refuses every change to a setting (PUT /api/settings is laptop only) and every resume (POST /api/ops/pause with paused:false).
// So a switch that writes a setting is unavailable in both directions there, and the publishing switch (a pause) only when it would turn publishing back on.
const switchLocked = (r, laptop) => !laptop && (r.control.source === 'setting' || (r.control.source === 'pause' && !r.control.on));

function controlCell(r, laptop) {
  if (r.control.kind === 'switch') {
    const locked = switchLocked(r, laptop);
    const whyId = `au-sw-why-${r.id}`;
    return html`${switchControl({ id: `au-sw-${r.id}`, labelledBy: `au-n-${r.id}`, on: r.control.on, disabled: locked, describedBy: locked ? whyId : null })}${locked ? html`<span class="au-why" id="${whyId}">${T.onlyLaptop}</span>` : ''}`;
  }
  return html`<span class="au-always">${T.control.always}</span><span class="u-sr-only">. ${T.control.alwaysWhy}</span>`;
}

function runCell(r) {
  const run = r.run;
  if (run.kind === 'link') return html`<a class="btn btn-sm" href="${run.href}">${T.run.link}</a>`;
  if (run.kind !== 'button') return '';
  const off = !run.allowed;
  return html`<button class="btn btn-sm" type="button" id="au-run-${r.id}" data-action="run"${attr('aria-disabled', off ? 'true' : null)}${attr('aria-describedby', off ? `au-run-why-${r.id}` : null)} aria-label="${T.run.now}: ${r.name}">${T.run.now}</button>${off ? html`<span class="au-why" id="au-run-why-${r.id}">${run.reason}</span>` : ''}`;
}

function nextCell(r) {
  return r.next.kind === 'waits' ? html`<span class="au-waits">${r.next.text}</span>` : html`${r.next.text}`;
}

function rowHtml(r, laptop) {
  return html`<tr class="au-row" data-routine="${r.id}"><th scope="row" tabindex="-1" id="au-th-${r.id}"><span class="au-name" id="au-n-${r.id}">${r.name}</span><span class="au-what">${r.what}</span></th><td data-l="${T.columns.when}">${r.when}</td><td data-l="${T.columns.last}">${chip(r.last.result)}<span class="au-last">${r.last.text}</span></td><td data-l="${T.columns.next}">${nextCell(r)}</td><td data-l="${T.columns.on}">${controlCell(r, laptop)}</td><td class="au-act">${runCell(r)}</td></tr>`;
}

function tableHtml(group, byId, laptop) {
  const C = T.columns;
  const name = T.groups[group.id];
  return html`<div class="au-wrap"><table class="au-table"><caption class="u-sr-only">${T.caption}: ${name}</caption><thead><tr><th scope="col">${C.routine}</th><th scope="col">${C.when}</th><th scope="col">${C.last}</th><th scope="col">${C.next}</th><th scope="col">${C.on}</th><th scope="col"><span class="u-sr-only">${C.action}</span></th></tr></thead><tbody>${group.ids.map((id) => rowHtml(byId.get(id), laptop))}</tbody></table></div>`;
}

/** One fold: its name and what needs a look stay on the summary line, so a folded failure is still seen. `open`: a PC opens all, a phone the ones with a failure. */
function groupHtml(group, byId, open, laptop) {
  return html`<details class="au-group" id="au-g-${group.id}" data-group="${group.id}"${attr('open', open ? true : null)}><summary class="au-gsum"><span class="au-gline"><span class="au-gname">${T.groups[group.id]}</span><span class="au-gcount">${groupText(group.summary)}</span></span></summary>${tableHtml(group, byId, laptop)}</details>`;
}

// A phone may stop publishing and pause a part, but Release, Resume and switching a paused part on again are laptop actions (the server refuses them):
// there they are unavailable and say "Only on the laptop". `laptop` false = this is the phone.
const lockedOnPhone = (laptop) => (laptop ? {} : { disabledReason: T.onlyLaptop });

function bannerHtml(model, laptop) {
  const paused = model.summary.paused;
  if (!paused.length) return html``;
  const buttons = paused.map((component, i) => button({ label: component === 'worker' ? T.banner.resumeWorker : T.banner.resumeScheduler, variant: i === 0 ? 'primary' : 'secondary', action: `resume-${component}`, ...lockedOnPhone(laptop) }));
  return html`<div class="au-banner" role="group" aria-labelledby="au-pt">${icon('pause')}<div><p class="au-bt" id="au-pt">${T.banner.title}</p><p class="au-bb">${T.banner.body}</p></div><div class="au-ba">${buttons}</div></div>`;
}

function pauseItem(p, laptop) {
  const P = T.pauses;
  const locked = !laptop && !p.on; // a switch that is off = paused: switching it on would resume it
  const whyId = `au-ps-why-${p.component}`;
  const reason = locked ? html`<span class="au-what" id="${whyId}">${T.onlyLaptop}</span>` : '';
  return html`<li class="au-pitem"><div><span class="au-name" id="au-pn-${p.component}">${P[p.component].name}</span><span class="au-what">${P[p.component].what}</span>${reason}</div>${switchControl({ id: `au-ps-${p.component}`, labelledBy: `au-pn-${p.component}`, on: p.on, disabled: locked, describedBy: locked ? whyId : null })}</li>`;
}

function pausesHtml(model, laptop) {
  const P = T.pauses;
  return html`<section class="au-pauses" aria-labelledby="au-ph"><h2 class="au-h" id="au-ph">${P.heading}</h2><p class="au-hint">${P.hint}</p><ul class="au-plist">${model.pauses.map((p) => pauseItem(p, laptop))}</ul></section>`;
}

function barHtml(model, laptop) {
  if (model.stopped) return html`<div class="au-bar"><p class="au-keys">${T.keys.hint}</p></div><div class="au-stopped" role="group" aria-label="${T.stop.release}"><p class="au-stopnote">${T.stop.stoppedNote}</p>${button({ label: T.stop.release, action: 'release', ...lockedOnPhone(laptop) })}</div>`;
  return html`<div class="au-bar"><p class="au-keys">${T.keys.hint}</p><div class="au-stop">${button({ label: T.stop.button, variant: 'danger', action: 'stop' })}</div></div>`;
}

/** The whole page. model = buildAutomations(); openGroups = the ids of the folds to open (null: all); laptop false = the phone address (Release, Resume and a paused switch unavailable). */
export function automationsHtml(model, { jobsFailed = false, openGroups = null, laptop = true } = {}) {
  const byId = new Map(model.routines.map((r) => [r.id, r]));
  const groups = model.groups.length
    ? model.groups.map((g) => groupHtml(g, byId, openGroups === null || openGroups.includes(g.id), laptop))
    : empty({ title: T.empty.title, body: T.empty.body, action: { label: T.empty.action, href: '#/settings' } });
  return html`${headerHtml(model)}${barHtml(model, laptop)}${bannerHtml(model, laptop)}<p class="au-error" id="au-error" hidden></p>${jobsFailed ? html`<p class="au-note">${T.last.unavailable}</p>` : ''}<div id="au-body">${groups}${pausesHtml(model, laptop)}</div><p class="au-foot">${T.foot} <a href="#/settings/system">${T.footLink}</a></p>`;
}

export const loadingHtml = () => html`${headerHtml(null)}${loading({ shape: 'list' })}`;
export const loadFailedHtml = (what) => html`${headerHtml(null)}<div class="au-stack">${error({ what, retryAction: 'retry' })}</div>`;
