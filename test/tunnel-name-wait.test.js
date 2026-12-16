// A new quick tunnel's address can reach Cloudflare's name servers minutes after cloudflared has it. Instagram cannot
// fetch before that, so the link is handed out only once the name exists. No network: DNS and cloudflared are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { createQuickTunnel, lookupPublished, waitForPublished } from '../src/publishing/quick-tunnel.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-cloudflared.mjs');
const HOST = 'able-baker-charlie-delta.trycloudflare.com';
const quiet = { info: () => {}, warn: () => {} };

fs.mkdirSync(paths.tmp, { recursive: true });

/** Answers in turn; the last answer repeats. `asked` counts the questions. */
function answers(...list) {
  const lookup = async () => list[Math.min(lookup.asked++, list.length - 1)];
  lookup.asked = 0;
  return lookup;
}

const fail = (code) => async () => { throw Object.assign(new Error(code), { code }); };

/** A system resolver that knows the zone's name servers, and a direct resolver answering `resolve4`. */
function fakeDns(resolve4, { ns = async () => ['a.ns.example', 'b.ns.example'] } = {}) {
  const used = [];
  return {
    used,
    system: { resolveNs: ns, resolve4: async (name) => (name.startsWith('a') ? ['192.0.2.1'] : ['192.0.2.2']) },
    createResolver: () => ({ setServers: (s) => used.push(...s), resolve4 }),
  };
}

function tunnelWith({ mode = 'ok', ...extra } = {}) {
  const started = [];
  const probed = [];
  const listener = {
    check: null,
    async ensureOpen() { return true; },
    setProbe(token, body) { this.check = { token, body }; },
    clearProbe() { this.check = null; },
    sync() {},
  };
  const tunnel = createQuickTunnel({
    port: 18790, listener, locate: () => 'cloudflared.exe', verify: async () => true, log: quiet, startTimeoutMs: 3000,
    spawnImpl: (exe, args, opts) => {
      const child = spawn(process.execPath, [FAKE, ...args], { ...opts, env: { ...process.env, FAKE_CF_MODE: mode } });
      started.push(child);
      return child;
    },
    probe: async () => { probed.push(Date.now()); return 'ours'; },
    pidFile: path.join(paths.tmp, `tunnel-n-${Date.now()}-${Math.random().toString(36).slice(2)}.pid`),
    lookup: answers(true), nameTimeoutMs: 2000, namePollMs: 5, ...extra,
  });
  return { tunnel, started, probed };
}

const exited = (child) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r)));

test('the zone\'s own name servers are asked: the name exists, does not yet, or could not be asked', async () => {
  const there = fakeDns(async () => ['198.51.100.7']);
  assert.equal(await lookupPublished(HOST, there), true);
  assert.deepEqual(there.used, ['192.0.2.1', '192.0.2.2'], 'asked directly, so no cache on this PC keeps a "no such name"');
  assert.equal(await lookupPublished(HOST, fakeDns(fail('ENOTFOUND'))), false);
  assert.equal(await lookupPublished(HOST, fakeDns(fail('ENODATA'))), false);
  assert.equal(await lookupPublished(HOST, fakeDns(fail('ETIMEOUT'))), null);
  assert.equal(await lookupPublished(HOST, fakeDns(fail('ENOTFOUND'), { ns: fail('ENOTFOUND') })), null, 'no name servers: nothing is known about the link');
});

test('waiting for the name: until it exists, not past the limit, and not at all when nobody can be asked', async () => {
  const late = answers(false, false, false, true);
  assert.equal(await waitForPublished(HOST, { lookup: late, timeoutMs: 5000, pollMs: 1 }), 'published');
  assert.equal(late.asked, 4);
  assert.equal(await waitForPublished(HOST, { lookup: answers(false), timeoutMs: 30, pollMs: 5 }), 'missing');
  const blocked = answers(null);
  assert.equal(await waitForPublished(HOST, { lookup: blocked, timeoutMs: 5000, pollMs: 1 }), 'unknown');
  assert.equal(blocked.asked, 5);
  assert.equal(await waitForPublished(HOST, { lookup: answers(null, null, null, null, false, null, true), timeoutMs: 5000, pollMs: 1 }), 'published', 'one lost question does not end the wait');
  assert.equal(await waitForPublished(HOST, { lookup: answers(false, false, null, null, null, null, null, null, true), timeoutMs: 5000, pollMs: 1 }), 'published',
    'once the name servers have answered, a short drop never ends the wait with an unpublished link');
  assert.equal(await waitForPublished(HOST, { lookup: answers(false), timeoutMs: 5000, pollMs: 1, halted: () => true }), 'halted');
  const stopped = AbortSignal.abort();
  const unasked = answers(true);
  assert.equal(await waitForPublished(HOST, { lookup: unasked, timeoutMs: 5000, pollMs: 1, signal: stopped }), 'missing');
  assert.equal(unasked.asked, 0);
});

test('the link is checked and handed out only after its name exists', async () => {
  const seen = [];
  const lookup = async (host) => { seen.push({ host, probedBefore: probed.length }); return seen.length >= 3; };
  const { tunnel, started, probed } = tunnelWith({ lookup });
  const lease = await tunnel.acquire();
  assert.deepEqual(seen.map((s) => s.probedBefore), [0, 0, 0]);
  assert.equal(seen[0].host, HOST);
  assert.equal(probed.length, 1);
  assert.equal(lease.origin, `https://${HOST}`);
  lease.release();
  await exited(started[0]);
});

test('a name that never appears: nothing is handed out, the tunnel is closed, and it says to try later', async () => {
  const { tunnel, started, probed } = tunnelWith({ lookup: answers(false), nameTimeoutMs: 40 });
  await assert.rejects(tunnel.acquire(), (err) => /did not publish/.test(err.message) && /Nothing was sent/.test(err.hint)
    && err.retryable === false && err.details.linkLate === true && /Publish again later/.test(err.hint));
  assert.equal(probed.length, 0, 'this PC never asked for the name, so it has no cached "no such name"');
  assert.equal(tunnel.origin(), null);
  assert.equal(tunnel.active(), false);
  assert.equal(started.length, 1, 'no second tunnel by itself');
  await exited(started[0]);
});

test('name servers that cannot be asked from this PC leave the check as it was before', async () => {
  const warnings = [];
  const { tunnel, started, probed } = tunnelWith({ lookup: answers(null), log: { info: () => {}, warn: (m) => warnings.push(m) } });
  const lease = await tunnel.acquire();
  assert.equal(probed.length, 1);
  assert.match(warnings.join(' '), /could not ask/);
  lease.release();
  await exited(started[0]);
});

test('stopping the app while the name is awaited ends the step at once', async () => {
  const lookup = answers(false);
  const { tunnel, started } = tunnelWith({ lookup, nameTimeoutMs: 60_000 });
  const waiting = tunnel.acquire();
  const rejected = assert.rejects(waiting, /closed|stopped|could not open/i);
  while (!started.length) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 300));
  tunnel.stop();
  await rejected;
  await exited(started[0]);
  await new Promise((r) => setTimeout(r, 60));
  const after = lookup.asked;
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(lookup.asked, after, 'nobody goes on asking');
});

test('Pause or the Emergency stop ends the wait as a pause: nothing is handed out', async () => {
  let paused = false;
  const lookup = async () => { paused = true; return false; };
  const { tunnel, started, probed } = tunnelWith({ lookup, nameTimeoutMs: 60_000, halted: () => paused });
  await assert.rejects(tunnel.acquire(), (err) => err.paused === true && /paused/i.test(err.message));
  assert.equal(probed.length, 0);
  await exited(started[0]);
});

test('the app shutting down ends a wait before the worker is stopped, and starts no new one', async () => {
  const lookup = answers(false);
  const { tunnel, started } = tunnelWith({ lookup, nameTimeoutMs: 60_000 });
  const rejected = assert.rejects(tunnel.acquire(), (err) => err.details?.linkLate === true && err.details.appStopping === true && /app stopped/i.test(err.message));
  while (!lookup.asked) await new Promise((r) => setTimeout(r, 5));
  tunnel.stopWaiting();
  await rejected;
  await exited(started[0]);
  await assert.rejects(tunnel.acquire(), (err) => err.details?.linkLate === true);
  await exited(started[1]);
});

test('Cloudflare refusing more links (429) is said in plain words, and it is not asked again at once', async () => {
  const { tunnel, started } = tunnelWith({ mode: 'limited', retryDelayMs: 0 });
  await assert.rejects(tunnel.acquire(), (err) => /too many/i.test(err.message) && /429/.test(err.message)
    && !/INF|Tunnelstore/.test(err.message) && err.retryable === false && /Wait an hour/.test(err.hint) && /Nothing was sent/.test(err.hint));
  assert.equal(started.length, 1);
  await assert.rejects(tunnel.acquire(), /429/);
  assert.equal(started.length, 1, 'the next step (a Reel asks for its cover, then its video) does not ask Cloudflare again');
});

test('after the pause that follows a 429, Cloudflare is asked again', async () => {
  const { tunnel, started } = tunnelWith({ mode: 'limited', tooManyPauseMs: 20 });
  await assert.rejects(tunnel.acquire(), /429/);
  await new Promise((r) => setTimeout(r, 40));
  await assert.rejects(tunnel.acquire(), /429/);
  assert.equal(started.length, 2);
});
