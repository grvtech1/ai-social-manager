// Stands in for cloudflared in tests: prints what the real one prints for a quick tunnel (on stderr), then waits to
// be stopped. FAKE_CF_MODE: ok (address, then a registered connection), exit (trycloudflare refuses, fails at once),
// ended (stopped from outside with code 1, as Task Manager does), silent (prints nothing),
// unregistered (address only), limited (trycloudflare answers 429). FAKE_CF_ARGS (a file path) receives the arguments it was started with.
import fs from 'node:fs';

const mode = process.env.FAKE_CF_MODE ?? 'ok';
const say = (level, text) => process.stderr.write(`2026-10-14T18:00:00Z ${level} ${text}\n`);
if (process.env.FAKE_CF_ARGS) fs.writeFileSync(process.env.FAKE_CF_ARGS, JSON.stringify(process.argv.slice(2)));

if (mode === 'exit') {
  say('ERR', 'failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp: lookup api.trycloudflare.com: no such host');
  process.exit(1);
}
if (mode === 'limited') {
  say('INF', 'Requesting new quick Tunnel on trycloudflare.com...');
  say('ERR', 'quick tunnel provisioning failed with status 429: [10000] Tunnelstore request failed');
  process.exit(1);
}
if (mode === 'ended') {
  say('INF', 'Requesting new quick Tunnel on trycloudflare.com...');
  process.exit(1);
}
if (mode === 'ok' || mode === 'unregistered') {
  say('INF', 'Requesting new quick Tunnel on trycloudflare.com...');
  say('INF', '+--------------------------------------------------------------------------------------------+');
  say('INF', '|  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |');
  say('INF', '|  https://able-baker-charlie-delta.trycloudflare.com                                         |');
  say('INF', '+--------------------------------------------------------------------------------------------+');
}
if (mode === 'ok') setTimeout(() => say('INF', 'Registered tunnel connection connIndex=0 connection=0b1c event=0 ip=198.41.200.13 location=bom01 protocol=quic'), 30);
setInterval(() => {}, 1000);
