// R4-V2 P7-S2: the Settings route. render(pageEl, rest, params) -> { destroy } for #/settings and #/settings/<accounts|brand|voice|ai|rules|system>.
// It draws the frame (page header, the six-section menu, the save bar) and lazy-loads ONE section into it. Brand, Voice and Rules are drawn by this
// package; Accounts, AI and System by P7-S1 (accounts.view.js, ai.view.js, system.view.js). Until such a file exists the section shows the earlier
// Settings page at the matching tab, exactly as the F2 adapter did, so nothing is unreachable.
//
// Section contract (for S1 too): the module exports render(bodyEl, rest, params, ctx) -> optional { destroy }, and draws ONLY the section body.
//   ctx = { edits, laptop, api, say, refresh, section, problems }. A section that wants the save bar calls ctx.edits.apply(path, value, error);
//   the bar then shows "Save N changes", sends one PUT /api/settings with only the changed fields, and rebases the store.
//
// The ONE line the merge captain puts in ROUTES (core/routes.js) in place of the legacy `settings` row:
//   { key: 'settings', nav: 'settings', title: S.titles.settings, match: named('settings'), kind: 'v2',
//     redirect: (p) => (p.rest.length && !SECTION_TAB.has(p.rest[0]) ? to('settings') : null), load: () => import('../features/settings/settings.route.js') },
// and the one line in public/v2/css/v2.css after the components imports:
//   @import url('./features/settings-rules.css') layer(features);
import { html, mount } from '../../core/dom.js';
import { announce } from '../../core/a11y.js';
import { query } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { attr } from '../../ui/button.js';
import { pageHeader } from '../../ui/page-header.js';
import { saveBar } from '../../ui/save-bar.js';
import { error as errorBox } from '../../ui/state.js';
import { confirmDialog } from '../../ui/confirm-dialog.js';
import { STRINGS as S } from '../../strings/en.js';
import { SECTIONS, createEditStore, isLaptopHost, isOwn, legacyTabFor, sectionOf } from './settings-b.logic.js';
import { createSaveController, guardLeaving } from './settings-b.save.js';
import { failText } from '../../core/request.js';
import { INDEX } from './settings-index.js';

const T = S.settingsB;
const NAMES = S.command.settingsNames;
const SETTINGS_KEY = 'settings-b:load';

/**
 * On a phone the section menu is a row that scrolls sideways: scroll the open section into view (centred) after the page is on screen, and take
 * no focus. A wide screen shows the menu as a column: nothing to scroll. Returns whether it queued the scroll.
 */
export function scrollActiveIntoView(navEl, { win = globalThis, later = (fn) => win.setTimeout?.(fn, 0) } = {}) {
  if (!win.matchMedia?.('(max-width: 63.99rem)')?.matches) return false;
  later(() => navEl.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' }));
  return true;
}

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'settings', nav: 'settings', title: S.titles.settings, match: (p) => p.name === 'settings', kind: 'v2', load: () => import('./settings.route.js') });

const LOADERS = Object.freeze({
  accounts: () => import('./accounts.view.js'),
  brand: () => import('./brand.view.js'),
  voice: () => import('./voice.view.js'),
  ai: () => import('./ai.view.js'),
  rules: () => import('./rules.view.js'),
  system: () => import('./system.view.js'),
});

const el = (doc, tag, attrs = {}) => {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

const navHtml = (section) => html`<ul class="pps-nav-list">${SECTIONS.map((s) => html`<li><a class="pps-nav-link" href="#/settings/${s}"${attr('aria-current', s === section ? 'page' : null)}>${NAMES[s]}</a></li>`)}</ul>`;
/** The settings the "not valid" note names, in plain words and once each: the field's own label, else the area it belongs to, else a plain fallback. Never the dotted path. */
export const problemNames = (problems) => [...new Set(problems.map((p) => {
  if (!p.path) return T.page.allSettings;
  const area = String(p.path).split('.')[0];
  return T.f[p.path]?.label ?? (Object.hasOwn(T.page.areas, area) ? T.page.areas[area] : T.page.otherSetting);
}))];
const without = (params, key) => Object.fromEntries(Object.entries(params ?? {}).filter(([k]) => k !== key));
const quietly = (handle) => { try { handle?.destroy?.(); } catch (err) { console.error('A settings section did not close cleanly', err); } };

/** The earlier Settings page, at the tab that belongs to `section`, for a section whose v2 file does not exist yet. */
async function drawLegacy(bodyEl, section, params) {
  const legacy = await import('../../../js/views/setup.js');
  const holder = bodyEl.ownerDocument.createElement('div');
  bodyEl.replaceChildren(holder);
  await legacy.render(holder, [], { ...without(params, 'tab'), tab: legacyTabFor(section, params) });
}

/**
 * deps (tests): api, ask, load(section), paint(el, markup), say, the leave question (named confirm), hostname, win, doc, go(hash), legacy(bodyEl, section, params).
 */
export async function render(pageEl, rest, params, deps = {}) {
  const doc = deps.doc ?? pageEl.ownerDocument;
  const win = deps.win ?? globalThis;
  const api = deps.api ?? lazyApi;
  const ask = deps.ask ?? query;
  const say = deps.say ?? announce;
  const paint = deps.paint ?? mount;
  const load = deps.load ?? ((name) => LOADERS[name]());
  const askLeave = deps.confirm ?? confirmDialog;
  const go = deps.go ?? ((hash) => { win.location.hash = hash; });
  const section = sectionOf(rest);
  const own = isOwn(section);
  const laptop = isLaptopHost(deps.hostname ?? win.location?.hostname);

  // ----- the frame, built from nodes so every part the page looks up is a real element -----
  const header = el(doc, 'div');
  const navEl = el(doc, 'nav', { class: 'pps-nav', 'aria-label': T.page.sectionsLabel });
  const notes = el(doc, 'div', { class: 'pps-notes' });
  const bodyEl = el(doc, 'div', { class: 'pps-body', id: 'pps-body' });
  const barEl = el(doc, 'div', { class: 'pps-bar' });
  const statusEl = el(doc, 'p', { class: 'pps-status', id: 'pps-status', tabindex: '-1' });
  const slotEl = el(doc, 'div', { class: 'pps-bar' });
  statusEl.hidden = true;
  barEl.append(statusEl, slotEl);
  const main = el(doc, 'div', { class: 'pps-main' });
  main.append(notes, bodyEl, barEl);
  const layout = el(doc, 'div', { class: 'pps-layout' });
  layout.append(navEl, main);
  pageEl.setAttribute('data-screen', 'settings');
  pageEl.replaceChildren(header, layout);
  paint(header, pageHeader({ strip: S.nav.settings, title: NAMES[section], summaryHtml: own ? T.intro[section] : undefined }));
  paint(navEl, navHtml(section));
  (deps.scrollNav ?? scrollActiveIntoView)(navEl, { win });

  // Phase 5: add a "Section" select for narrow screens (hidden at >= 64rem via CSS).
  const sectionSel = doc.createElement('select');
  sectionSel.className = 'pps-nav-select';
  sectionSel.setAttribute('aria-label', 'Section');
  for (const s of SECTIONS) {
    const opt = doc.createElement('option');
    opt.value = s;
    opt.textContent = NAMES[s];
    if (s === section) opt.selected = true;
    sectionSel.append(opt);
  }
  sectionSel.addEventListener('change', () => { go(`#/settings/${sectionSel.value}`); });
  navEl.append(sectionSel);

  let data;
  try {
    data = await ask(SETTINGS_KEY, () => api('GET', '/api/settings'), { ttl: 0 });
  } catch (err) {
    if (err?.name === 'AbortError') return { destroy() {} };
    paint(bodyEl, errorBox({ what: failText(err, T.page.loadFailed), retryAction: 'retry' }));
    say('assertive', failText(err, T.page.loadFailed));
    // Try again draws the page again; what that returns (its leave guard, its listeners) is kept and destroyed with this page.
    let retried = null;
    let retrying = false;
    let closed = false;
    const retry = async (ev) => {
      if (retrying || closed || !ev.target.closest?.('[data-action="retry"]')) return;
      retrying = true;
      try {
        const next = await render(pageEl, rest, params, deps);
        if (closed) next?.destroy?.(); else retried = next;
      } finally { retrying = false; }
    };
    bodyEl.addEventListener('click', retry);
    return {
      destroy() {
        closed = true;
        bodyEl.removeEventListener('click', retry);
        retried?.destroy?.();
      },
    };
  }

  const edits = createEditStore({ settings: data.settings, memory: data.brandMemory });
  let alive = true;
  let handle = null;
  let drawn = 0;
  let status = null;

  async function refresh() {
    const fresh = await api('GET', '/api/settings');
    if (alive) edits.rebase({ settings: fresh.settings, memory: fresh.brandMemory });
  }
  const ctx = Object.freeze({ edits, laptop, api, say, refresh, section, problems: data.problems ?? [] });

  // ----- notes above the form -----
  if (!laptop || own) {
    const lines = [];
    if (!laptop) lines.push(html`<p class="pps-note" data-tone="info">${T.page.phoneNote}</p>`); // every section: a phone cannot change settings
    else lines.push(html`<p class="pps-note hint">${T.page.saveHint}</p>`);
    if (own && data.problems?.length) lines.push(html`<p class="pps-note" data-tone="warn">${T.page.problems.replace('{list}', problemNames(data.problems).join(', '))}</p>`);
    paint(notes, html`${lines}`);
  }

  // ----- the save bar -----
  const paintBar = (count) => {
    if (status && count > 0 && status.tone === 'ok') status = null; // a new change ends "Saved"
    statusEl.textContent = status?.text ?? '';
    statusEl.hidden = !status;
    if (status) statusEl.setAttribute('data-tone', status.tone); else statusEl.removeAttribute('data-tone');
    paint(slotEl, saveBar({ count }));
  };
  const focusPath = (path) => {
    const target = bodyEl.querySelector(['input', 'textarea', 'select', 'button'].map((t) => `[data-path="${path}"] ${t}`).join(', '));
    for (let fold = target?.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.setAttribute('open', '');
    const panel = target?.closest('[role="tabpanel"]');
    if (panel?.hidden) bodyEl.querySelector(`[role="tab"][aria-controls="${panel.id}"]`)?.click();
    target?.focus();
  };
  const controller = createSaveController({
    store: edits, api, say, laptop,
    paint: paintBar,
    showStatus: (text, tone) => { status = { text, tone }; paintBar(edits.count()); },
    focusPath,
    onSaved: () => {
      win.dispatchEvent?.(new win.CustomEvent('app:settings-changed'));
      if (!pageEl.contains(doc.activeElement)) statusEl.focus({ preventScroll: true }); // the Save button just left the page
    },
    onDiscarded: () => { status = { text: T.bar.discarded, tone: 'ok' }; paintBar(0); drawSection().then(() => statusEl.focus({ preventScroll: true })); },
  });
  const onBar = (ev) => {
    const action = ev.target.closest?.('[data-action]')?.dataset?.action;
    if (action === 'save') controller.save();
    else if (action === 'discard') controller.discard();
  };
  slotEl.addEventListener('click', onBar);
  pageEl.addEventListener('keydown', controller.onKeydown);
  const stopGuard = guardLeaving({
    store: edits, doc, win, go, currentHash: () => win.location?.hash ?? '',
    ask: () => askLeave({ title: T.bar.leaveTitle, body: T.bar.leaveBody, confirmLabel: T.bar.leaveConfirm, cancelLabel: T.bar.leaveStay, danger: false }),
  });

  // ----- the section -----
  async function drawSection() {
    const mine = ++drawn;
    quietly(handle);
    handle = null;
    bodyEl.replaceChildren();
    let mod = null;
    try {
      mod = await load(section);
    } catch (err) {
      if (own) { paint(bodyEl, errorBox({ what: T.page.loadFailed })); say('assertive', T.page.loadFailed); console.error('A settings section did not load', err); return; }
    }
    if (!alive || mine !== drawn) return;
    if (typeof mod?.render === 'function') {
      const made = (await mod.render(bodyEl, rest.slice(1), params, ctx)) ?? null;
      if (alive && mine === drawn) handle = made; else quietly(made);
    } else {
      await (deps.legacy ?? drawLegacy)(bodyEl, section, params);
    }
  }
  await drawSection();

  // If a ?field= param names a known path, focus that field. Validate against INDEX so raw URL text never reaches a querySelector.
  // Use a microtask (Promise) so it fires after drawSection() has settled but before setImmediate-based tick helpers in tests.
  const reqField = params?.field;
  if (typeof reqField === 'string' && Object.prototype.hasOwnProperty.call(INDEX, reqField)) {
    Promise.resolve().then(() => { if (alive) focusPath(reqField); });
  }

  return {
    destroy() {
      alive = false;
      stopGuard();
      slotEl.removeEventListener('click', onBar);
      pageEl.removeEventListener('keydown', controller.onKeydown);
      quietly(handle);
    },
  };
}
