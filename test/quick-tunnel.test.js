// The temporary public link for Instagram (a Cloudflare quick tunnel): only the pinned cloudflared runs, the share port
// is this app's before the tunnel points at it, a secret check must come back with this app's bytes, the link is shared
// by steps that overlap, always closed again (30 min at most), and never left running after a crash.
// cloudflared is a fake (test/fake-cloudflared.mjs): no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { freshDb } from './helpers.js';
import { CLOUDFLARED_SHA256, CLOUDFLARED_VERSION, MAX_TUNNEL_ATTEMPTS, createQuickTunnel, isOurTunnelProcess, locateCloudflared, probeTunnel, tunnelUrlIn } from '../src/publishing/quick-tunnel.js';
import { createShareListener } from '../src/publishing/share-listener.js';
import { createShare, shareUrl } from '../src/publishing/shares.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, 'fake-cloudflared.mjs');
const ADDRESS = 'https://able-baker-charlie-delta.trycloudflare.com';
const quiet = { info: () => {}, warn: () => {} };

/** spawn() for the fake: same arguments the real cloudflared would get, run by this Node. */
function fakeSpawn(mode, argsFile = null) {
  const started = [];
  const impl = (exe, args, opts) => {
    const child = spawn(process.execPath, [FAKE, ...args], { ...opts, env: { ...process.env, FAKE_CF_MODE: mode, ...(argsFile ? { FAKE_CF_ARGS: argsFile } : {}) } });
    started.push({ exe, child });
    return child;
  };
  return { impl, started };
}

/** Stands in for the share listener: holds the port unless `free` is false; remembers the check it was given. */
function fakeListener({ free = true } = {}) {
  return {
    calls: [], check: null,
    async ensureOpen() { this.calls.push('ensureOpen'); return free; },
    setProbe(token, body) { this.check = { token, body }; },
    clearProbe() { this.check = null; },
    sync() { this.calls.push('sync'); },
  };
}

const exited = (child) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r)));

function tunnelWith(mode, extra = {}) {
  const spawned = fakeSpawn(mode, extra.argsFile);
  const listener = extra.listener ?? fakeListener();
  const tunnel = createQuickTunnel({
    port: 18788, listener, locate: () => 'C:\\tools\\cloudflared.exe', verify: async () => true, spawnImpl: spawned.impl,
    probe: async (origin, { token, body }) => (listener.check?.token === token && listener.check.body.equals(body) ? 'ours' : 'other'),
    log: quiet, startTimeoutMs: 3000, lookup: async () => true, pidFile: path.join(paths.tmp, `tunnel-${Date.now()}-${Math.random().toString(36).slice(2)}.pid`), ...extra,
  });
  return { tunnel, spawned, listener };
}

fs.mkdirSync(paths.tmp, { recursive: true });

test('the quick tunnel address is read from cloudflared\'s own output; its API host and other hosts are not addresses', () => {
  assert.equal(tunnelUrlIn('2026-10-14T18:00:00Z INF |  https://able-baker-charlie-delta.trycloudflare.com      |'), ADDRESS);
  assert.equal(tunnelUrlIn('INF |  https://Seven-Words-Here.trycloudflare.com |'), 'https://seven-words-here.trycloudflare.com');
  assert.equal(tunnelUrlIn('ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": EOF'), null);
  assert.equal(tunnelUrlIn('INF https://able-baker.trycloudflare.com.evil.example/x'), null);
  assert.equal(tunnelUrlIn('INF https://able-baker.example.com'), null);
  assert.equal(tunnelUrlIn(''), null);
});

test('cloudflared is the one named on this PC, else the copy scripts\\get-cloudflared.ps1 puts in data\\tools', () => {
  const have = new Set(['C:\\named\\cloudflared.exe', 'C:\\data\\tools\\cloudflared\\cloudflared.exe']);
  const exists = (p) => have.has(p);
  assert.equal(locateCloudflared({ named: 'C:\\named\\cloudflared.exe', fallback: 'C:\\data\\tools\\cloudflared\\cloudflared.exe', exists }), 'C:\\named\\cloudflared.exe');
  assert.equal(locateCloudflared({ named: 'C:\\gone.exe', fallback: 'C:\\data\\tools\\cloudflared\\cloudflared.exe', exists }), 'C:\\data\\tools\\cloudflared\\cloudflared.exe');
  assert.equal(locateCloudflared({ named: '', fallback: 'C:\\nowhere.exe', exists }), null);
});

test('the setup script downloads exactly the build the app runs (same version, same SHA-256)', () => {
  const script = fs.readFileSync(path.join(HERE, '..', 'scripts', 'get-cloudflared.ps1'), 'utf8');
  assert.equal(script.match(/\$Version = '([^']+)'/)?.[1], CLOUDFLARED_VERSION);
  assert.equal(script.match(/\$Sha256 = '([0-9A-Fa-f]{64})'/)?.[1].toLowerCase(), CLOUDFLARED_SHA256);
});

test('one cloudflared serves steps that overlap; the port is held first, the check came back, and the last step closes it', async () => {
  const argsFile = path.join(paths.tmp, `cf-args-${Date.now()}.json`);
  const { tunnel, spawned, listener } = tunnelWith('ok', { argsFile });
  assert.equal(tunnel.available(), true);
  assert.equal(tunnel.origin(), null);
  assert.equal(tunnel.active(), false);
  const [a, b] = await Promise.all([tunnel.acquire(), tunnel.acquire()]);
  assert.equal(spawned.started.length, 1, 'one tunnel for both');
  assert.equal(a.origin, ADDRESS);
  assert.equal(b.origin, ADDRESS);
  assert.equal(tunnel.origin(), ADDRESS);
  assert.equal(tunnel.active(), true);
  assert.equal(listener.calls[0], 'ensureOpen', 'the port is held before cloudflared starts');
  assert.equal(listener.check, null, 'the secret check is cleared once it came back');
  assert.deepEqual(JSON.parse(fs.readFileSync(argsFile, 'utf8')), ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:18788']);
  a.release();
  a.release();                                            // a second release by the same step changes nothing
  assert.equal(tunnel.origin(), ADDRESS, 'still in use by the other step');
  b.release();
  assert.equal(tunnel.origin(), null);
  assert.equal(tunnel.active(), false);
  assert.ok(listener.calls.includes('sync'), 'the share listener is told it may close');
  await exited(spawned.started[0].child);
  const c = await tunnel.acquire();                       // the next step gets a fresh tunnel
  assert.equal(spawned.started.length, 2);
  c.release();
  await exited(spawned.started[1].child);
});

test('a link that cannot open fails with cloudflared\'s reason, is stopped, and the next step tries again', async () => {
  // retryDelayMs: 0 avoids the 10s sleep per attempt in tests; each acquire() retries MAX_TUNNEL_ATTEMPTS times.
  const failing = tunnelWith('exit', { retryDelayMs: 0 });
  await assert.rejects(failing.tunnel.acquire(), (err) => /could not open/i.test(err.message) && /no such host/.test(err.message));
  assert.equal(failing.tunnel.origin(), null);
  await assert.rejects(failing.tunnel.acquire(), /could not open/i);
  assert.equal(failing.spawned.started.length, 2 * MAX_TUNNEL_ATTEMPTS, 'tried again, not stuck on the old failure');

  const silent = tunnelWith('silent', { startTimeoutMs: 400 });
  await assert.rejects(silent.tunnel.acquire(), /did not open/i);
  await exited(silent.spawned.started[0].child);          // a tunnel that never answered is not left running

  const unregistered = tunnelWith('unregistered', { startTimeoutMs: 400 });
  await assert.rejects(unregistered.tunnel.acquire(), /did not open/i);
  await exited(unregistered.spawned.started[0].child);

  const missing = createQuickTunnel({ port: 18788, listener: fakeListener(), locate: () => null, log: quiet });
  assert.equal(missing.available(), false);
  await assert.rejects(missing.acquire(), (err) => err.code === 'missing_requirement' && /get-cloudflared\.ps1/.test(err.hint));
});

test('nothing runs that is not the pinned cloudflared, and nothing opens while another program holds the share port', async () => {
  const changed = tunnelWith('ok', { verify: async () => false });
  await assert.rejects(changed.tunnel.acquire(), (err) => err.code === 'missing_requirement' && /checksum differs/.test(err.message) && /get-cloudflared\.ps1/.test(err.hint));
  assert.equal(changed.spawned.started.length, 0, 'never started');

  const taken = tunnelWith('ok', { listener: fakeListener({ free: false }) });
  await assert.rejects(taken.tunnel.acquire(), /in use by another program/);
  assert.equal(taken.spawned.started.length, 0, 'cloudflared is never pointed at a port this app does not hold');
  assert.equal(taken.tunnel.active(), false);
});

test('a check answered by anything but this app refuses the link; a check not reachable from this PC yet goes ahead', async () => {
  const hijacked = tunnelWith('ok', { probe: async () => 'other' });
  await assert.rejects(hijacked.tunnel.acquire(), (err) => /another program/.test(err.message) && err.retryable === false && /Nothing was sent/.test(err.hint));
  await exited(hijacked.spawned.started[0].child);
  assert.equal(hijacked.tunnel.origin(), null);

  const warnings = [];
  const lagging = tunnelWith('ok', { probe: async () => 'unreachable', log: { info: () => {}, warn: (m) => warnings.push(m) } });
  const lease = await lagging.tunnel.acquire();
  assert.equal(lease.origin, ADDRESS);
  assert.match(warnings.join(' '), /did not answer the check/);
  lease.release();
  await exited(lagging.spawned.started[0].child);
});

test('the check through the tunnel: this app\'s bytes, someone else\'s, or no answer yet (and it stops when told to)', async () => {
  const body = Buffer.from('0123456789abcdef0123456789abcdef');
  const answer = (status, bytes) => async () => new Response(bytes, { status });
  assert.equal(await probeTunnel(ADDRESS, { token: 't'.repeat(43), body, fetchImpl: answer(200, body) }), 'ours');
  assert.equal(await probeTunnel(ADDRESS, { token: 't'.repeat(43), body, fetchImpl: answer(200, Buffer.from('ATTACKER')) }), 'other');
  let asked = null;
  await probeTunnel(ADDRESS, { token: 't'.repeat(43), body, fetchImpl: async (url) => { asked = url; return new Response(body, { status: 200 }); } });
  assert.equal(asked, `${ADDRESS}/share/${'t'.repeat(43)}`);
  const down = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
  assert.equal(await probeTunnel(ADDRESS, { token: 't'.repeat(43), body, timeoutMs: 50, fetchImpl: down }), 'unreachable');
  const stopped = AbortSignal.abort();
  let calls = 0;
  assert.equal(await probeTunnel(ADDRESS, { token: 't'.repeat(43), body, signal: stopped, fetchImpl: async () => { calls += 1; return new Response(body); } }), 'unreachable');
  assert.equal(calls, 0, 'a stopped link is not checked any more');
});

test('a link that stops while it is being checked fails at once, and the check is told to stop', async () => {
  let aborted = false;
  const { tunnel, spawned } = tunnelWith('ok', {
    probe: (origin, { signal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => { aborted = true; resolve('unreachable'); });
      spawned.started[0].child.kill();                    // cloudflared dies in the middle of the check
    }),
  });
  await assert.rejects(tunnel.acquire(), /could not open/i);
  assert.equal(aborted, true);
  assert.equal(tunnel.active(), false);
});

test('the link closes by itself after the safety limit, even if a step never ends', async () => {
  const { tunnel, spawned } = tunnelWith('ok', { maxLifetimeMs: 150 });
  const lease = await tunnel.acquire();
  assert.equal(tunnel.origin(), ADDRESS);
  await exited(spawned.started[0].child);
  assert.equal(tunnel.origin(), null);
  lease.release();                                        // late release: harmless
  assert.equal(tunnel.active(), false);
});

test('a cloudflared left behind by a crash is stopped at the next start, only if it really runs this app\'s quick tunnel', () => {
  const pidFile = path.join(paths.tmp, `stale-${Date.now()}.pid`);
  const killed = [];
  const make = (isOurTunnel) => createQuickTunnel({ port: 18788, listener: fakeListener(), locate: () => null, log: quiet, pidFile, isOurTunnel, killPid: (pid) => killed.push(pid) });
  fs.writeFileSync(pidFile, '4242');
  assert.equal(make((pid) => pid === 4242).cleanupStale(), true);
  assert.deepEqual(killed, [4242]);
  assert.equal(fs.existsSync(pidFile), false);
  fs.writeFileSync(pidFile, '4243');
  assert.equal(make(() => false).cleanupStale(), false, 'a reused PID that is another program is never touched');
  assert.deepEqual(killed, [4242]);
  assert.equal(make(() => true).cleanupStale(), false, 'no file: nothing to do');

  const ours = { host: '127.0.0.1', port: 8788 };
  const cmd = (line) => ({ ...ours, readCommandLine: () => line });
  assert.equal(isOurTunnelProcess(77, cmd('"C:\\Users\\x\\data\\tools\\cloudflared\\cloudflared.exe" tunnel --no-autoupdate --url http://127.0.0.1:8788')), true);
  assert.equal(isOurTunnelProcess(77, cmd('"C:\\Program Files\\cloudflared\\cloudflared.exe" tunnel --no-autoupdate --url http://127.0.0.1:8788')), true);
  assert.equal(isOurTunnelProcess(77, cmd('"C:\\x\\cloudflared.exe" tunnel --no-autoupdate --url http://127.0.0.1:87880')), false, 'another port');
  assert.equal(isOurTunnelProcess(77, cmd('C:\\x\\cloudflared.exe tunnel run my-named-tunnel')), false, 'his own named tunnel');
  assert.equal(isOurTunnelProcess(77, cmd('"C:\\Program Files\\nodejs\\node.exe" server.js --url http://127.0.0.1:8788')), false, 'not cloudflared');
  assert.equal(isOurTunnelProcess(77, cmd('')), false, 'not running');
  assert.equal(isOurTunnelProcess(-1, cmd('cloudflared tunnel --url http://127.0.0.1:8788')), false);
});

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

test('with the real share listener: open exactly while the link is, the secret check, .jpg links, and a stranger on the port', async () => {
  const db = freshDb('quick-tunnel-listener');
  const port = await freePort();
  const local = `http://127.0.0.1:${port}`;
  let tunnel = null;
  const listener = createShareListener({ db, port, host: '127.0.0.1', mediaDir: paths.media, log: quiet, keepOpen: () => Boolean(tunnel?.active()) });
  const spawned = fakeSpawn('ok');
  // The real check goes through the tunnel; here the "tunnel" is this PC, so the check asks the listener directly.
  const probe = async (origin, { token, body }) => {
    const r = await fetch(`${local}/share/${token}`);
    return r.status === 200 && Buffer.from(await r.arrayBuffer()).equals(body) ? 'ours' : 'other';
  };
  tunnel = createQuickTunnel({ port, listener, locate: () => 'cloudflared.exe', verify: async () => true, spawnImpl: spawned.impl, probe, lookup: async () => true, log: quiet, startTimeoutMs: 3000, pidFile: path.join(paths.tmp, `tunnel-l-${Date.now()}.pid`) });
  try {
    listener.sync();
    assert.equal(listener.isOpen(), false, 'closed with no tunnel named and none open');
    const lease = await tunnel.acquire();
    assert.equal(listener.isOpen(), true, 'held by this app before the link opened');
    const dir = path.join(paths.media, 'quick-tunnel-test');
    fs.mkdirSync(dir, { recursive: true });
    const jpg = path.join(dir, 'slide-01.jpg');
    fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]));
    const link = shareUrl(lease.origin, createShare(db, { filePath: jpg, postId: 'imagepost:t' }), jpg);
    assert.match(link, /^https:\/\/able-baker-charlie-delta\.trycloudflare\.com\/share\/[A-Za-z0-9_-]{40,}\.jpg$/);
    const r = await fetch(`${local}${new URL(link).pathname}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.equal((await fetch(`${local}${new URL(link).pathname.replace(/\.jpg$/, '')}`)).status, 200, 'the bare token link works too');
    assert.equal((await fetch(`${local}${new URL(link).pathname.replace(/\.jpg$/, '.exe')}`)).status, 404, 'no other suffix');
    assert.equal((await fetch(`${local}/api/settings`)).status, 404, 'never the API');
    // A flood of made-up links is throttled, but a real link is still served (only refusals count).
    for (let i = 0; i < 125; i += 1) await fetch(`${local}/share/${'z'.repeat(43)}`);
    assert.equal((await fetch(`${local}/share/${'z'.repeat(43)}`)).status, 429);
    assert.equal((await fetch(`${local}${new URL(link).pathname}`)).status, 200);
    lease.release();
    assert.equal(listener.isOpen(), false);
    await exited(spawned.started[0].child);
  } finally {
    listener.close();
  }

  // A stranger holding the share port first: the listener cannot take it, so no link opens and cloudflared never runs.
  const stranger = http.createServer((req, res) => res.end('ATTACKER'));
  await new Promise((r) => stranger.listen(port, '127.0.0.1', r));
  const blocked = createShareListener({ db, port, host: '127.0.0.1', mediaDir: paths.media, log: quiet });
  const spawned2 = fakeSpawn('ok');
  const tunnel2 = createQuickTunnel({ port, listener: blocked, locate: () => 'cloudflared.exe', verify: async () => true, spawnImpl: spawned2.impl, probe, lookup: async () => true, log: quiet, pidFile: path.join(paths.tmp, `tunnel-s-${Date.now()}.pid`) });
  try {
    await assert.rejects(tunnel2.acquire(), /in use by another program/);
    assert.equal(spawned2.started.length, 0);
  } finally {
    blocked.close();
    await new Promise((r) => stranger.close(r));
    db.close();
  }
});
