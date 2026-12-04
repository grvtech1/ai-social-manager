// R4-V2 P7-S1: Settings > System. Seven tabs (?tab=): Safety and backups (default), Jobs, Health, Costs and Kaggle, Data and logs, Backup and Kaggle settings
// (the old "Advanced" tab: ?tab=advanced) and Research and reports. Contract of settings.route.js (P7-S2): render(bodyEl, rest, params, ctx) draws ONLY the
// body. The fields (backups, Kaggle, AI clips, research, reports) report to ctx.edits and the route's save bar saves them. Everything else acts at once and
// says so: the emergency stop (asks first, the question starts on Cancel), the pause switches, backups, jobs, the series card and the Kaggle checks.
// Backups, restores and settings are laptop only: on a phone (ctx.laptop is false) the page is read-only, except that a phone may Stop publishing
// and switch a pause on (Release and a switch that resumes stay unavailable: "Only on the laptop").
import { html } from '../../core/dom.js';
import { toggleSwitch } from '../../ui/switch.js';
import { STRINGS } from '../../strings/en.js';
import { loadSettings } from './settings-a.api.js';
import { loadOps, loadJobs, loadHealth, loadCosts, loadDataFlows, loadLogs, loadCloudBatches } from './system.api.js';
import { ALL_SYSTEM_FIELDS, SYSTEM_FIELDS } from './system.model.js';
import { safetyHtml, safetyActions, pauseSwitch, createPauseClick } from './system.safety.js';
import { jobsHtml, jobActions, healthHtml, costsHtml, costActions, dataHtml, kaggleConnHtml, seriesHtml, connActions, risoEngineHtml, risoEngineActions, loadRisoEngine } from './system.panels.js';
import { lazyApi } from '../../core/jobs.js';
import { control, bindSettingsForm } from './settings-a.form.js';
import { card, fold, isWide, lockControls, bindActions, lazyTabs, problem, done, errorText, focusAfter } from './settings-a.parts.js';

const T = STRINGS.settingsA;
const S = T.system;
const F = S.fields;
const meta = (spec) => ({ label: F[spec.key].label, hint: F[spec.key].hint, options: F[spec.key].options });
const fields = (specs, settings) => html`<div class="pp-set-fields">${specs.map((s) => control(s, settings, meta(s)))}</div>`;

/** The "Backup and Kaggle settings" tab: backups, Kaggle and AI clips fields (they report to the save bar), then the Kaggle connection card. */
export function advancedHtml(settings, batches = null, { readOnly = false, open = true } = {}) {
  const A = S.advanced;
  return html`<div data-slot="form" class="pp-set-formroot">${card({ id: 'sys-backup-set', title: A.backup, sub: A.backupSub, body: fields(SYSTEM_FIELDS.backup, settings) })}${fold({ open, id: 'sys-kaggle-set', title: A.kaggle, state: settings.cloud?.enabled ? T.common.on : T.common.off, sub: A.kaggleSub, body: fields(SYSTEM_FIELDS.kaggle, settings) })}${fold({ open, id: 'sys-clips-set', title: A.clips, sub: A.clipsSub, body: fields(SYSTEM_FIELDS.clips, settings) })}${fold({ open, id: 'sys-riso-set', title: A.riso, sub: A.risoSub, body: fields(SYSTEM_FIELDS.riso, settings) })}</div>${kaggleConnHtml(batches, { readOnly, open })}`;
}

/** The whole tab: the fields and cards above, then the Riso engine card (which pack renders; Update / Activate) once the
 *  Riso switch is on (its route answers only then). */
export function advancedTabHtml(settings, batches, engineData, { readOnly = false, open = true } = {}) {
  const engine = settings?.risoReels?.enabled ? risoEngineHtml(engineData ?? {}, { readOnly, open }) : '';
  return `${advancedHtml(settings, batches, { readOnly, open })}${engine}`;
}

/** The "Research and reports" tab: content mix, research and reports fields (save bar), then the series card (saves on its own). */
export function researchHtml(settings, { readOnly = false, open = true } = {}) {
  const A = S.advanced;
  return html`<div data-slot="form" class="pp-set-formroot">${card({ id: 'sys-research-set', title: A.research, sub: A.researchSub, body: fields(SYSTEM_FIELDS.research, settings) })}${fold({ open, id: 'sys-reports-set', title: A.reports, sub: A.reportsSub, body: fields(SYSTEM_FIELDS.reports, settings) })}</div>${seriesHtml(settings.series, { readOnly, open })}`;
}

/** render(bodyEl, rest, params, ctx) -> { destroy } */
export async function render(bodyEl, rest, params = {}, ctx = {}, deps = {}) {
  const readOnly = ctx.laptop === false;
  const saved = () => ctx.edits.settings();
  let tabs = null;
  let ops = null;
  const bindings = [];
  bodyEl.setAttribute('data-screen', 'settings-system');
  bodyEl.replaceChildren();
  const host = bodyEl.ownerDocument.createElement('div');
  bodyEl.append(host);
  const draw = (build) => async (panel) => { panel.innerHTML = String(await build(panel)); if (readOnly) lockControls(panel); };
  const formTab = (specs, build) => async (panel) => {
    panel.innerHTML = String(await build());
    const root = panel.querySelector('[data-slot="form"]');
    if (readOnly) lockControls(panel);
    bindings.push(bindSettingsForm(root, { specs, edits: ctx.edits, readOnly }));
  };

  const loaders = [
    { id: 'safety', label: S.tabs.safety, load: draw(async () => { ops = await loadOps(deps); return safetyHtml(ops, { readOnly }); }) },
    { id: 'jobs', label: S.tabs.jobs, load: draw(async () => jobsHtml(await loadJobs(deps), { readOnly })) },
    { id: 'health', label: S.tabs.health, load: draw(async () => healthHtml(await loadHealth(deps))) },
    { id: 'costs', label: S.tabs.costs, load: draw(async () => costsHtml(await loadCosts(deps), { readOnly })) },
    { id: 'data', label: S.tabs.data, load: draw(async () => { const [flows, logs] = await Promise.all([loadDataFlows(deps), loadLogs(deps)]); return dataHtml({ flows, logs }); }) },
    { id: 'advanced', label: S.tabs.advanced, load: formTab([...SYSTEM_FIELDS.backup, ...SYSTEM_FIELDS.kaggle, ...SYSTEM_FIELDS.clips, ...SYSTEM_FIELDS.riso], async () => {
      const settings = saved();
      const batches = await loadCloudBatches(deps).catch(() => null);
      const engine = settings.risoReels?.enabled ? await loadRisoEngine(deps) : null;
      return advancedTabHtml(settings, batches, engine, { readOnly, open: isWide() });
    }) },
    { id: 'research', label: S.tabs.research, load: formTab([...SYSTEM_FIELDS.research, ...SYSTEM_FIELDS.reports], async () => { await loadSettings(deps); return researchHtml(saved(), { readOnly, open: isWide() }); }) },
  ];
  tabs = lazyTabs({ host, label: S.tabsLabel, selected: params.tab, tabs: loaders });

  // a panel is drawn again after an action: focus goes back to the control that did it (else the panel), not to the page
  const panelOf = (id) => host.querySelector(`.pp-tabs__panel[data-tab="${id}"]`);
  const ctxFor = (id) => ({ root: bodyEl, reload: () => tabs.reload(id), ops: () => ops, focus: (...sel) => focusAfter(panelOf(id), ...sel) });
  const shown = () => tabs.tabs.selectedId();
  const stopActions = bindActions(bodyEl, {
    ...safetyActions(ctxFor('safety')),
    ...jobActions(ctxFor('jobs')),
    ...costActions({ root: bodyEl, reload: () => tabs.reload(shown()), focus: (...sel) => focusAfter(panelOf(shown()), ...sel) }),
    ...connActions({ root: bodyEl, refresh: () => ctx.refresh() }),
    ...risoEngineActions({ api: deps.api ?? lazyApi, reload: () => tabs.reload('advanced'), root: bodyEl, done, problem }),
  }, (err, el) => problem(errorText(err), el));
  // The pause switches act at once. ONE click listener flips a switch (a form's own listener handles the switches of its fields), and a failed call flips it back.
  // A switch that is on means the part is running. On a phone only a pause is taken (a running part, a switch that is on); the page is drawn again after it, so the switch that is now off (paused) is unavailable and says why.
  const apply = async (el, on) => {
    await pauseSwitch(el, on);
    if (!readOnly) return;
    await tabs.reload('safety');
    focusAfter(panelOf('safety'), `#${el.id}`);
  };
  const pauseClick = createPauseClick({ toggle: toggleSwitch, apply, fail: (err, el) => problem(errorText(err), el), allow: (el) => !readOnly || el.getAttribute('aria-checked') === 'true' });
  const onSwitch = (ev) => {
    const el = ev.target?.closest?.('button.switch[id^="pause-"]');
    if (el) pauseClick(el);
  };
  bodyEl.addEventListener('click', onSwitch);
  return { destroy() { stopActions(); bodyEl.removeEventListener('click', onSwitch); tabs.destroy(); bindings.forEach((b) => b.destroy()); } };
}
