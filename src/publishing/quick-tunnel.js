// A temporary public link for Instagram: a Cloudflare "quick tunnel" to the share port, opened only while a publish
// step needs Instagram to fetch files from this PC (carousel pictures, a Reel's chosen cover) and closed when the step
// ends (30 min at most). Free and account-less: cloudflared prints a random https://<words>.trycloudflare.com address.
// That address is read from cloudflared's own output on this PC, never from the dashboard (see publicBaseOrigin for
// why). Only the pinned cloudflared build runs (its SHA-256 is checked before every start). The share port is taken by
// this app's listener BEFORE cloudflared is pointed at it, and a one-off secret check sent through the tunnel must come
// back with this app's bytes, so a program that grabbed the port first can never answer Instagram's fetches. Steps that
// overlap share one tunnel; the last one to finish closes it. A new address can reach Cloudflare's name servers minutes
// after cloudflared has it, so the link is handed out only once those servers know it (nameTimeoutMs). A cloudflared left running by a crash is stopped at the
// next start (data/tunnel.pid, and only when that process really is this app's quick tunnel).
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { paths } from '../config.js';
import { localTools } from '../core/local-tools.js';
import { IntegrationError, MissingRequirementError, PausedError } from '../core/errors.js';
import { randomToken, sha256File, sleep } from '../core/util.js';

/** The one cloudflared build the app runs; scripts\get-cloudflared.ps1 pins the same (a test keeps the two equal). */
export const CLOUDFLARED_VERSION = '2026.9.1';
export const CLOUDFLARED_SHA256 = '2837888cc0f5d58f15b6dc478376de90b4d3ba5241c7947455d1e0a0df429712';
/** Where scripts\get-cloudflared.ps1 puts it. */
export const DEFAULT_CLOUDFLARED = path.join(paths.data, 'tools', 'cloudflared', 'cloudflared.exe');
export const CLOUDFLARED_SETUP_HINT = 'Run scripts\\get-cloudflared.ps1 once (free, no account: it downloads Cloudflare\'s cloudflared and checks it), or name a copy of the same build as cloudflaredExe in data\\local-tools.json.';
const PID_FILE = path.join(paths.data, 'tunnel.pid');
const MAX_LIFETIME_MS = 30 * 60_000;
// A quick tunnel's address: hyphenated words under trycloudflare.com (never its API host, api.trycloudflare.com).
const QUICK_ADDRESS = /https:\/\/((?:[a-z0-9]+-)+[a-z0-9]+)\.trycloudflare\.com(?![\w.-])/i;
const REGISTERED = /Registered tunnel connection/i;
const RETRY_HINT = 'Press Publish again in a minute. If it keeps failing, check the internet connection (a firewall or DNS filter may block Cloudflare).';
const LATE_NAME_HINT = 'Cloudflare\'s free link service is slow or down just now. Press Publish again later (in half an hour or so).';
// cloudflared's words when trycloudflare will not give out more links for now; asking again at once only adds to it.
const TOO_MANY_LINKS = /status 429|too many requests/i;
const TOO_MANY_HINT = 'Nothing was sent to Instagram. Wait an hour or so, then press Publish again.';
const TOO_MANY_MESSAGE = 'Cloudflare is not giving out new temporary links right now: too many were asked for (error 429)';
const TOO_MANY_PAUSE_MS = 10 * 60_000;    // meanwhile a step fails with the same words, without asking again
const NAME_ZONE = 'trycloudflare.com';
const NAME_TIMEOUT_MS = 10 * 60_000;
const NAME_POLL_MS = 5000;
const MAX_UNASKED = 5;       // questions in a row that got no answer at all: the name servers cannot be asked from here
const SYSTEM32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const quietLog = { info: () => {}, warn: () => {} };

/** cloudflared on this PC: named as cloudflaredExe in data/local-tools.json, else the copy in data\tools; null when neither exists. */
export function locateCloudflared({ named = localTools().cloudflaredExe, fallback = DEFAULT_CLOUDFLARED, exists = fs.existsSync } = {}) {
  for (const candidate of [named, fallback]) if (candidate && exists(candidate)) return candidate;
  return null;
}

/** True when `file` is exactly the pinned build. */
export async function verifyCloudflared(file) {
  return (await sha256File(file)) === CLOUDFLARED_SHA256;
}

/** The quick tunnel's address in one line of cloudflared's output, or null. */
export function tunnelUrlIn(line) {
  const m = String(line ?? '').match(QUICK_ADDRESS);
  return m ? `https://${m[1].toLowerCase()}.trycloudflare.com` : null;
}

/**
 * The check through the tunnel: fetches the one-off secret link until it answers. 'ours' when the bytes are the
 * listener's, 'other' when something else answered it with other content (refused), 'unreachable' when nothing
 * answered within `timeoutMs` (Cloudflare answers 502/530 until the link is connected, or local DNS cannot see it yet).
 */
export async function probeTunnel(origin, { token, body, timeoutMs = 30_000, fetchImpl = fetch, signal = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !signal?.aborted) {
    try {
      const limit = AbortSignal.timeout(8000);
      const r = await fetchImpl(`${origin}/share/${token}`, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit]) : limit });
      const got = Buffer.from(await r.arrayBuffer());
      if (r.status === 200) return got.equals(body) ? 'ours' : 'other';
    } catch {
      // not resolvable or not connected yet
    }
    await sleep(1500);
  }
  return 'unreachable';
}

/**
 * Asks the name servers of trycloudflare.com themselves whether `host` exists yet: true, false, or null when they could
 * not be asked. Not this PC's DNS: a "no such name" answer asked too early is cached there and outlasts the delay.
 */
export async function lookupPublished(host, { system = dns.promises, createResolver = () => new dns.promises.Resolver({ timeout: 4000, tries: 2 }) } = {}) {
  let resolver;
  try {
    const servers = await system.resolveNs(NAME_ZONE);
    const addresses = (await Promise.all(servers.map((server) => system.resolve4(server)))).flat();
    resolver = createResolver();
    resolver.setServers(addresses.slice(0, 4));
  } catch {
    return null;       // the name servers were not found: nothing is known about the link
  }
  try {
    await resolver.resolve4(host);
    return true;
  } catch (err) {
    return ['ENOTFOUND', 'ENODATA'].includes(err.code) ? false : null;
  }
}

/**
 * Waits for `host` to exist: 'published', 'missing' (not within `timeoutMs`, or stopped), 'halted' (`halted()` said to
 * stop waiting), 'unknown' (the name servers never answered at all, so they cannot be asked from this PC).
 */
export async function waitForPublished(host, { lookup = lookupPublished, timeoutMs = NAME_TIMEOUT_MS, pollMs = NAME_POLL_MS, signal = null, halted = () => false } = {}) {
  const deadline = Date.now() + timeoutMs;
  let unasked = 0;
  let answered = false;      // once they have answered, a lost question is a short drop, never a reason to go on
  while (!signal?.aborted) {
    if (halted()) return 'halted';
    const found = await lookup(host);
    if (found) return 'published';
    answered ||= found === false;
    unasked = found === null ? unasked + 1 : 0;
    if (!answered && unasked >= MAX_UNASKED) return 'unknown';
    if (Date.now() >= deadline) break;
    await sleep(pollMs);
  }
  return 'missing';
}

/** The command line of process `pid` ('' when it is not running or cannot be read). */
function commandLineOf(pid) {
  try {
    if (process.platform === 'win32') {
      const powershell = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 20_000 }).trim();
    }
    return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8', timeout: 5000 }).trim();
  } catch {
    return '';
  }
}

/** True only when `pid` runs cloudflared with this app's quick tunnel (a PID left in a file may since be another program). */
export function isOurTunnelProcess(pid, { host, port, readCommandLine = commandLineOf }) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const cmd = readCommandLine(pid);
  const parts = cmd.split(/\s+/);
  const at = parts.indexOf('--url');
  return /cloudflared(\.exe)?"?\s+tunnel(\s|$)/i.test(cmd) && at > 0 && parts[at + 1] === `http://${host}:${port}`;
}

/**
 * The temporary link. acquire() opens it (or joins the one already open) and returns { origin, release }; release()
 * once per acquire; the last release closes it. `listener` is the share listener (ensureOpen, setProbe, clearProbe,
 * sync); active() tells it to stay open while a link is opening or open. available(): cloudflared is on this PC.
 */
// How many times to attempt opening a quick tunnel before giving up.  The first attempt is
// attempt 1; if it exits with code 1 (trycloudflare momentarily unreachable) we try once
// more after a short pause.  Three total is enough for a transient blip without blocking the
// publish slot for a genuinely broken tunnel.
export const MAX_TUNNEL_ATTEMPTS = 3;
// cloudflared's own words when trycloudflare gives it no tunnel ("failed to request quick Tunnel: …", or an answer
// it could not read): the one stop worth another try.
const TRYCLOUDFLARE_REFUSED = /failed to (request|read|unmarshal|parse) quick[- ]?tunnel|quick[- ]?tunnel response/i;

export function createQuickTunnel({
  port, host = '127.0.0.1', listener, locate = () => locateCloudflared(), verify = verifyCloudflared, spawnImpl = spawn, probe = probeTunnel,
  log = quietLog, startTimeoutMs = 45_000, probeTimeoutMs = 30_000, maxLifetimeMs = MAX_LIFETIME_MS, pidFile = PID_FILE,
  isOurTunnel = (pid) => isOurTunnelProcess(pid, { host, port }), killPid = (pid) => process.kill(pid),
  retryDelayMs = 10_000, lookup = lookupPublished, nameTimeoutMs = NAME_TIMEOUT_MS, namePollMs = NAME_POLL_MS,
  halted = () => false,       // Pause or the Emergency stop: a wait for the name ends as a pause
  tooManyPauseMs = TOO_MANY_PAUSE_MS,
}) {
  if (!listener) throw new Error('createQuickTunnel needs the share listener');
  let child = null;      // the cloudflared running now
  let address = null;    // its address, known from its output
  let ready = false;     // connected and checked: steps may hand it to Instagram
  let starting = null;   // the start in progress; steps that arrive meanwhile wait for it
  let users = 0;         // steps holding it now
  let lifetime = null;   // the safety limit's timer
  let checking = null;   // aborts the check through the tunnel when the link stops first
  let abandon = null;    // while the name is awaited: ends that start when the link is stopped
  let closing = false;   // the app is shutting down: no more waiting for names
  let limitedUntil = 0;  // Cloudflare answered 429: not asked again before this

  const syncListener = () => {
    try {
      listener.sync();
    } catch (err) {
      log.warn(`share listener update failed: ${err.message}`);
    }
  };

  function stop(why) {
    const giveUp = abandon;
    abandon = null;
    const c = child;
    child = null;
    address = null;
    ready = false;
    clearTimeout(lifetime);
    lifetime = null;
    checking?.abort();
    checking = null;
    listener.clearProbe();
    if (c && c.exitCode === null && c.signalCode === null) {
      try {
        c.kill();
      } catch {
        // already gone
      }
    }
    try {
      fs.rmSync(pidFile, { force: true });
    } catch {
      // nothing to remove
    }
    if (c) {
      log.info(`temporary link closed${why ? ` (${why})` : ''}`);
      syncListener();
    }
    giveUp?.();
  }

  /** Runs cloudflared and resolves with its address once it is connected and the check came back from this app. */
  function run(exe, check) {
    return new Promise((resolve, reject) => {
      let c;
      try {
        c = spawnImpl(exe, ['tunnel', '--no-autoupdate', '--url', `http://${host}:${port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        reject(new IntegrationError(`cloudflared could not start: ${err.message}`, { hint: CLOUDFLARED_SETUP_HINT }));
        return;
      }
      child = c;
      if (c.pid) {
        try {
          fs.writeFileSync(pidFile, String(c.pid));
        } catch (err) {
          log.warn(`could not note the tunnel's process id (${err.message}); it is still closed when the step ends`);
        }
      }
      const recent = [];          // cloudflared's last lines: the reason when it fails
      let found = null;
      let registered = false;
      let phase = 'starting';     // starting → checking → ready, or failed
      const tail = () => (recent.length ? `: ${recent.slice(-2).join(' | ')}` : '');
      const fail = (message, retryable = true, { hint = null, details = null, error = null } = {}) => {
        if (phase === 'ready' || phase === 'failed') return;
        phase = 'failed';
        clearTimeout(timer);
        if (child === c) stop('could not open');
        reject(error ?? new IntegrationError(message, { retryable, details, hint: hint ?? (retryable ? RETRY_HINT : `Nothing was sent to Instagram. Restart the app and try again; if it happens again, find the program using port ${port}.`) }));
      };
      // A start-up timeout is not a transient blip that warrants a retry (the process was running but
      // never became ready), so retryable is explicitly false here.
      const timer = setTimeout(() => fail(`The temporary link for Instagram did not open within ${Math.round(startTimeoutMs / 1000)} s${tail()}`, false), startTimeoutMs);
      const confirm = async () => {
        if (phase !== 'starting' || !found || !registered) return;
        phase = 'checking';
        clearTimeout(timer);
        const controller = new AbortController();
        checking = controller;
        log.info(`waiting for Cloudflare to publish ${found}`);
        // linkLate: nothing was sent and the link may well work later, so an unattended Reel tries again by itself.
        const late = (message, hint, extra = {}) => fail(message, false, { hint, details: { linkLate: true, ...extra } });
        const stopped = () => late('The app stopped before the temporary link was ready', 'Nothing was sent to Instagram. Press Publish again after the app has started.', { appStopping: true });
        abandon = stopped;
        const named = await waitForPublished(new URL(found).hostname, { lookup, timeoutMs: nameTimeoutMs, pollMs: namePollMs, signal: controller.signal, halted: () => closing || halted() }).catch(() => 'unknown');
        if (phase !== 'checking' || child !== c) return;   // it stopped meanwhile: already rejected
        abandon = null;
        if (closing) {
          stopped();
          return;
        }
        if (named === 'halted') {
          fail(null, false, { error: new PausedError('Publishing was paused while the temporary link was not ready yet. Nothing was sent to Instagram', 'Resume publishing in Operations.') });
          return;
        }
        if (named === 'missing') {
          late(`Cloudflare did not publish the temporary link's address within ${Math.max(1, Math.round(nameTimeoutMs / 60_000))} min`, `Nothing was sent to Instagram. ${LATE_NAME_HINT}`);
          return;
        }
        if (named === 'unknown') log.warn(`could not ask Cloudflare's name servers about ${found}; going on without that wait`);
        const answer = await probe(found, { token: check.token, body: check.body, timeoutMs: probeTimeoutMs, signal: controller.signal }).catch(() => 'unreachable');
        if (checking === controller) checking = null;
        if (phase !== 'checking' || child !== c) return;   // it stopped meanwhile: already rejected
        if (answer === 'other') {
          fail('The temporary link reached another program, not this app, so nothing was sent to Instagram', false);
          return;
        }
        // Not reachable from this PC yet (local DNS can lag): the port is this app's, so Instagram can only reach it.
        if (answer !== 'ours') log.warn(`temporary link ${found} did not answer the check from this PC yet; going ahead (Instagram reports a picture it cannot fetch)`);
        phase = 'ready';
        ready = true;
        lifetime = setTimeout(() => stop(`open for ${Math.round(maxLifetimeMs / 60_000)} min, the safety limit`), maxLifetimeMs);
        lifetime.unref?.();
        log.info(`temporary link open for Instagram: ${found}`);
        resolve(found);
      };
      const onLine = (raw) => {
        const line = String(raw).trim();
        if (!line) return;
        recent.push(line.replace(/^\d{4}-\d\d-\d\dT\S+\s+/, '').slice(0, 200));
        if (recent.length > 6) recent.shift();
        const url = tunnelUrlIn(line);
        if (url && !found) {
          found = url;
          if (child === c) address = url;
        }
        if (REGISTERED.test(line)) registered = true;
        confirm().catch((err) => fail(`The temporary link for Instagram could not be checked: ${err.message}`));
      };
      for (const stream of [c.stdout, c.stderr]) if (stream) readline.createInterface({ input: stream }).on('line', onLine);
      c.on('error', (err) => fail(`cloudflared could not start: ${err.message}`));
      // 'close' comes after its output has been read, so the reason is in `recent`.
      // Worth another try only when cloudflared itself said trycloudflare did not give it a tunnel (a blip on their
      // side). Any other stop, his Task Manager "End task" included (code 1 too), is surfaced at once.
      c.on('close', (code, signal) => {
        if (phase === 'ready') {
          if (child === c) stop(`cloudflared stopped (${code ?? signal})`);
          return;
        }
        if (recent.some((l) => TOO_MANY_LINKS.test(l))) {
          limitedUntil = Date.now() + tooManyPauseMs;
          fail(TOO_MANY_MESSAGE, false, { hint: TOO_MANY_HINT });
          return;
        }
        const how = code !== null ? `, code ${code}` : signal ? `, ${signal}` : '';
        fail(`The temporary link for Instagram could not open (cloudflared stopped${how})${tail()}`, code === 1 && recent.some((l) => TRYCLOUDFLARE_REFUSED.test(l)));
      });
    });
  }

  async function start() {
    if (Date.now() < limitedUntil) throw new IntegrationError(TOO_MANY_MESSAGE, { retryable: false, hint: TOO_MANY_HINT });
    const exe = locate();
    if (!exe) throw new MissingRequirementError('The free tunnel helper (cloudflared) is not on this PC', CLOUDFLARED_SETUP_HINT);
    if (!(await verify(exe))) {
      throw new MissingRequirementError(`cloudflared at ${exe} is not the build this app runs (${CLOUDFLARED_VERSION}): its checksum differs`, 'Run scripts\\get-cloudflared.ps1 again: it puts the checked build in place.');
    }
    // The port is taken by THIS app before cloudflared is pointed at it, never left to a program that got there first.
    if (!(await listener.ensureOpen())) {
      throw new IntegrationError(`The share port ${port} is in use by another program, so no temporary link was opened`, { hint: `Close the program using port ${port}, then press Publish again.` });
    }
    // Retry on a retryable code-1 exit (trycloudflare momentarily unreachable — a short network
    // blip that self-clears).  Non-retryable failures (wrong program on the port, bad check) are
    // never retried.  stop() clears the probe on each failed attempt; setProbe resets it for the
    // next one.  On success the probe stays set until stop() closes the tunnel.
    for (let attempt = 1; attempt <= MAX_TUNNEL_ATTEMPTS; attempt++) {
      const check = { token: randomToken(32), body: crypto.randomBytes(32) };
      listener.setProbe(check.token, check.body);
      try {
        return await run(exe, check);
      } catch (err) {
        if (!err.retryable || attempt >= MAX_TUNNEL_ATTEMPTS) throw err;
        log.warn(`temporary link failed on attempt ${attempt} of ${MAX_TUNNEL_ATTEMPTS} (retrying in ${Math.round(retryDelayMs / 1000)} s): ${err.message}`);
        await sleep(retryDelayMs);
      } finally {
        listener.clearProbe(); // the start-up check is over, whichever way it went
      }
    }
  }

  async function acquire() {
    users += 1;
    try {
      if (!ready) {
        starting ??= start().finally(() => {
          starting = null;
          if (!child) syncListener();                        // a start that failed: the listener may close again
        });
        await starting;
      }
      if (!ready || !address) throw new IntegrationError('The temporary link for Instagram closed again', { retryable: true, hint: RETRY_HINT });
    } catch (err) {
      users = Math.max(0, users - 1);
      if (users === 0 && !starting && child) stop('no step needs it');
      throw err;
    }
    const origin = address;
    let released = false;
    return {
      origin,
      release() {
        if (released) return;
        released = true;
        users = Math.max(0, users - 1);
        if (users === 0) stop('the step has ended');
      },
    };
  }

  /** At start-up: a cloudflared that an earlier run left behind (hard stop or crash) is stopped. */
  function cleanupStale() {
    let pid = Number.NaN;
    try {
      pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
    } catch {
      return false;
    }
    try {
      fs.rmSync(pidFile, { force: true });
    } catch {
      // gone already
    }
    if (!Number.isInteger(pid) || pid <= 0 || pid === child?.pid || !isOurTunnel(pid)) return false;
    try {
      killPid(pid);
      log.info(`stopped a temporary link an earlier run left open (cloudflared ${pid})`);
      return true;
    } catch {
      return false;
    }
  }

  return {
    available: () => Boolean(locate()),
    origin: () => (ready ? address : null),
    /** True while a link is opening or open: the share listener stays open meanwhile. */
    active: () => Boolean(child || starting),
    acquire,
    stop: () => stop('the app is stopping'),
    /** At shutdown, before the worker is waited for: a step still waiting for its link's name ends now, unsent. */
    stopWaiting() {
      closing = true;
      if (abandon) stop('the app is stopping');
    },
    cleanupStale,
  };
}
