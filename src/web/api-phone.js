// Setup → Phone (laptop only; the guard keeps every /api/phone path away from phones): Tailscale
// status, turning the HTTPS forwarding on/off, one-time pairing codes and the paired phones.
import { ok, readJson } from './http.js';
import { AppError, conflict } from '../core/errors.js';
import { serveStatus } from './phone.js';

export function registerPhone(router, ctx) {
  const { phoneHost, phoneAccess, serveControl, port, log } = ctx;

  const status = async () => {
    const { host, tailscale } = await phoneHost.refresh();
    const serve = tailscale.installed && tailscale.running ? await serveStatus(port) : { serving: false };
    return {
      host,
      url: host ? `https://${host}` : null,
      tailscale: { installed: tailscale.installed, running: tailscale.running, httpsReady: tailscale.httpsReady, name: tailscale.host ?? null },
      serving: serve.serving,
      enabled: phoneAccess.isEnabled(),
      devices: phoneAccess.list(),
      pairing: phoneAccess.pairingInfo(),
    };
  };

  router.get('/api/phone', async (req, res) => ok(res, await status()));

  router.post('/api/phone/serve', async (req, res) => {
    const { on } = await readJson(req, 10_000);
    const ts = (await phoneHost.refresh()).tailscale;
    if (!ts.installed) throw conflict('Tailscale is not installed on this PC', 'Install it from tailscale.com/download and sign in, then try again.');
    if (!ts.running) throw conflict('Tailscale is installed but not connected', 'Open Tailscale from the taskbar and sign in (Connect).');
    if (on && !ts.httpsReady) throw conflict('HTTPS certificates are off in your Tailscale account', 'Open login.tailscale.com/admin/dns: turn on MagicDNS and enable HTTPS Certificates.');
    const r = await serveControl.set(Boolean(on));
    if (!r.ok) throw new AppError('tailscale_failed', `tailscale serve: ${r.message}`, { status: 502 });
    log.info(`phone access ${on ? 'on' : 'off'} (tailscale serve)`);
    ok(res, await status());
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
