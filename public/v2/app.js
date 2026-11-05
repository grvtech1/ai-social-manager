// v2 boot: the tab bar and the bottom bar from the NAV table, the v1 `state` bridge, the theme, then the router.
// Every v1 page runs unchanged inside this shell (plan 2.5): it finds #toasts, #alert-region and #modal-root, reads
// `state.settings` / `state.tz` / `state.ops`, and listens to four window events. The bridge below is the one
// documented exception to the immutability rule; it is deleted with v1 (P10).
import { api, state, toast, modal, html, raw, mount } from './core/dom.js';
import { createRouter } from './core/router.js';
import { NAV } from './core/routes.js';
import { STRINGS as S } from './strings/en.js';

const viewEl = document.getElementById('view');

// ── navigation (plan 2.1 + v6): one NAV table feeds the tab bar, the gear, the bottom bar and the More sheet ──
const icon = (name) => raw(`<svg class="i" width="24" height="24" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`);
const label = (n) => S.nav[n.key];
const tabLink = (n) => html`<a${n.tab ? raw(` class="${n.tab}"`) : ''} href="${n.hash}" data-nav="${n.key}">${icon(n.icon)}<span class="lbl">${label(n)}</span></a>`;
const barLink = (n) => html`<a href="${n.hash}" data-nav="${n.key}"><span class="pill">${icon(n.icon)}</span>${label(n)}</a>`;
const gearLink = (n) => html`<a class="btn btn-icon gear" href="${n.hash}" data-nav="${n.key}" aria-label="${label(n)}">${icon(n.icon)}</a>`;
const moreTab = html`<button class="nav-more" type="button" data-shell="more" data-nav="more" aria-haspopup="dialog">${icon('more')}<span class="lbl">${S.nav.more}</span></button>`;
const moreBar = html`<button type="button" data-shell="more" data-nav="more-p" aria-haspopup="dialog"><span class="pill">${icon('more')}</span>${S.nav.more}</button>`;

mount(document.getElementById('tab-nav'), html`${NAV.filter((n) => n.tab !== null).map(tabLink)}${moreTab}`);
mount(document.getElementById('bottom-nav'), html`${NAV.filter((n) => n.phone === 'bar').map(barLink)}${moreBar}`);
document.getElementById('pagebar').insertAdjacentHTML('beforeend', String(html`${NAV.filter((n) => n.gear).map(gearLink)}`));

function markNav(navKey) {
  const inMore = NAV.some((n) => n.key === navKey && n.phone === 'more');
  for (const el of document.querySelectorAll('[data-nav]')) {
    const k = el.dataset.nav;
    const current = k === navKey || ((k === 'more' || k === 'more-p') && inMore);
    if (current) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
}

// What does not fit the bottom bar (and, on a narrow laptop window, the tab bar) sits behind More. A v1 modal() is the sheet until pp-dialog exists (P3).
let closeMore = null;
function openMore() {
  const link = (n) => html`<a href="${n.hash}">${icon(n.icon)}${label(n)}</a>`;
  closeMore = modal(S.nav.moreTitle, html`<nav class="sheet-body" aria-label="${S.nav.moreTitle}" data-more-sheet><div class="subnav">${NAV.filter((n) => n.phone === 'more').map(link)}<button class="btn btn-quiet more-theme" type="button" data-shell="theme"></button></div></nav>`);
  showTheme(currentTheme);
}

// ── system pill: what the app is doing, in words; it opens Automations ──
function systemState(ops) {
  if (ops?.emergencyStop) return 'stopped';
  return Object.values(ops?.paused ?? {}).some(Boolean) ? 'paused' : 'running';
}

function showSystem(ops) {
  const s = systemState(ops);
  for (const pill of document.querySelectorAll('[data-sys]')) {
    pill.hidden = false;
    pill.dataset.state = s;
    pill.setAttribute('aria-label', S.system[s].label);
    pill.querySelector('[data-sys-text]').textContent = S.system[s].text;
  }
}

// ── the v1 bridge: settings, the emergency stop and the theme ──
let lastStopped = null;
function applyOps(ops) {
  state.ops = ops; // R4-V2 F2: v1 pages read it
  showSystem(ops);
  const stopped = Boolean(ops?.emergencyStop);
  // An open Settings page follows the stop (public/js/views/setup.js listens); only a real change is re-emitted.
  if (lastStopped !== null && stopped !== lastStopped) window.dispatchEvent(new CustomEvent('app:estop-banner', { detail: ops }));
  lastStopped = stopped;
}

async function loadSettings() {
  const s = await api('GET', '/api/settings');
  state.settings = s.settings; // R4-V2 F2: the same two lines as public/js/app.js:33-35
  state.tz = s.settings.publishing.timezone;
  applyOps(s.ops);
}

const settingsFailed = (err) => toast(`${S.errors.settings} (${err.message})`, 'bad');

// ── theme: Auto follows the device, Dark and Light are kept in this browser (theme-boot.js applies them before the first paint) ──
const THEMES = ['auto', 'dark', 'light'];
function storedTheme() {
  try {
    const t = localStorage.getItem('theme');
    return THEMES.includes(t) ? t : 'auto';
  } catch {
    return 'auto'; // storage blocked: Auto
  }
}
let currentTheme = storedTheme();

function showTheme(theme) {
  const name = S.theme[theme];
  const hint = theme === 'auto' ? ` (${S.theme.autoHint})` : '';
  for (const b of document.querySelectorAll('[data-shell="theme"]')) {
    b.textContent = `${S.theme.prefix}: ${name}`;
    b.setAttribute('aria-label', `${S.theme.prefix}: ${name}${hint}. ${S.theme.change}`);
  }
}

function applyTheme(theme) {
  currentTheme = theme;
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  try {
    if (theme === 'auto') localStorage.removeItem('theme');
    else localStorage.setItem('theme', theme);
  } catch { /* storage blocked: the choice lasts until the page is closed */ }
  showTheme(theme);
}

// ── page chrome that follows the route ──
// A legacy page's toast() relies on #toasts being a polite status region; a v2-owned page has exactly two live regions (X9).
function setLegacyToasts(on) {
  const el = document.getElementById('toasts');
  if (on) { el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); }
  else { el.removeAttribute('role'); el.removeAttribute('aria-live'); }
}

function onRoute(r) {
  document.documentElement.dataset.route = r.key; // 'edit' hides the tab bar and the bottom bar (plan 2.2)
  document.title = `${r.title} · ${S.app.name}`;
  viewEl.dataset.kind = r.kind; // 'legacy' | 'v2'
  markNav(r.nav);
  setLegacyToasts(r.kind === 'legacy');
}

document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  // A link in the More sheet to the page already open changes no address: close the sheet here (after the click has navigated).
  if (e.target.closest('[data-more-sheet] a')) { setTimeout(() => { closeMore?.(); closeMore = null; }, 0); return; }
  const el = e.target.closest('[data-shell]');
  if (!el) return;
  if (el.dataset.shell === 'theme') applyTheme(THEMES[(THEMES.indexOf(currentTheme) + 1) % THEMES.length]);
  else if (el.dataset.shell === 'more') openMore();
  else if (el.dataset.shell === 'skip') { e.preventDefault(); viewEl.focus({ preventScroll: true }); } // not a route: the address stays
});

const router = createRouter({ viewEl, onRoute });
window.addEventListener('hashchange', () => { closeMore?.(); closeMore = null; });
window.addEventListener('hashchange', () => router.route());
window.addEventListener('app:settings-changed', () => loadSettings().catch(settingsFailed));
window.addEventListener('app:estop-changed', (e) => applyOps(e.detail));
window.addEventListener('app:theme', (e) => { if (THEMES.includes(e.detail)) applyTheme(e.detail); });

await loadSettings().catch(settingsFailed);
await router.route();
