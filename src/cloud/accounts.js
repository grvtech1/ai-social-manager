// Kaggle accounts (20 Oct 2026): up to three Kaggle tokens — his, and his two brothers' (their permission) — each
// with the job types it serves (Operations → Costs), and a weekly GPU meter per account. Nothing ever moves a job to
// another account by itself: an account whose week is nearly used sends the work to this PC and says where to pick
// another one. A run is always checked and cleaned up with the token of the account it ran on.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { createKaggleClient } from './kaggle.js';

export const ACCOUNT_SLOTS = Object.freeze({ 1: 'kaggle_api_token', 2: 'kaggle_api_token_2', 3: 'kaggle_api_token_3' });
export const ROLES = Object.freeze(['render', 'transcribe', 'clips', 'voice']);
// Kept back from the weekly budget, so a run that starts near the limit can still finish.
const RESERVE_MINUTES = 30;
// The remembered Kaggle username of each slot's token (settings table). Cleared by a restore: secrets never travel with backups.
export const OWNERS_KEY = 'kaggle_account_owners';
/** A Kaggle username as this app accepts one (from Kaggle, a saved row, or a ledger line). */
export const KAGGLE_OWNER = /^[A-Za-z0-9][\w-]{0,63}$/;
const OWNER = KAGGLE_OWNER;
const LEDGER_MAX_BYTES = 2 * 1024 ** 2;
const MINUTE = 60_000;
// A Kaggle session lasts at most 12 hours: a ledger line claiming more is cut there.
const MAX_RUN_MINUTES = 12 * 60;
// Render batches that use (or used) Kaggle; 'processing' counts from the upload on (a little early, never late).
const RUNNING = new Set(['processing', 'running', 'importing']);

/** Where outside tools (run-job.mjs) write one line per Kaggle run: { owner, kind, startedAt, finishedAt }. */
export const defaultLedger = () => path.join(paths.data, 'kaggle-ledger.jsonl');

/** The account slot a job type uses: its own if that token is saved, else account 1; null without any token. */
export function slotFor(settings, secrets, role) {
  const chosen = Number(settings.cloud?.accounts?.[role] ?? 1);
  if (ACCOUNT_SLOTS[chosen] && secrets?.has(ACCOUNT_SLOTS[chosen])) return { slot: chosen, key: ACCOUNT_SLOTS[chosen], fellBack: false };
  if (secrets?.has(ACCOUNT_SLOTS[1])) return { slot: 1, key: ACCOUNT_SLOTS[1], fellBack: chosen !== 1 };
  return null;
}

/** A Kaggle client for a job type (throws "No Kaggle API token" when none is saved). */
export async function kaggleFor({ secrets, settings, role, timeoutMs = 60_000, make = createKaggleClient }) {
  const s = slotFor(settings, secrets, role);
  return make({ token: s ? await secrets.get(s.key) : null, timeoutMs });
}

const knownOwners = (db) => {
  const stored = parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', OWNERS_KEY)?.value_json, {});
  const out = {};
  for (const slot of Object.keys(ACCOUNT_SLOTS)) {
    if (OWNER.test(String(stored?.[slot]?.owner ?? ''))) out[slot] = { owner: stored[slot].owner, checkedAt: String(stored[slot].checkedAt ?? '') || null };
  }
  return out;
};
function rememberOwner(db, slot, owner) {
  const next = { ...knownOwners(db), [slot]: { owner, checkedAt: nowIso() } };
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', OWNERS_KEY, JSON.stringify(next), nowIso());
}

/** A token saved again or removed: its slot's remembered username no longer holds (the new token may be someone else's). */
export function forgetOwner(db, secretName) {
  const slot = Object.keys(ACCOUNT_SLOTS).find((s) => ACCOUNT_SLOTS[s] === secretName);
  if (!slot) return false;
  const { [slot]: gone, ...rest } = knownOwners(db);
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', OWNERS_KEY, JSON.stringify(rest), nowIso());
  return Boolean(gone);
}

/** The Kaggle username of a slot's token (asked once, then remembered). */
export async function ownerOf({ db, secrets, slot, make = createKaggleClient }) {
  const cached = knownOwners(db)[slot]?.owner;
  if (cached) return cached;
  const token = await secrets.get(ACCOUNT_SLOTS[slot]);
  const owner = await make({ token, timeoutMs: 60_000 }).whoami();
  // Remembered only if the slot still holds the token asked about (one saved meanwhile may be another account's).
  if (OWNER.test(String(owner ?? '')) && (await secrets.get(ACCOUNT_SLOTS[slot])) === token) rememberOwner(db, slot, owner);
  return owner;
}

/**
 * The client for the account a run was made on (its username), or null when no saved token belongs to it.
 * Using another account's token there would see that run's private files as "gone" (403) without deleting them.
 */
export async function kaggleForOwner({ db, secrets, owner, timeoutMs = 60_000, make = createKaggleClient }) {
  if (!owner) return null;
  const saved = Object.keys(ACCOUNT_SLOTS).map(Number).filter((slot) => secrets?.has(ACCOUNT_SLOTS[slot]));
  const known = knownOwners(db);
  let slot = saved.find((s) => known[s]?.owner === owner);
  for (const s of saved) {
    if (slot || known[s]?.owner) continue;
    try {
      if ((await ownerOf({ db, secrets, slot: s, make })) === owner) slot = s;
    } catch (err) {
      // A refused token is not this account; a network problem is not an answer: the caller tries again later.
      if (err?.code !== 'kaggle_auth') throw err;
    }
  }
  return slot ? make({ token: await secrets.get(ACCOUNT_SLOTS[slot]), timeoutMs }) : null;
}

/**
 * "Check accounts": each saved token's username, asked again now (all at once, 30 s each). Never returns a token,
 * nor Kaggle's own error text: only what went wrong, in a few fixed words.
 */
export async function checkAccounts({ db, secrets, make = createKaggleClient }) {
  const slots = Object.keys(ACCOUNT_SLOTS).map(Number).filter((slot) => secrets?.has(ACCOUNT_SLOTS[slot]));
  const tokens = await Promise.all(slots.map((slot) => secrets.get(ACCOUNT_SLOTS[slot])));
  const asked = await Promise.allSettled(tokens.map((token) => make({ token, timeoutMs: 30_000 }).whoami()));
  const out = [];
  for (const [i, slot] of slots.entries()) {
    const owner = asked[i].status === 'fulfilled' ? asked[i].value : null;
    if (OWNER.test(String(owner ?? ''))) {
      // Remembered only if the slot still holds the token asked about (one saved meanwhile may be another account's).
      if ((await secrets.get(ACCOUNT_SLOTS[slot])) === tokens[i]) rememberOwner(db, slot, owner);
      out.push({ slot, owner });
      continue;
    }
    const err = asked[i].reason;
    const error = err?.code === 'kaggle_auth' ? 'Kaggle refused this token' : asked[i].status === 'fulfilled' ? 'Kaggle did not name the account' : 'Kaggle could not be reached';
    out.push({ slot, owner: null, error });
  }
  return out;
}

/** The start of Kaggle's GPU week: Saturday 00:00 UTC (05:30 in India). */
export function kaggleWeekStart(now = new Date()) {
  const d = new Date(now);
  const back = (d.getUTCDay() + 1) % 7; // Saturday = 6 → 0 days back
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back));
}

/** A finished Kaggle run the app made besides a render batch (a transcription, an AI clip run). */
export function recordUsage(db, { owner, kind, ref = null, startedAt, finishedAt }) {
  if (!OWNER.test(String(owner ?? '')) || !Number.isFinite(Date.parse(startedAt)) || !Number.isFinite(Date.parse(finishedAt))) return false;
  db.run('INSERT INTO kaggle_usage (id, owner, kind, ref, started_at, finished_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('ku'), owner, String(kind).slice(0, 40), ref == null ? null : String(ref).slice(0, 120), startedAt, finishedAt, nowIso());
  return true;
}

// The outside tools' runs. A missing, locked or vanishing file counts as none: the meter never stops a job.
function ledgerRuns(file) {
  if (!file) return [];
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    // Only the newest part of a long file: older lines are far outside this week anyway.
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, LEDGER_MAX_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    // A line needs an account, a start and an end after it; one claiming more than a Kaggle session is cut to 12 h.
    return buf.toString('utf8').split(/\r?\n/).map((l) => parseJson(l, null)).filter((r) => r && OWNER.test(String(r.owner ?? '')))
      .map((r) => ({ owner: r.owner, s: Date.parse(r.startedAt), e: Date.parse(r.finishedAt) }))
      .filter((r) => Number.isFinite(r.s) && Number.isFinite(r.e) && r.e >= r.s)
      .map((r) => ({ owner: r.owner, startedAt: new Date(r.s).toISOString(), endMs: Math.min(r.e, r.s + MAX_RUN_MINUTES * MINUTE) }));
  } catch {
    return [];
  } finally {
    fs.closeSync(fd);
  }
}

/** Minutes of Kaggle GPU per account (username) in this Kaggle week, rounded. */
export function usageByOwner(db, { now = new Date(), ledgerFile = defaultLedger() } = {}) {
  const from = kaggleWeekStart(now).getTime();
  const to = now.getTime();
  const out = new Map(); // a Map: an account named like an object property ("constructor") counts as itself
  const add = (owner, startIso, endMs) => {
    const s = Date.parse(startIso);
    if (!owner || !Number.isFinite(s)) return;
    const e = Number.isFinite(endMs) ? endMs : to;
    const m = (Math.min(e, to) - Math.max(s, from)) / MINUTE;
    if (m > 0) out.set(owner, (out.get(owner) ?? 0) + m);
  };
  const sinceIso = new Date(from).toISOString();
  for (const b of db.all('SELECT owner, status, submitted_at, finished_at, updated_at FROM cloud_batches WHERE owner IS NOT NULL AND submitted_at IS NOT NULL AND (finished_at IS NULL OR finished_at >= ?)', sinceIso)) {
    const end = b.finished_at ? Date.parse(b.finished_at) : RUNNING.has(b.status) ? to : Date.parse(b.updated_at);
    add(b.owner, b.submitted_at, end);
  }
  for (const u of db.all('SELECT owner, started_at, finished_at FROM kaggle_usage WHERE finished_at >= ?', sinceIso)) add(u.owner, u.started_at, Date.parse(u.finished_at));
  // AI clip runs whose notebook is on the GPU now (a finished one is in kaggle_usage).
  for (const r of db.all('SELECT owner, started_at FROM ai_clip_runs WHERE owner IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NULL')) add(r.owner, r.started_at, to);
  for (const r of ledgerRuns(ledgerFile)) add(r.owner, r.startedAt, r.endMs);
  return Object.fromEntries([...out].map(([k, v]) => [k, Math.round(v)]));
}

export const budgetMinutes = (settings) => Math.round(Number(settings.cloud?.weeklyGpuHours ?? 30) * 60);
const minutesOf = (usage, owner) => (owner && Object.hasOwn(usage, owner) ? usage[owner] : 0);

/** True when an account has used its week's GPU less the reserve: new work goes to this PC instead. */
export function overBudget(db, settings, owner, opts = {}) {
  if (!owner) return false;
  return minutesOf(usageByOwner(db, opts), owner) >= budgetMinutes(settings) - RESERVE_MINUTES;
}

/**
 * Minutes of this week's GPU that new work may still use on the account a job type runs on: the budget less the used part and less the reserve
 * (so 0 is exactly where overBudget starts nothing more). null = not known: no token, or an account whose name was never asked.
 */
export function minutesLeft({ db, secrets, settings }, role, opts = {}) {
  const owner = knownOwners(db)[slotFor(settings, secrets, role)?.slot]?.owner;
  return owner ? Math.max(0, budgetMinutes(settings) - RESERVE_MINUTES - minutesOf(usageByOwner(db, opts), owner)) : null;
}

/** Operations → Costs: each account slot with its username, the job types it serves and this week's minutes. */
export function accountsSummary({ db, secrets, settings, now = new Date(), ledgerFile = defaultLedger() }) {
  const usage = usageByOwner(db, { now, ledgerFile });
  const known = knownOwners(db);
  const accounts = Object.keys(ACCOUNT_SLOTS).map(Number).map((slot) => {
    const configured = Boolean(secrets?.has(ACCOUNT_SLOTS[slot]));
    const owner = configured ? known[slot]?.owner ?? null : null;
    const roles = ROLES.filter((r) => slotFor(settings, secrets, r)?.slot === slot);
    return { slot, configured, owner, checkedAt: configured ? known[slot]?.checkedAt ?? null : null, roles, minutes: minutesOf(usage, owner) };
  });
  const mine = new Set(accounts.map((a) => a.owner).filter(Boolean));
  const others = Object.entries(usage).filter(([o]) => !mine.has(o)).map(([owner, minutes]) => ({ owner, minutes }));
  const chosen = Object.fromEntries(ROLES.map((r) => [r, Number(settings.cloud?.accounts?.[r] ?? 1)]));
  // Job types whose chosen account has no token, so account 1 does them (shown, never hidden).
  const fellBack = ROLES.filter((r) => slotFor(settings, secrets, r)?.fellBack).map((r) => ({ role: r, chosen: chosen[r] }));
  return { weekStart: kaggleWeekStart(now).toISOString(), budgetMinutes: budgetMinutes(settings), reserveMinutes: RESERVE_MINUTES, cloudOn: Boolean(settings.cloud?.enabled), chosen, fellBack, accounts, others };
}
