// Fix D-C-1: Quick-tunnel retry on code-1 exit.
// Bug: cloudflared exits code 1 → immediate reject, no retry, carousel left half-done.
// Fix: up to 3 attempts with configurable delay (0 in tests so the suite stays fast).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { createQuickTunnel } from '../src/publishing/quick-tunnel.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, 'fake-cloudflared.mjs');
const ADDRESS = 'https://able-baker-charlie-delta.trycloudflare.com';
const quiet = { info: () => {}, warn: () => {} };

fs.mkdirSync(paths.tmp, { recursive: true });

/** A minimal share-listener stand-in: remembers the last probe and reports its port as free. */
function fakeListener({ free = true } = {}) {
  return {
    check: null,
    async ensureOpen() { return free; },
    setProbe(token, body) { this.check = { token, body }; },
    clearProbe() { this.check = null; },
    sync() {},
  };
}

function pidFile() {
  return path.join(paths.tmp, `tun-fix-${Date.now()}-${Math.random().toString(36).slice(2)}.pid`);
}

// ── test 1 ─────────────────────────────────────────────────────────────────
// Spawn 1 exits code 1 (network blip); spawn 2 succeeds.
// BEFORE fix: acquire() rejects immediately with a "cloudflared stopped" error.
// AFTER  fix: acquire() resolves with the correct address.
test('tunnel retries automatically when cloudflared exits code 1 on the first spawn', async () => {
  let spawns = 0;
  const listener = fakeListener();
  const tunnel = createQuickTunnel({ lookup: async () => true, // the name exists at once: no DNS in tests
    port: 18801,
    listener,
    locate: () => 'cloudflared.exe',
    verify: async () => true,
    spawnImpl: (exe, args, opts) => {
      spawns += 1;
      const mode = spawns === 1 ? 'exit' : 'ok';
      return spawn(process.execPath, [FAKE, ...args], {
        ...opts, env: { ...process.env, FAKE_CF_MODE: mode },
      });
    },
    probe: async (origin, { token, body }) =>
      listener.check?.token === token && listener.check?.body?.equals(body) ? 'ours' : 'other',
    log: quiet,
    startTimeoutMs: 5000,
    probeTimeoutMs: 5000,
    retryDelayMs: 0,          // no sleep in tests
    pidFile: pidFile(),
  });

  const { origin, release } = await tunnel.acquire();
  assert.equal(origin, ADDRESS, 'the second spawn\'s address is returned');
  assert.equal(spawns, 2, 'exactly two spawns: first failed, second succeeded');
  release();
  tunnel.stop();
});

// ── test 2 ─────────────────────────────────────────────────────────────────
// All 3 spawns exit code 1: the error is propagated after the last attempt.
test('tunnel gives up after MAX_ATTEMPTS consecutive code-1 exits and surfaces the error', async () => {
  let spawns = 0;
  const listener = fakeListener();
  const tunnel = createQuickTunnel({ lookup: async () => true, // the name exists at once: no DNS in tests
    port: 18802,
    listener,
    locate: () => 'cloudflared.exe',
    verify: async () => true,
    spawnImpl: (exe, args, opts) => {
      spawns += 1;
      return spawn(process.execPath, [FAKE, ...args], {
        ...opts, env: { ...process.env, FAKE_CF_MODE: 'exit' },
      });
    },
    probe: async () => 'ours',
    log: quiet,
    startTimeoutMs: 3000,
    retryDelayMs: 0,
    pidFile: pidFile(),
  });

  await assert.rejects(
    tunnel.acquire(),
    (err) => {
      assert.match(err.message, /cloudflared stopped|could not open/i);
      return true;
    },
  );
  // Must not spawn more than 3 times (the maximum retry cap).
  assert.ok(spawns <= 3, `expected ≤ 3 spawns, got ${spawns}`);
});

// ── test 3 ─────────────────────────────────────────────────────────────────
// A non-retryable failure (wrong address answered) is not retried.
test('tunnel does not retry a non-retryable failure (wrong server on port)', async () => {
  let spawns = 0;
  const listener = fakeListener();
  const tunnel = createQuickTunnel({ lookup: async () => true, // the name exists at once: no DNS in tests
    port: 18803,
    listener,
    locate: () => 'cloudflared.exe',
    verify: async () => true,
    spawnImpl: (exe, args, opts) => {
      spawns += 1;
      return spawn(process.execPath, [FAKE, ...args], {
        ...opts, env: { ...process.env, FAKE_CF_MODE: 'ok' },
      });
    },
    // probe always answers 'other': a different program is on the port
    probe: async () => 'other',
    log: quiet,
    startTimeoutMs: 5000,
    probeTimeoutMs: 5000,
    retryDelayMs: 0,
    pidFile: pidFile(),
  });

  await assert.rejects(
    tunnel.acquire(),
    (err) => {
      assert.match(err.message, /another program|other/i);
      return true;
    },
  );
  assert.equal(spawns, 1, 'only one spawn: non-retryable errors are not retried');
});

// ── test 4 ─────────────────────────────────────────────────────────────
// Code 1 without trycloudflare's refusal (he ended cloudflared in Task Manager): not started again.
test('a cloudflared stopped from outside (code 1, no trycloudflare refusal) is not started again', async () => {
  let spawns = 0;
  const listener = fakeListener();
  const tunnel = createQuickTunnel({ lookup: async () => true, // the name exists at once: no DNS in tests
    port: 18804,
    listener,
    locate: () => 'cloudflared.exe',
    verify: async () => true,
    spawnImpl: (exe, args, opts) => {
      spawns += 1;
      return spawn(process.execPath, [FAKE, ...args], { ...opts, env: { ...process.env, FAKE_CF_MODE: 'ended' } });
    },
    probe: async () => 'ours',
    log: quiet,
    startTimeoutMs: 3000,
    retryDelayMs: 0,
    pidFile: pidFile(),
  });
  await assert.rejects(tunnel.acquire(), (err) => err.retryable === false && /code 1/.test(err.message));
  assert.equal(spawns, 1);
  assert.equal(listener.check, null, 'the start-up check is cleared');
});
