// v2 boot: the tab bar and the bottom bar from the NAV table, the v1 `state` bridge, the theme, then the router.
// Every v1 page runs unchanged inside this shell (plan 2.5): it finds #toasts, #alert-region and #modal-root, reads
// `state.settings` / `state.tz` / `state.ops`, and listens to four window events. The bridge below is the one
// documented exception to the immutability rule; it is deleted with v1 (P10).
import { api, state, toast, raw, mount } from './core/dom.js';
import { createRouter } from './core/router.js';
import { createToastForwarder } from './core/toast-forward.js';
import { createLoadingSayer } from './core/loading-say.js';
import { NAV, makeNav } from './core/routes.js';
import { STRINGS as S } from './strings/en.js';
import { railNav, fill, applyCounts } from './ui/shell/rail.js';
import { bottomNav, createMoreSheet } from './ui/shell/bottom-nav.js';
import { paintSystem } from './ui/shell/system-pill.js';
import { pageBarHtml, topbarActionsHtml, startShell } from './ui/shell/page-bar.js';

const viewEl = document.getElementById('view');

// ── navigation (plan 2.1 + v6): one NAV table feeds the tab bar, the gear, the bottom bar and the More sheet ──
let navState = NAV;
function rebuildNav() {
  mount(document.getElementById('tab-nav'), raw(railNav({ navItems: navState })));
  mount(document.getElementById('bottom-nav'), raw(bottomNav({ navItems: navState })));
}
rebuildNav();
mount(document.getElementById('pagebar'), raw(pageBarHtml()));
document.querySelector('.topbar').insertAdjacentHTML('beforeend', topbarActionsHtml());

function markNav(navKey) {
  const inMore = navState.some((n) => n.key === navKey && n.phone === 'more');
  for (const el of document.querySelectorAll('[data-nav]')) {
    const k = el.dataset.nav;
    const current = k === navKey || ((k === 'more' || k === 'more-p') && inMore);
    if (current) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
}

// What does not fit the bottom bar (and, on a narrow laptop window, the tab bar) sits behind More. R4-V2 B3: the sheet is pp-dialog's
// (Tab trap, Esc, focus back to More), loaded on first use; present() is the one function that knows which dialog it is.
let currentNav = 'today';
// The last badge numbers (app:counts), so a menu rebuilt after a Settings save (Series shown or hidden) keeps its
// badges and its current-page mark instead of waiting for the next poll and the next page change.
let lastCounts = {};
window.addEventListener('app:counts', (e) => { lastCounts = e.detail ?? {}; });
function refreshNav() {
  navState = makeNav(Boolean(state.settings?.risoReels?.enabled));
  rebuildNav();
  applyCounts(document, lastCounts);
  markNav(currentNav);
}
const present = async (title, content, { onClose }) => {
  const { createDialog } = await import('./ui/pp-dialog.js');
  return createDialog({ title, content, sheet: true, closeLabel: S.keys.close, onClose }).open();
};
const more = createMoreSheet({ present, getRoute: () => currentNav, getNavItems: () => navState });
async function openMore() {
  try {
    await more.open();
  } catch (err) {
    console.error('The More sheet did not open', err);
    toast(S.shell.loadFailed, 'bad');
    return;
  }
  showTheme(currentTheme);
}

// ── the v1 bridge: settings, the emergency stop and the theme ──
let lastStopped = null;
function applyOps(ops) {
  state.ops = ops; // R4-V2 F2: v1 pages read it
  paintSystem(document, ops);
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

// A v1 view embedded in a v2 page still calls toast(); #toasts is not live there, so its success toasts are said through the polite region (core/toast-forward.js).
const toastForward = createToastForwarder({ doc: document });
// A v2 page still loading after a moment says "Loading…" once, through the same polite region (core/loading-say.js).
const loadingSayer = createLoadingSayer({ doc: document });

function onRoute(r) {
  document.documentElement.dataset.route = r.key; // 'edit' hides the tab bar and the bottom bar (plan 2.2)
  document.title = `${r.title} · ${S.app.name}`;
  viewEl.dataset.kind = r.kind; // 'legacy' | 'v2'
  currentNav = r.nav;
  markNav(r.nav);
  setLegacyToasts(r.kind === 'legacy');
  if (r.kind === 'v2') { toastForward.start(); loadingSayer.start(); } else { toastForward.stop(); loadingSayer.stop(); }
}

document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return;
  // A link in the More sheet to the page already open changes no address: close the sheet here (after the click has navigated).
  if (e.target.closest('[data-more-sheet] a')) { setTimeout(() => more.close(), 0); return; }
  const el = e.target.closest('[data-shell]');
  if (!el) return;
  if (el.dataset.shell === 'theme') {
    applyTheme(THEMES[(THEMES.indexOf(currentTheme) + 1) % THEMES.length]);
    more.say(fill(S.shell.themeSaid, { name: S.theme[currentTheme] })); // R4-V2 B3: said inside the open sheet (the page's polite region is inert behind a modal)
  }
  else if (el.dataset.shell === 'more') openMore();
  else if (el.dataset.shell === 'skip') { e.preventDefault(); viewEl.focus({ preventScroll: true }); } // not a route: the address stays
});

const router = createRouter({ viewEl, onRoute });
startShell();
window.addEventListener('hashchange', () => more.close());
window.addEventListener('hashchange', () => router.route());
window.addEventListener('app:settings-changed', () => loadSettings().then(refreshNav).catch(settingsFailed));
window.addEventListener('app:estop-changed', (e) => applyOps(e.detail));
window.addEventListener('app:theme', (e) => { if (THEMES.includes(e.detail)) applyTheme(e.detail); });

// R4-V2 wave 2: the shared app data (R4-P4-DATA-CORE-API.md) fills the rail badges (Today, Videos, Inbox, Posts) on every page and follows the
// jobs poller. It loads beside the settings and the first page, and on first use, so the boot closure stays small. A failure is logged and
// leaves the badges empty; it never stops the page.
import('./core/store.js').then(({ getAppData }) => getAppData().start()).catch((err) => console.error('The shell badges did not start', err));

await loadSettings().catch(settingsFailed);
// Update nav to include Series when risoReels is enabled
navState = makeNav(Boolean(state.settings?.risoReels?.enabled));
rebuildNav();
// Start the new-video chooser listener (lazily; keeps the boot closure small)
import('./ui/new-video-chooser.js').then(({ startChooserListener }) => {
  startChooserListener({
    win: window,
    doc: document,
    getRisoEnabled: () => Boolean(state.settings?.risoReels?.enabled),
    // The newest videos (not ideas) from the shared snapshot the Videos page uses; no snapshot -> the chooser shows its error.
    getVideos: async () => {
      const { loadVideos, recentVideos } = await import('./features/videos/videos.api.js');
      const st = await loadVideos();
      if (!st.snapshot) throw new Error('The video list did not load');
      return recentVideos(st.snapshot.videos ?? []).slice(0, 8);
    },
  });
}).catch((err) => console.error('New-video chooser did not load', err));
await router.route();
