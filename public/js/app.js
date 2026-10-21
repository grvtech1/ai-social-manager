import { api, act, state, toast } from './lib.js';
import { makeRouteGuard } from './route-guard.js';

// All routable views, including new home
const VIEWS = ['home', 'overview', 'studio', 'posts', 'calendar', 'research', 'publishing', 'analytics', 'community', 'learning', 'operations', 'setup'];

// Which top-bar nav link is "active" for each routed view
const NAV_MAP = {
  home: 'home',
  overview: 'home',        // full overview is a sub-page of Home
  studio: 'studio',
  posts: 'posts',           // image posts (Instagram carousel / YouTube image post)
  calendar: 'studio',      // calendar lives under Videos context
  research: 'research',
  publishing: 'setup',
  analytics: 'analytics',
  community: 'setup',
  learning: 'analytics',   // reports & learning → Results
  operations: 'setup',
  setup: 'setup',
};

// The browser tab names the page, as the menu does.
const TITLES = { home: 'Home', overview: 'Overview', studio: 'Videos', posts: 'Posts', calendar: 'Calendar', research: 'Ideas', publishing: 'Publishing', analytics: 'Results', community: 'Community', learning: 'Reports & learning', operations: 'Operations', setup: 'Settings' };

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
  // Settings icon (top bar)
  const settingsIcon = document.querySelector('.topbar .btn-icon[data-view="setup"]');
  if (settingsIcon) settingsIcon.classList.toggle('active', mapped === 'setup');
  // Bottom bar links
  document.querySelectorAll('.bottombar nav a[data-view]').forEach((a) => {
    a.classList.toggle('active', a.dataset.view === mapped);
  });
  // Legacy sidebar links (hidden but kept for old view code that may check .active)
  document.querySelectorAll('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
}

async function route() {
  const gen = routeGuard.next();
  const [name, ...rest] = (location.hash.replace(/^#\/?/, '') || 'home').split('/');
  const view = VIEWS.includes(name) ? name : 'home';
  setActiveNav(view);
  document.title = `${TITLES[view]} · AI PopUp`;
  current?.destroy?.();
  viewEl.innerHTML = '<p class="muted row"><span class="spin" aria-hidden="true"></span> Loading…</p>';
  try {
    const mod = await import(`./views/${view}.js`);
    if (!routeGuard.isCurrent(gen)) return;
    const rendered = (await mod.render(viewEl, rest)) ?? null;
    if (!routeGuard.isCurrent(gen)) { rendered?.destroy?.(); return; }
    current = rendered;
  } catch (err) {
    if (!routeGuard.isCurrent(gen)) return;
    viewEl.innerHTML = `<div class="alert danger">Could not load this view: ${String(err.message).replace(/[<>&]/g, '')}</div>`;
  }
  if (!routeGuard.isCurrent(gen)) return;
  viewEl.focus({ preventScroll: true });
}

window.addEventListener('hashchange', route);
window.addEventListener('app:settings-changed', loadSettings);
window.addEventListener('app:estop-changed', (e) => { state.ops = e.detail; renderEstop(Boolean(e.detail?.emergencyStop)); });
await loadSettings().catch((e) => toast(`Could not load settings: ${e.message}`, 'bad'));
await route();
refreshBadges();
setInterval(refreshBadges, 30_000);
