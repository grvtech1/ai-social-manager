// Setup → Phone (laptop only; the guard keeps every /api/phone path away from phones): Tailscale
// status, turning the HTTPS forwarding on/off, one-time pairing codes and the paired phones.
import { ok, readJson } from './http.js';
import { AppError, conflict } from '../core/errors.js';
import { serveStatus } from './phone.js';

// A healthy Tailscale answers in about 0.1 s. One that hangs kept every Settings open waiting for the 8 s timeout
// (5 Dec). After QUICK_MS the page gets the last known state and the check finishes in the background.
const QUICK_MS = 600;
// A program that is not installed fails at once, so no answer yet means: installed, but not answering.
const NOT_ANSWERING = Object.freeze({ host: null, tailscale: Object.freeze({ installed: true, running: false, httpsReady: false, host: null }), serving: false });

/** opts are for tests: quickMs (the short wait), serveStatus (the forwarding check). */
export function registerPhone(router, ctx, opts = {}) {
  const { phoneHost, phoneAccess, serveControl, port, log } = ctx;
  const quickMs = opts.quickMs ?? QUICK_MS;
  const readServe = opts.serveStatus ?? serveStatus;
  let known = null;   // the result of the last finished check
  let running = null; // the check in flight for the page (one at a time, so a hung Tailscale does not pile up processes)

  let started = 0;    // checks started so far: a check that began before a newer one never overwrites `known`

  const fresh = async () => {
    const mine = ++started;
    const { host, tailscale } = await phoneHost.refresh();
    const serve = tailscale.installed && tailscale.running ? await readServe(port) : { serving: false };
    const state = { host, tailscale, serving: serve.serving };
    if (mine === started) known = state;
    return state;
  };

  /** The fresh state if the check answers within the short wait, else the last known one. */
  const quick = () => {
    running ??= fresh().finally(() => { running = null; });
    running.catch(() => {}); // a failure after the short wait has nobody left waiting for it
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(known ?? NOT_ANSWERING), quickMs); });
    return Promise.race([running, late]).finally(() => clearTimeout(timer));
  };

  const view = ({ host, tailscale, serving }) => ({
    host,
    url: host ? `https://${host}` : null,
    tailscale: { installed: tailscale.installed, running: tailscale.running, httpsReady: tailscale.httpsReady, name: tailscale.host ?? null },
    serving,
    enabled: phoneAccess.isEnabled(),
    devices: phoneAccess.list(),
    pairing: phoneAccess.pairingInfo(),
  });

  router.get('/api/phone', async (req, res) => ok(res, view(await quick())));

  router.post('/api/phone/serve', async (req, res) => {
    const { on } = await readJson(req, 10_000);
    const ts = (await phoneHost.refresh()).tailscale;
    if (!ts.installed) throw conflict('Tailscale is not installed on this PC', 'Install it from tailscale.com/download and sign in, then try again.');
    if (!ts.running) throw conflict('Tailscale is installed but not connected', 'Open Tailscale from the taskbar and sign in (Connect).');
    if (on && !ts.httpsReady) throw conflict('HTTPS certificates are off in your Tailscale account', 'Open login.tailscale.com/admin/dns: turn on MagicDNS and enable HTTPS Certificates.');
    const r = await serveControl.set(Boolean(on));
    if (!r.ok) throw new AppError('tailscale_failed', `tailscale serve: ${r.message}`, { status: 502 });
    log.info(`phone access ${on ? 'on' : 'off'} (tailscale serve)`);
    ok(res, view(await fresh())); // after a change: always the real state, however long it takes
  });

  router.post('/api/phone/pairing', async (req, res) => {
    const host = phoneHost.host() ?? (await phoneHost.refresh()).host;
    if (!host) throw conflict('Phone access is not set up yet', 'Install Tailscale on this PC and the phone, sign in to both, and enable HTTPS Certificates.');
    const p = phoneAccess.newPairing();
    ok(res, { code: p.code, expiresAt: p.expiresAt, url: `https://${host}/pair` });
  });

  router.del('/api/phone/devices/:id', (req, res, { id }) => {
    if (!phoneAccess.revoke(id)) throw new AppError('not_found', 'That phone is not paired', { status: 404 });
    log.info('a paired phone was removed');
    ok(res, { devices: phoneAccess.list() });
  });
}
