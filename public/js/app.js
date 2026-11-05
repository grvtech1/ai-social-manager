import { api, act, state, toast } from './lib.js';
import { makeRouteGuard } from './route-guard.js';

// All routable views, including new home
const VIEWS = ['home', 'overview', 'studio', 'editor', 'posts', 'calendar', 'research', 'publishing', 'analytics', 'community', 'operations', 'setup'];

// Which top-bar nav link is "active" for each routed view
const NAV_MAP = {
  home: 'home',
  overview: 'more',        // hidden pages live under "More"
  studio: 'studio',
  editor: 'studio',        // the full-screen editor belongs to Videos
  posts: 'posts',           // image posts (Instagram carousel / YouTube image post)
  calendar: 'more',        // hidden pages live under "More"
  research: 'research',
  publishing: 'more',      // hidden pages live under "More"
  analytics: 'analytics',
  community: 'more',       // hidden pages live under "More"
  learning: 'analytics',   // #/learning redirects into the analytics Learning tab
  operations: 'more',      // hidden pages live under "More"
  setup: 'setup',
};

// The browser tab names the page, as the menu does.
const TITLES = { home: 'Today', overview: 'Today details', studio: 'Videos', editor: 'Edit video', posts: 'Image posts', calendar: 'Calendar', research: 'Ideas', publishing: 'Accounts', analytics: 'Stats', community: 'Inbox and DM rules', learning: 'Stats', operations: 'System', setup: 'Settings' }; // R4-W1: glossary names

const viewEl = document.getElementById('view');
let current = null;
const routeGuard = makeRouteGuard();

async function loadSettings() {
  const s = await api('GET', '/api/settings');
  state.settings = s.settings;
  state.ops = s.ops;
  state.tz = s.settings.publishing.timezone;
  // Update brand name (sidebar legacy element)
  const bn = document.getElementById('brand-name');
  if (bn) bn.textContent = s.settings.brand.name;
  // Mode badge (legacy sidebar)
  const modeLabel = { export_only: 'Mode: Export only', publish_approved: 'Mode: Publish approved', auto: 'Mode: Auto (rules)' }[s.settings.publishing.mode];
  const mb = document.getElementById('mode-badge');
  if (mb) mb.textContent = `${modeLabel} · ${s.settings.publishing.timezone}`;
  renderEstop(s.ops.emergencyStop);
}

function renderEstop(on) {
  // New: banner inside top bar
  const banner = document.getElementById('estop-banner');
  if (banner) {
    banner.hidden = !on;
    banner.onclick = () => act(banner, async () => {
      // releasing (on -> off) always asks first, exactly like the Settings button
      if (!on || confirm('Release the emergency stop? Paused publishing will resume.')) {
        const ops = await api('POST', '/api/ops/emergency-stop', { on: !on });
        state.ops = ops;
        renderEstop(ops.emergencyStop);
        window.dispatchEvent(new CustomEvent('app:estop-banner', { detail: ops }));   // an open Settings page follows
        toast(ops.emergencyStop ? 'Emergency stop ON: nothing will be published.' : 'Emergency stop released.');
      }
    });
  }
  // Legacy sidebar button
  const b = document.getElementById('estop');
  if (b) {
    b.textContent = on ? 'Emergency stop is ON — release' : 'Emergency stop';
    b.classList.toggle('on', on);
    b.onclick = () => act(b, async () => {
      const next = !on;
      if (next || confirm('Release the emergency stop? Paused publishing will resume.')) {
        const ops = await api('POST', '/api/ops/emergency-stop', { on: next });
        state.ops = ops;
        renderEstop(ops.emergencyStop);
        toast(next ? 'Emergency stop ON: nothing will be published.' : 'Emergency stop released.');
      }
    });
  }
}

async function refreshBadges() {
  try {
    const items = await api('GET', '/api/content?state=review_required');
    const count = items.length;
    // Top bar pill on Videos
    const pill = document.getElementById('nav-review');
    if (pill) { pill.hidden = !count; pill.textContent = count; }
    // Legacy sidebar pill
    const pill2 = document.getElementById('nav-review-sidebar');
    if (pill2) { pill2.hidden = !count; pill2.textContent = count; }
  } catch {
    // badge is cosmetic
  }
}

function setActiveNav(view) {
  const mapped = NAV_MAP[view] ?? view;
  // Top bar links
  document.querySelectorAll('.topbar nav a[data-view]').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === mapped);
  });
  // Top bar More button
  const moreBtn = document.querySelector('.more-btn[data-view="more"]');
  if (moreBtn) moreBtn.classList.toggle('active', mapped === 'more');
  // Settings icon (top bar)
  const settingsIcon = document.querySelector('.topbar .btn-icon[data-view="setup"]');
  if (settingsIcon) settingsIcon.classList.toggle('active', mapped === 'setup');
  // Bottom bar links
  document.querySelectorAll('.bottombar nav a[data-view]').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === mapped);
  });
  // Bottom bar More button (on the phone Setup sits in More too)
  const bottomMoreBtn = document.querySelector('.bottombar-more-btn[data-view="more"]');
  if (bottomMoreBtn) bottomMoreBtn.classList.toggle('active', mapped === 'more' || mapped === 'setup');
  // The page itself, inside More
  document.querySelectorAll('.more-menu-item[data-view]').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  // Legacy sidebar links (hidden but kept for old view code that may check .active)
  document.querySelectorAll('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
}

async function route() {
  const gen = routeGuard.next();
  const rawHash = location.hash.replace(/^#\/?/, '') || 'home';
  const [rawPath, rawQs = ''] = rawHash.split('?');
  const [name, ...rest] = rawPath.split('/');
  // #/learning folds into analytics — redirect old links so bookmarks still work.
  if (name === 'learning') {
    location.replace('#/analytics?tab=learning');
    return;
  }
  // Routes moved into Settings tabs (item 5 — C1 Part 2).
  if (name === 'calendar')   { location.replace('#/setup?tab=calendar');    return; }
  if (name === 'publishing') { location.replace('#/setup?tab=connections'); return; }
  if (name === 'community')  { location.replace('#/setup?tab=comment-dm');  return; }
  if (name === 'operations') { location.replace('#/setup?tab=operations');  return; }
  const params = Object.fromEntries(new URLSearchParams(rawQs));
  const view = VIEWS.includes(name) ? name : 'home';
  setActiveNav(view);
  document.title = `${TITLES[view]} · AI PopUp`;
  current?.destroy?.();
  // The page's shape while its data loads (a bare "Loading…" made every page jump); a screen reader hears "Loading".
  viewEl.innerHTML = [
    '<div class="skeleton-view" role="status" aria-label="Loading">',
    '<div class="skeleton-block skeleton-hero" aria-hidden="true"></div>',
    '<div class="skeleton-block skeleton-title" aria-hidden="true"></div>',
    '<div class="skeleton-block skeleton-line" aria-hidden="true"></div>',
    '<div class="skeleton-block skeleton-line short" aria-hidden="true"></div>',
    '<div class="skeleton-block skeleton-card" aria-hidden="true"></div>',
    '<div class="skeleton-block skeleton-card" aria-hidden="true"></div>',
    '</div>',
  ].join('');
  try {
    const mod = await import(`./views/${view}.js`);
    if (!routeGuard.isCurrent(gen)) return;
    const rendered = (await mod.render(viewEl, rest, params)) ?? null;
    if (!routeGuard.isCurrent(gen)) { rendered?.destroy?.(); return; }
    current = rendered;
  } catch (err) {
    if (!routeGuard.isCurrent(gen)) return;
    viewEl.innerHTML = `<div class="alert danger">Could not load this view: ${String(err.message).replace(/[<>&]/g, '')}</div>`;
  }
  if (!routeGuard.isCurrent(gen)) return;
  viewEl.focus({ preventScroll: true });
}

// ── More menu ───────────────────────────────────────────────────────────────
// Calendar, Publishing, Operations, Community, Reports and Overview (and, on the phone, which has no top bar,
// Setup and the theme switch): a drop-down on the laptop, a sheet from the bottom on the phone.

const moreMenu = document.getElementById('more-menu');
const moreMenuPanel = moreMenu?.querySelector('.more-menu-panel');
const allMoreBtns = () => document.querySelectorAll('[data-view="more"]');
let moreOpener = null; // the More button that opened it: focus goes back there

const menuOpen = () => Boolean(moreMenu && !moreMenu.hidden);
const focusables = () => [...(moreMenuPanel?.querySelectorAll('a, button') ?? [])].filter((x) => x.offsetParent !== null);

function openMoreMenu(opener) {
  if (!moreMenu) return;
  moreOpener = opener;
  moreMenu.hidden = false;
  moreMenu.classList.add('is-open');
  allMoreBtns().forEach((b) => b.setAttribute('aria-expanded', 'true'));
  focusables()[0]?.focus();
}

function closeMoreMenu({ restoreFocus = true } = {}) {
  if (!menuOpen()) return;
  moreMenu.classList.remove('is-open');
  moreMenu.hidden = true;
  allMoreBtns().forEach((b) => b.setAttribute('aria-expanded', 'false'));
  if (restoreFocus) moreOpener?.focus();
  moreOpener = null;
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view="more"]');
  if (btn) {
    e.preventDefault();
    if (menuOpen()) closeMoreMenu();
    else openMoreMenu(btn);
    return;
  }
  // A page in it, the backdrop, or anywhere outside the panel closes it (a page link then navigates).
  if (!menuOpen()) return;
  if (e.target.closest('.more-menu-item:not(.theme-cycle)')) closeMoreMenu({ restoreFocus: false });
  else if (!moreMenuPanel?.contains(e.target)) closeMoreMenu();
});

document.addEventListener('keydown', (e) => {
  if (!menuOpen()) return;
  if (e.key === 'Escape') { closeMoreMenu(); return; }
  // It is a modal sheet: Tab goes round its own links, never to the page behind.
  if (e.key === 'Tab') {
    const items = focusables();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

// Back, a link elsewhere or a typed address: the page changed under it.
window.addEventListener('hashchange', () => closeMoreMenu({ restoreFocus: false }));

// ── Theme ───────────────────────────────────────────────────────────────────
// Auto follows the device; Dark and Light are kept in this browser only (theme-boot.js applies them before the first
// paint). The switch says which one is on, for a screen reader too.

const THEMES = ['auto', 'dark', 'light'];
const THEME_ICONS = Object.freeze({ auto: '🌓', dark: '🌙', light: '☀️' });
const THEME_NAMES = Object.freeze({ auto: 'Auto (follows this device)', dark: 'Dark', light: 'Light' });

function storedTheme() {
  try {
    const t = localStorage.getItem('theme');
    return THEMES.includes(t) ? t : 'auto';
  } catch {
    return 'auto';
  }
}

function showTheme(theme) {
  for (const b of document.querySelectorAll('.theme-cycle')) {
    const label = `Theme: ${THEME_NAMES[theme]}`;
    b.setAttribute('aria-label', label);
    b.title = label;
    b.textContent = b.id === 'theme-toggle' ? THEME_ICONS[theme] : `Theme: ${theme === 'auto' ? 'Auto' : THEME_NAMES[theme]}`;
  }
}

function applyTheme(theme) {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  try {
    if (theme === 'auto') localStorage.removeItem('theme');
    else localStorage.setItem('theme', theme);
  } catch { /* storage blocked: the choice lasts until the page is closed */ }
  showTheme(theme);
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.theme-cycle')) return;
  const now = document.documentElement.getAttribute('data-theme') ?? 'auto';
  applyTheme(THEMES[(THEMES.indexOf(THEMES.includes(now) ? now : 'auto') + 1) % THEMES.length]);
});
// Settings → Theme tab (views/setup.js) sends the chosen theme.
window.addEventListener('app:theme', (e) => { if (THEMES.includes(e.detail)) applyTheme(e.detail); });
showTheme(storedTheme());

// ── Router and lifecycle ──────────────────────────────────────────────────────

window.addEventListener('hashchange', route);
window.addEventListener('app:settings-changed', loadSettings);
window.addEventListener('app:estop-changed', (e) => { state.ops = e.detail; renderEstop(Boolean(e.detail?.emergencyStop)); });
await loadSettings().catch((e) => toast(`Could not load settings: ${e.message}`, 'bad'));
await route();
refreshBadges();
setInterval(refreshBadges, 30_000);
