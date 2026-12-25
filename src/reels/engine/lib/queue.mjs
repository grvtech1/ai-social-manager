// queue.mjs - FIFO ticket queue in front of the render mutex. Why: the old lock (mkdir + 20 s polling) was not fair - one agent waited 40 min while newer
// ones jumped in, and stale locks were removed by hand. Now:
//   * every waiter drops a ticket file <QUEUE_DIR>/<ms>-<pid>.json (written atomically) and only the LOWEST live ticket may take the mutex;
//   * the mutex stays the same directory as before (LOCK, mkdir = atomic) so the old runner and any other tool still exclude each other;
//   * owner.txt keeps its old line (`<owner> <iso> pid=N`, which the old runner and other tools parse) and adds ` start=<ms> boot=<ms> host=<name>` (F6);
//     tickets carry the same fields. A record is STALE when (a) its pid is dead, or (b) it was written before this boot (boot more than 120 s older than
//     the current one; a legacy record without boot: the time of the lock folder / ticket), or (c) the pid is alive but the OS start time of that pid
//     differs from `start` by more than 5 s (the pid was reused). An unknown start time counts as alive - with ONE bound: a pid we may not even signal (EPERM: a service or
//     another account, typically a dead render's number handed to a SYSTEM process) whose start time CIM could not read is stale once the record is older than 6 h (fix round 1,
//     Opus H2). A live owner whose identity is confirmed is never cleared;
//     a mutex without a pid (old runner) is only ever cleared by (b);
//   * release() only deletes a lock whose owner.txt carries our pid and start;
//   * the effects workflow's fx-test.lock is still waited for (never touched) unless ignoreFx / REEL_IGNORE_FX_LOCK=1 / --no-fx-lock;
//   * a wait longer than --lock-wait / REEL_LOCK_WAIT_MIN minutes (default 40, 0 = try once) throws EngineError('engine_busy').
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { LOCK, QUEUE_DIR, FX_LOCK } from './paths.mjs';
import { EngineError } from './result.mjs';
import { testHook } from './fsx.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 'alive' | 'gone' | 'foreign' (EPERM: the pid exists but belongs to another account or the system - possibly a reused number) */
function defaultPidState(pid) { try { process.kill(pid, 0); return 'alive'; } catch (e) { return e.code === 'EPERM' ? 'foreign' : 'gone'; } }
let pidProbe = defaultPidState;
/** tests inject a fake pid state; null puts the real one back */
export function setPidProbe(fn) { pidProbe = fn || defaultPidState; }
export const pidAlive = (pid) => defaultPidState(pid) !== 'gone';
const ticketName = (ts, pid) => `${String(ts).padStart(15, '0')}-${String(pid).padStart(8, '0')}.json`;

// FOREIGN_MAX_AGE_MS: a lock / ticket of a pid that is EPERM and whose start time cannot be read is cleared after 6 h. 6 h is longer than any real render of this engine (a full reel is
// 15-40 min) and short enough that a dead render's lock cannot wedge the queue overnight; a live render younger than that is never cleared.
const BOOT_SLACK_MS = 120_000, START_SLACK_MS = 5_000, PROBE_TTL_MS = 60_000, FOREIGN_MAX_AGE_MS = 6 * 3_600_000;

// ---- identity of a process and of this boot (F6)
/** this boot, ms since the epoch (REEL_TEST_BOOT_MS fakes it in tests). With Windows Fast Startup a "Shut down" does not reset it: that is what rule (c) is for. */
export const bootMs = () => { const t = Number(testHook('REEL_TEST_BOOT_MS')); return t > 0 ? t : Math.round(Date.now() - os.uptime() * 1000); };
const MY_START = Math.round(Date.now() - process.uptime() * 1000);
/** { pid, start, boot, host } of this process, written into owner.txt and into every ticket */
export const identity = () => ({ pid: process.pid, start: MY_START, boot: bootMs(), host: os.hostname().replace(/\s+/g, '_') });

/** the OS start time (ms since the epoch) of a pid, or null = unknown. The pid is checked to be a positive integer: nothing read from a file reaches a command line.
 *  Windows: CIM Win32_Process.CreationDate, which works for every process (the .NET Process.StartTime throws for SYSTEM and service processes: fix round 1, Opus H2). */
export function defaultStartProbe(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === 'win32') {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate.ToUniversalTime().ToString('o')`],
      { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const t = r.status === 0 ? Date.parse(String(r.stdout).trim()) : NaN;
    return Number.isFinite(t) ? t : null;
  }
  if (process.platform === 'linux') {
    try {
      const rest = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop().split(' '), ticks = Number(rest[19]);            // field 22 (starttime), counted from the state letter
      const btime = Number(/^btime (\d+)/m.exec(fs.readFileSync('/proc/stat', 'utf8'))?.[1]);
      return ticks >= 0 && btime > 0 ? Math.round(btime * 1000 + (ticks / 100) * 1000) : null;      // 100 = USER_HZ on Linux
    } catch { return null; }
  }
  return null;
}
let probe = defaultStartProbe;
const probeCache = new Map();
/** tests inject a fake probe; null puts the real one back */
export function setStartProbe(fn) { probe = fn || defaultStartProbe; probeCache.clear(); }
/** probe(pid), cached per pid for 60 s (a waiter calls PowerShell at most once per minute per pid; a pid reused inside that minute keeps its old verdict for at most that long); `now` is injectable */
export function startOf(pid, now = Date.now()) {
  const c = probeCache.get(pid);
  if (c && now - c.at < PROBE_TTL_MS) return c.v;
  let v = null; try { v = probe(pid); } catch { v = null; }
  v = Number.isFinite(v) ? v : null;
  probeCache.set(pid, { at: now, v });
  return v;
}

/**
 * Is a lock owner / ticket record stale? rec = { pid, start, boot, since } (since = lock folder mtime or ticket ts, used when boot is missing).
 * -> { alive: true|false|null (null = no pid), stale, reason }
 */
export function judge(rec, now = Date.now()) {
  const pid = rec.pid > 0 ? rec.pid : null, state = pid ? pidProbe(pid) : null;
  if (pid && state === 'gone') return { alive: false, stale: true, reason: `process ${pid} is gone` };
  const alive = pid ? true : null, curBoot = bootMs(), recBoot = Number.isFinite(rec.boot) ? rec.boot : rec.since;
  const osStart = pid && rec.start ? startOf(pid) : null;
  if (pid && osStart !== null && Math.abs(osStart - rec.start) > START_SLACK_MS) return { alive, stale: true, reason: `pid ${pid} was reused (it started ${new Date(osStart).toISOString()}, the record says ${new Date(rec.start).toISOString()})` };
  if (Number.isFinite(recBoot) && recBoot < curBoot - BOOT_SLACK_MS) {
    // os.uptime() may not count time asleep, so an old boot value alone must not clear a process whose start time the OS confirms
    if (pid && osStart !== null) return { alive, stale: false, reason: 'process alive (its start time matches)' };
    return { alive, stale: true, reason: `written before this boot (${new Date(recBoot).toISOString()})` };
  }
  const at = Math.max(rec.start > 0 ? rec.start : 0, Number.isFinite(rec.since) ? rec.since : 0);       // the NEWER of process start and lock time: a lock taken a minute ago is young whatever the process age
  if (pid && state === 'foreign' && osStart === null && at > 0 && now - at > FOREIGN_MAX_AGE_MS) return { alive, stale: true, reason: `pid ${pid} cannot be inspected (another account or the system) and the record is older than 6 h (${new Date(at).toISOString()})` };
  return { alive, stale: false, reason: pid ? 'process alive' : 'no pid (old-style lock)' };
}

let mine = null, held = false, exitHooked = false, waitedMs = 0;
/** seconds the last acquire() waited (RESULT lock.waitedS) */
export const lastWaitS = () => +(waitedMs / 1000).toFixed(1);

/** the lock is ours only while owner.txt still carries our pid and start */
function ownsLock() {
  const o = readOwner();
  return !!o && o.pid === process.pid && (o.start === undefined || o.start === null || o.start === MY_START);
}
function dropLock() {
  if (!held) return;
  held = false;
  if (!ownsLock()) return;                                              // it was cleared as stale and taken by someone else: not ours to delete
  try { fs.rmSync(LOCK, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { console.error('lock release:', e.message); }
}

function hookExit() {
  if (exitHooked) return; exitHooked = true;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(sig, () => process.exit(130));   // signals skip 'exit' handlers unless we exit ourselves
  process.on('exit', () => {                                          // a normal exit or an uncaught error: never leave our ticket or our mutex behind
    try { if (mine) fs.rmSync(path.join(QUEUE_DIR, mine), { force: true }); } catch { /* gone */ }
    try { dropLock(); } catch { /* gone */ }
  });
}

export function listTickets() {
  if (!fs.existsSync(QUEUE_DIR)) return [];
  return fs.readdirSync(QUEUE_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const full = path.join(QUEUE_DIR, f);
    try { return { file: f, ...JSON.parse(fs.readFileSync(full, 'utf8')) }; } catch { let age = 0; try { age = Date.now() - fs.statSync(full).mtimeMs; } catch { /* gone */ } return { file: f, pid: null, unreadable: true, ageMs: age, owner: '(unreadable)', ts: 0 }; }
  });
}
const judgeTicket = (t) => judge({ pid: t.pid, start: t.start, boot: t.boot, since: t.ts });

/** remove tickets whose process is gone / reused / from before this boot (never our own); returns what was removed */
export function purgeStale() {
  const gone = [];
  // an unreadable ticket may be a rename in progress: only a garbage file older than 10 s goes; a readable one goes when it is stale
  for (const t of listTickets()) {
    if (t.file === mine) continue;
    if (t.unreadable ? t.ageMs > 10000 : !(t.pid > 0) || judgeTicket(t).stale) { fs.rmSync(path.join(QUEUE_DIR, t.file), { force: true }); gone.push(t); }
  }
  return gone;
}

export function readOwner() {
  try {
    const text = fs.readFileSync(LOCK + '/owner.txt', 'utf8').trim(), num = (k) => { const m = new RegExp(`\\b${k}=(\\d+)`).exec(text); return m ? +m[1] : null; };
    return { text, pid: num('pid'), start: num('start'), boot: num('boot'), host: /\bhost=(\S+)/.exec(text)?.[1] ?? null, since: fs.statSync(LOCK).mtimeMs };
  } catch { return fs.existsSync(LOCK) ? { text: '(no owner.txt)', pid: null, start: null, boot: null, host: null, since: fs.statSync(LOCK).mtimeMs } : null; }
}
export const judgeOwner = (o) => judge({ pid: o.pid, start: o.start, boot: o.boot, since: o.since });

/** everything lock-status prints: state free|held|stale|legacy-held, the holder with a reason, the queue with a reason per ticket */
export function lockSnapshot() {
  const o = readOwner(), tickets = listTickets(), fx = fs.existsSync(FX_LOCK);
  let holder = null, state = 'free';
  if (o) {
    const j = judgeOwner(o);
    holder = { text: o.text, pid: o.pid, start: o.start, boot: o.boot, host: o.host, since: o.since, ageS: Math.round((Date.now() - o.since) / 1000), alive: j.alive, stale: j.stale, reason: j.reason };
    state = j.stale ? 'stale' : o.pid ? 'held' : 'legacy-held';
  }
  const queue = tickets.map((t) => { const j = t.unreadable ? { alive: null, stale: false, reason: 'unreadable (maybe being written)' } : judgeTicket(t); return { pid: t.pid, owner: t.owner, job: t.job ?? null, waitedS: Math.round((Date.now() - t.ts) / 1000), alive: j.alive, stale: j.stale, reason: j.reason, file: t.file }; });
  return { state, boot: bootMs(), holder, fx, fxFile: FX_LOCK, lockDir: LOCK, queueDir: QUEUE_DIR, queue };
}

function enqueue(owner, job) {
  fs.mkdirSync(QUEUE_DIR, { recursive: true });
  const ts = Date.now(), name = ticketName(ts, process.pid), tmp = path.join(QUEUE_DIR, name + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify({ ...identity(), owner, job, ts, started: new Date(ts).toISOString() }));
  fs.renameSync(tmp, path.join(QUEUE_DIR, name));
  return name;
}

/** REEL_LOCK_WAIT_MIN (default 40; 0 = try once; --lock-wait sets it) in ms */
const defaultWaitMs = () => { const m = parseFloat(process.env.REEL_LOCK_WAIT_MIN); return (Number.isFinite(m) && m >= 0 ? m : 40) * 60000; };

let pending = null;
/** one acquire per process at a time: a second call while the first still waits shares it (it used to drop a second ticket, and the orphan of the first sat at the head of the queue for ever: "held by nobody") */
export function acquire(owner, opts) {
  if (held) return Promise.resolve();
  return (pending ??= acquireOnce(owner, opts).finally(() => { pending = null; }));
}
async function acquireOnce(owner, { job = 'render', maxWaitMs = defaultWaitMs(), pollMs = parseInt(process.env.REEL_LOCK_POLL_MS, 10) || 2000, ignoreFx = false, log = console.log } = {}) {
  if (held) return;
  hookExit();
  const skipFx = ignoreFx || process.env.REEL_IGNORE_FX_LOCK === '1';
  mine = enqueue(owner, job);
  const t0 = Date.now(); let lastMsg = 0;
  waitedMs = 0;
  try {
    for (;;) {
      const fx = !skipFx && fs.existsSync(FX_LOCK);
      if (!fx) {
        purgeStale();
        let q = listTickets();
        if (!q.some((t) => t.file === mine)) { mine = enqueue(owner, job); q = listTickets(); }
        if (q[0]?.file === mine) {
          try {
            fs.mkdirSync(LOCK);
            held = true;
            const id = identity();
            fs.writeFileSync(LOCK + '/owner.txt', `${owner} ${new Date().toISOString()} pid=${id.pid} start=${id.start} boot=${id.boot} host=${id.host}`);
            fs.rmSync(path.join(QUEUE_DIR, mine), { force: true }); mine = null;
            waitedMs = Date.now() - t0;
            return;
          } catch (e) {
            if (e.code !== 'EEXIST') throw e;
            const o = readOwner(), j = o ? judgeOwner(o) : null;
            if (o && j.stale) {                                       // the owner died / was reused / is from before this boot: only we (the head of the queue) clear it
              log(`render lock: owner is stale (${j.reason}), clearing its lock (${o.text})`);
              try { fs.rmSync(LOCK + '/owner.txt', { force: true }); fs.rmdirSync(LOCK); } catch { /* raced */ }
              continue;
            }
          }
        }
      }
      if (maxWaitMs <= 0 || Date.now() - t0 > maxWaitMs) {
        const q = listTickets(), o = readOwner(), j = o ? judgeOwner(o) : null;
        waitedMs = Date.now() - t0;
        throw new EngineError('engine_busy', `render lock not available after ${Math.round(maxWaitMs / 60000)} min (${fx ? 'effects lock fx-test.lock held' : 'owner: ' + (o?.text ?? 'unknown')})`,
          { reason: fx ? 'fx-lock' : 'lock-held', fx, holder: o ? { text: o.text, pid: o.pid, host: o.host, since: o.since } : null, holderAlive: j ? j.alive : null, position: q.findIndex((t) => t.file === mine) + 1,
            queueLength: q.length, waitedMin: +((Date.now() - t0) / 60000).toFixed(2), lock: { waitedS: lastWaitS() } });
      }
      if (Date.now() - lastMsg > 60000) {
        lastMsg = Date.now();
        const q = listTickets(), pos = q.findIndex((t) => t.file === mine) + 1, o = readOwner();
        log(`render lock: waiting (position ${pos || '?'} of ${q.length}; ${fx ? 'fx-test.lock is held' : 'held by ' + (o?.text ?? 'nobody')})`);
      }
      await sleep(pollMs);
    }
  } catch (e) {
    if (mine) { fs.rmSync(path.join(QUEUE_DIR, mine), { force: true }); mine = null; }
    throw e;
  }
}

export function release() {
  dropLock();                                                           // never touches a lock this process did not create (or that is no longer ours)
}

export const isHeld = () => held;
