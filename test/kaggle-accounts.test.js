// Three Kaggle accounts (20 Oct, his and his two brothers', with their permission): each job type has
// its account, a weekly GPU meter per account, and nothing switches account by itself — a nearly used
// quota sends the work to this PC and names where to choose another account.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import {
  ACCOUNT_SLOTS, accountsSummary, checkAccounts, kaggleFor, kaggleForOwner, kaggleWeekStart, overBudget, recordUsage, slotFor, usageByOwner,
} from '../src/cloud/accounts.js';
import { sweepAsrLeftovers } from '../src/content/takes-job.js';

const secretsWith = (tokens) => ({
  has: (n) => Object.hasOwn(tokens, n),
  get: async (n) => tokens[n] ?? null,
});
const TOKENS = { kaggle_api_token: 'KGAT_one', kaggle_api_token_2: 'KGAT_two' };
// A stand-in for createKaggleClient: remembers the token it was made with and answers whoami from a table.
const maker = (owners = { KGAT_one: 'mainacct', KGAT_two: 'chhotabhai', KGAT_three: 'badabhai' }) => {
  const made = [];
  const make = ({ token }) => {
    made.push(token);
    return { token, whoami: async () => owners[token] };
  };
  return { make, made };
};

test('each job type uses its account; a job type whose account has no token uses account 1; none at all = null', () => {
  const db = freshDb('acct-slots');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { render: 1, transcribe: 1, clips: 2 } } });
    const two = secretsWith(TOKENS);
    assert.deepEqual(slotFor(settings, two, 'render'), { slot: 1, key: ACCOUNT_SLOTS[1], fellBack: false });
    assert.deepEqual(slotFor(settings, two, 'clips'), { slot: 2, key: 'kaggle_api_token_2', fellBack: false });
    const third = settingsFor(db, { cloud: { accounts: { clips: 3 } } });
    assert.deepEqual(slotFor(third, two, 'clips'), { slot: 1, key: 'kaggle_api_token', fellBack: true }, 'account 3 has no token yet');
    assert.equal(slotFor(settings, secretsWith({}), 'render'), null);
  } finally {
    db.close();
  }
});

test('kaggleFor makes the client with the token of the job type\'s account', async () => {
  const db = freshDb('acct-for');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { clips: 2 } } });
    const { make, made } = maker();
    await kaggleFor({ secrets: secretsWith(TOKENS), settings, role: 'clips', make });
    await kaggleFor({ secrets: secretsWith(TOKENS), settings, role: 'render', make });
    assert.deepEqual(made, ['KGAT_two', 'KGAT_one']);
    await assert.rejects(kaggleFor({ secrets: secretsWith({}), settings, role: 'render' }), /No Kaggle API token/);
  } finally {
    db.close();
  }
});

test('the Kaggle week starts Saturday 00:00 UTC (05:30 in India)', () => {
  assert.equal(kaggleWeekStart(new Date('2026-10-20T04:00:00Z')).toISOString(), '2026-10-17T00:00:00.000Z');
  assert.equal(kaggleWeekStart(new Date('2026-10-17T03:00:00Z')).toISOString(), '2026-10-17T00:00:00.000Z');
  assert.equal(kaggleWeekStart(new Date('2026-10-16T23:59:00Z')).toISOString(), '2026-10-10T00:00:00.000Z');
});

test('the meter: renders, the app\'s other Kaggle runs and the outside tools\' ledger, counted only inside this Kaggle week', () => {
  const db = freshDb('acct-usage');
  const ledger = path.join(paths.data, `ledger-${Date.now()}.jsonl`);
  try {
    const now = new Date('2026-10-20T04:00:00Z');
    const batch = (owner, status, submitted, finished) => db.run(`INSERT INTO cloud_batches (id, provider, status, owner, submitted_at, finished_at, created_at, updated_at)
      VALUES (?, 'kaggle', ?, ?, ?, ?, ?, ?)`, newId('cb'), status, owner, submitted, finished, submitted, finished ?? submitted);
    batch('mainacct', 'done', '2026-10-18T10:00:00Z', '2026-10-18T10:30:00Z'); // 30 min
    batch('mainacct', 'done', '2026-10-16T23:00:00Z', '2026-10-17T01:00:00Z'); // only the hour after the reset
    batch('mainacct', 'done', '2026-10-10T08:00:00Z', '2026-10-10T09:00:00Z'); // last week
    batch('chhotabhai', 'running', '2026-10-20T03:40:00Z', null); // still running: 20 min so far
    recordUsage(db, { owner: 'chhotabhai', kind: 'transcribe', ref: 'asr-1', startedAt: '2026-10-19T12:00:00Z', finishedAt: '2026-10-19T12:10:00Z' });
    fs.writeFileSync(ledger, [
      JSON.stringify({ owner: 'badabhai', kind: 'asm-lip', startedAt: '2026-10-19T00:00:00Z', finishedAt: '2026-10-19T00:45:00Z' }),
      'not json',
      JSON.stringify({ owner: '../x', kind: 'bad', startedAt: '2026-10-19T00:00:00Z', finishedAt: '2026-10-19T01:00:00Z' }),
      JSON.stringify({ owner: 'badabhai', kind: 'old', startedAt: '2026-10-01T00:00:00Z', finishedAt: '2026-10-01T05:00:00Z' }),
    ].join('\n'));
    assert.deepEqual(usageByOwner(db, { now, ledgerFile: ledger }), { mainacct: 90, chhotabhai: 30, badabhai: 45 });
  } finally {
    db.close();
    fs.rmSync(ledger, { force: true });
  }
});

test('nearly used: the weekly budget less half an hour', () => {
  const db = freshDb('acct-budget');
  try {
    const settings = settingsFor(db, { cloud: { weeklyGpuHours: 1 } });
    const now = new Date('2026-10-20T04:00:00Z');
    recordUsage(db, { owner: 'mainacct', kind: 'render', ref: 'x', startedAt: '2026-10-19T10:00:00Z', finishedAt: '2026-10-19T10:29:00Z' });
    assert.equal(overBudget(db, settings, 'mainacct', { now, ledgerFile: null }), false);
    recordUsage(db, { owner: 'mainacct', kind: 'render', ref: 'y', startedAt: '2026-10-19T11:00:00Z', finishedAt: '2026-10-19T11:02:00Z' });
    assert.equal(overBudget(db, settings, 'mainacct', { now, ledgerFile: null }), true);
    assert.equal(overBudget(db, settings, 'nobody', { now, ledgerFile: null }), false);
  } finally {
    db.close();
  }
});

test('an owner\'s client: from the remembered owners, else found by asking each saved token once; unknown = null', async () => {
  const db = freshDb('acct-owner');
  try {
    const secrets = secretsWith({ ...TOKENS, kaggle_api_token_3: 'KGAT_three' });
    const { make, made } = maker();
    const c = await kaggleForOwner({ db, secrets, owner: 'badabhai', make });
    assert.equal(c.token, 'KGAT_three');
    made.length = 0;
    assert.equal((await kaggleForOwner({ db, secrets, owner: 'chhotabhai', make })).token, 'KGAT_two');
    assert.deepEqual(made, ['KGAT_two'], 'remembered from the first look: no more whoami round');
    assert.equal(await kaggleForOwner({ db, secrets, owner: 'stranger', make }), null);
  } finally {
    db.close();
  }
});

test('Check accounts: each saved token\'s owner (never the token), with the week\'s minutes and the job types it serves', async () => {
  const db = freshDb('acct-summary');
  try {
    const settings = settingsFor(db, { cloud: { accounts: { render: 1, transcribe: 1, clips: 2 }, weeklyGpuHours: 30 } });
    const secrets = secretsWith(TOKENS);
    const { make } = maker();
    const checked = await checkAccounts({ db, secrets, make });
    assert.deepEqual(checked.map((a) => [a.slot, a.owner]), [[1, 'mainacct'], [2, 'chhotabhai']]);
    recordUsage(db, { owner: 'chhotabhai', kind: 'clips', ref: 'c1', startedAt: '2026-10-19T10:00:00Z', finishedAt: '2026-10-19T11:00:00Z' });
    const s = accountsSummary({ db, secrets, settings, now: new Date('2026-10-20T04:00:00Z'), ledgerFile: null });
    assert.equal(s.weekStart, '2026-10-17T00:00:00.000Z');
    assert.equal(s.budgetMinutes, 1800);
    assert.deepEqual(s.accounts.map((a) => [a.slot, a.configured, a.owner, a.roles, a.minutes]), [
      [1, true, 'mainacct', ['render', 'transcribe', 'voice'], 0],   // voice (wave H) defaults to slot 1
      [2, true, 'chhotabhai', ['clips'], 60],
      [3, false, null, [], 0],
    ]);
    assert.doesNotMatch(JSON.stringify(s), /KGAT_/, 'no token ever leaves');
  } finally {
    db.close();
  }
});

test('looking for an owner: a network problem is not "not this account" (the caller tries again later)', async () => {
  const db = freshDb('acct-owner-net');
  try {
    const secrets = secretsWith({ kaggle_api_token: 'KGAT_one' });
    const make = () => ({ whoami: async () => { throw Object.assign(new Error('fetch failed'), { code: 'kaggle_network', retryable: true }); } });
    await assert.rejects(kaggleForOwner({ db, secrets, owner: 'badabhai', make }), /fetch failed/);
    const refused = () => ({ whoami: async () => { throw Object.assign(new Error('403'), { code: 'kaggle_auth' }); } });
    assert.equal(await kaggleForOwner({ db, secrets, owner: 'badabhai', make: refused }), null, 'a refused token simply is not that account');
  } finally {
    db.close();
  }
});

test('a token saved while its account was being asked is not given the old answer', async () => {
  const db = freshDb('acct-race');
  try {
    const tokens = { kaggle_api_token: 'KGAT_old' };
    const secrets = secretsWith(tokens);
    const make = ({ token }) => ({ whoami: async () => { tokens.kaggle_api_token = 'KGAT_new'; return token === 'KGAT_old' ? 'oldowner' : 'newowner'; } });
    const checked = await checkAccounts({ db, secrets, make });
    assert.deepEqual(checked, [{ slot: 1, owner: 'oldowner' }]);
    const s = accountsSummary({ db, secrets, settings: settingsFor(db), ledgerFile: null });
    assert.equal(s.accounts[0].owner, null, 'nothing remembered for the token saved meanwhile');
    const err = await checkAccounts({ db, secrets: secretsWith({ kaggle_api_token: 'KGAT_x' }), make: () => ({ whoami: async () => { throw Object.assign(new Error('401 for KGAT_x'), { code: 'kaggle_auth' }); } }) });
    assert.deepEqual(err, [{ slot: 1, owner: null, error: 'Kaggle refused this token' }], 'a fixed message, never Kaggle\'s own text');
  } finally {
    db.close();
  }
});

test('the ledger: a line with no end, a backwards one or a too-long one cannot fill the week; an account named "constructor" counts as itself', () => {
  const db = freshDb('acct-ledger-bad');
  const ledger = path.join(paths.data, `ledger-bad-${Date.now()}.jsonl`);
  try {
    const now = new Date('2026-10-20T04:00:00Z');
    fs.writeFileSync(ledger, [
      JSON.stringify({ owner: 'chhotabhai', kind: 'x', startedAt: '2026-10-17T01:00:00Z' }),
      JSON.stringify({ owner: 'chhotabhai', kind: 'x', startedAt: '2026-10-18T05:00:00Z', finishedAt: '2026-10-18T04:00:00Z' }),
      JSON.stringify({ owner: 'chhotabhai', kind: 'x', startedAt: '2026-10-17T01:00:00Z', finishedAt: '2026-10-20T01:00:00Z' }),
      JSON.stringify({ owner: 'constructor', kind: 'x', startedAt: '2026-10-19T01:00:00Z', finishedAt: '2026-10-19T01:20:00Z' }),
    ].join('\n'));
    assert.deepEqual(usageByOwner(db, { now, ledgerFile: ledger }), { chhotabhai: 720, constructor: 20 });
    const settings = settingsFor(db);
    assert.equal(overBudget(db, settings, 'toString', { now, ledgerFile: ledger }), false);
    fs.rmSync(ledger);
    fs.mkdirSync(ledger);
    assert.deepEqual(usageByOwner(db, { now, ledgerFile: ledger }), {}, 'an unreadable ledger counts as none');
  } finally {
    db.close();
    fs.rmSync(ledger, { recursive: true, force: true });
  }
});

test('leftovers of a run on another account are cleaned with that account\'s token, or left listed — never "cleaned" with the wrong one', async () => {
  const db = freshDb('acct-sweep');
  try {
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    const notes = [{ owner: 'stranger', dataset: 'asm-asr-a', notebook: 'asm-asr-run-a', at: old }];
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('asr_kaggle_pending', ?, ?)", JSON.stringify(notes), old);
    let touched = 0;
    const kaggle = { whoami: async () => 'mainacct', datasetStatus: async () => { touched += 1; throw Object.assign(new Error('403'), { code: 'kaggle_auth' }); } };
    const r = await sweepAsrLeftovers({ db, kaggle, clientForOwner: async () => null });
    assert.equal(touched, 0, 'nothing asked with the wrong account\'s token');
    assert.equal(r.left, 1);
  } finally {
    db.close();
  }
});
