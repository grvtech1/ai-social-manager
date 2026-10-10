// Setup → Phone: this dashboard on your phone without a cable. Tailscale (a free private network
// of only your own devices) gives this PC an HTTPS address, so the phone camera can record with
// the script on screen; a one-time code pairs each phone (src/web/phone.js).
import { api, act, html, mount, badge, fmtDate } from '../lib.js';

const link = (href, text) => html`<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

export async function renderPhone(body) {
  let st;
  try {
    st = await api('GET', '/api/phone');
  } catch (err) {
    if (err.code !== 'laptop_only') throw err;
    mount(body, html`<div class="card"><h3>Phone</h3><p>This phone is paired. Pairing and phone settings stay on the laptop (Setup → Phone).</p></div>`);
    return;
  }
  const ts = st.tailscale;
  const step = (done, text) => html`<li>${done ? badge('pass', 'done') : badge('', 'to do')} ${text}</li>`;
  mount(body, html`<div class="card"><h3>Phone (no cable)</h3>
    <p class="small">Open this dashboard on your phone through <strong>Tailscale</strong>: a free private network of only your own devices, with a real HTTPS address, so the phone camera can record with the script on screen. Nothing is opened on your Wi-Fi, and it also works away from home.</p>
    <ol class="small phone-steps">
      ${step(ts.installed, html`Install Tailscale on this PC (${link('https://tailscale.com/download', 'tailscale.com/download')}) and sign in.`)}
      ${step(ts.running, 'Tailscale is connected on this PC.')}
      ${step(ts.httpsReady, html`HTTPS certificates are on: ${link('https://login.tailscale.com/admin/dns', 'Tailscale admin → DNS')} → MagicDNS on, HTTPS Certificates → Enable.`)}
      <li>${badge('', 'phone')} On the phone: Play Store → Tailscale → sign in with the same account → Connect.</li>
      ${step(st.serving, html`Phone access is on${st.url ? html`: <strong>${st.url}</strong>` : ''}.`)}
    </ol>
    <div class="row">
      ${st.serving
        ? html`<button class="btn" data-serve="off" type="button">Turn phone access off</button>`
        : html`<button class="btn primary" data-serve="on" type="button" ${ts.running && ts.httpsReady ? '' : 'disabled'}>Turn phone access on</button>`}
      <button class="btn primary" data-pair type="button" ${st.serving && st.host ? '' : 'disabled'}>Pair a phone</button>
      <button class="btn ghost" data-refresh type="button">Refresh</button>
    </div>
    <div data-code></div>
    <h3>Paired phones</h3>
    ${st.devices.length ? html`<table><thead><tr><th>Phone</th><th>Paired</th><th>Last used</th><th></th></tr></thead><tbody>
      ${st.devices.map((d) => html`<tr><td>${d.name}</td><td>${fmtDate(d.createdAt)}</td><td>${fmtDate(d.lastSeenAt)}</td><td><button class="btn sm ghost" data-remove="${d.id}" type="button">Remove</button></td></tr>`)}
    </tbody></table>` : html`<p class="muted small">None yet.</p>`}
    <p class="help">A paired phone can review, approve, record and upload. It cannot change secrets, settings, accounts or backups, pair other phones, or stop the app. Lost the phone? Remove it here; its key stops working at once. Each phone stays paired for 90 days after it was last used.</p>
  </div>`);

  const redraw = () => renderPhone(body).catch((e) => mount(body, html`<div class="alert danger">${e.message}</div>`));
  body.querySelector('[data-refresh]').onclick = redraw;
  const serve = body.querySelector('[data-serve]');
  serve.onclick = () => act(serve, async () => {
    await api('POST', '/api/phone/serve', { on: serve.dataset.serve === 'on' });
    await redraw();
  }, serve.dataset.serve === 'on' ? 'Phone access is on' : 'Phone access is off');
  body.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => confirm('Remove this phone? It will need a new code to come back.') && act(b, async () => {
      await api('DELETE', `/api/phone/devices/${b.dataset.remove}`);
      await redraw();
    }, 'Phone removed');
  });
  const pair = body.querySelector('[data-pair]');
  const codeBox = body.querySelector('[data-code]');
  pair.onclick = () => act(pair, async () => {
    const p = await api('POST', '/api/phone/pairing');
    mount(codeBox, html`<div class="alert info pair-code"><div>
      <p>On the phone open <strong>${p.url}</strong> (Chrome) and type this code:</p>
      <p class="pair-big">${p.code}</p>
      <p class="small" data-left></p>
      <p class="small muted">After pairing: Chrome menu → Add to Home screen, for a one-tap icon.</p></div></div>`);
    const left = codeBox.querySelector('[data-left]');
    const end = Date.parse(p.expiresAt);
    const tick = () => {
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      if (!left.isConnected) return clearInterval(timer);
      left.textContent = s ? `Works once, for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} more.` : 'Expired: press Pair a phone again.';
      if (!s) clearInterval(timer);
      return undefined;
    };
    const timer = setInterval(tick, 1000);
    tick();
  });
}
