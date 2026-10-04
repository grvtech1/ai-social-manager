import { api, act, state, toast } from './lib.js';

const VIEWS = ['overview', 'studio', 'calendar', 'research', 'publishing', 'analytics', 'community', 'learning', 'operations', 'setup'];
const viewEl = document.getElementById('view');
let current = null;

async function loadSettings() {
  const s = await api('GET', '/api/settings');
  state.settings = s.settings;
  state.ops = s.ops;
  state.tz = s.settings.publishing.timezone;
  document.getElementById('brand-name').textContent = s.settings.brand.name;
  const modeLabel = { export_only: 'Mode: Export only', publish_approved: 'Mode: Publish approved', auto: 'Mode: Auto (rules)' }[s.settings.publishing.mode];
  document.getElementById('mode-badge').textContent = `${modeLabel} · ${s.settings.publishing.timezone}`;
  renderEstop(s.ops.emergencyStop);
}

function renderEstop(on) {
  const b = document.getElementById('estop');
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

async function refreshBadges() {
  try {
    const items = await api('GET', '/api/content?state=review_required');
    const pill = document.getElementById('nav-review');
    pill.hidden = !items.length;
    pill.textContent = items.length;
  } catch {
    // badge is cosmetic
  }
}

async function route() {
  const [name, ...rest] = (location.hash.replace(/^#\/?/, '') || 'overview').split('/');
  const view = VIEWS.includes(name) ? name : 'overview';
  document.querySelectorAll('.sidebar nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  current?.destroy?.();
  viewEl.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const mod = await import(`./views/${view}.js`);
    current = (await mod.render(viewEl, rest)) ?? null;
  } catch (err) {
    viewEl.innerHTML = `<div class="alert danger">Could not load this view: ${String(err.message).replace(/[<>&]/g, '')}</div>`;
  }
  viewEl.focus({ preventScroll: true });
}

window.addEventListener('hashchange', route);
window.addEventListener('app:settings-changed', loadSettings);
await loadSettings().catch((e) => toast(`Could not load settings: ${e.message}`, 'bad'));
await route();
refreshBadges();
setInterval(refreshBadges, 30_000);
