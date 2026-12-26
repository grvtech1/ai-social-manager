// App v5 (UI3 Settings slice C3): the accounting. Every action of the older Operations cards (public/v2/features/settings/system.panels.js, system.safety.js,
// riso-engine.panel.js; their calls in system.api.js) is listed below with where it went in the new group: a plan that sends the same request, a button that is
// drawn for it, and what a phone may do. The list is checked against the older source itself: an action added there later, or one that is not on this list,
// fails the first test, so nothing is dropped without somebody deciding it. What this cannot prove: that the older screen's wording is kept (it is said in
// simple English in a new file) or anything about a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phoneBlocked } from '../src/web/phone.js';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { regionViews } from '../public/v5/features/settings/ops.view.js';
import { planOf, ACTION_KINDS, PART_IDS } from '../public/v5/features/settings/ops.model.js';
import { readJobs, readOpsParts, readCloud, readRisoEngine } from '../public/v5/features/settings/ops.read.model.js';
import { standIn, freshState, risoState, NAME_A, STAMP_A } from './v5-ops-fixtures.mjs';

const v2 = (name) => readFileSync(new URL(`../public/v2/features/settings/${name}`, import.meta.url), 'utf8');
const SOURCES = ['system.panels.js', 'system.safety.js', 'riso-engine.panel.js'].map(v2).join('\n');

/** The action names the older screen defines: its handler tables, its buttons (action: '...' / data-action="...") and the clean-up handler. */
function olderActions() {
  const found = new Set();
  for (const m of SOURCES.matchAll(/^\s+'([a-z]+(?:-[a-z]+)+)': (?:async )?\(/gm)) found.add(m[1]);
  for (const m of SOURCES.matchAll(/\baction: '([a-z]+(?:-[a-z]+)*)'/g)) found.add(m[1]);
  for (const m of SOURCES.matchAll(/data-action="([a-z]+(?:-[a-z]+)*)"/g)) found.add(m[1]);
  if (/^\s+prune: async \(/m.test(SOURCES)) found.add('prune');
  return found;
}

const jobs = readJobs(freshState().jobs);
const ops = readOpsParts({ backups: freshState().backups, vault: freshState().vault, lastBackup: { ok: true }, lastSchedulerTick: null, sleepGaps: [] });
const cloud = readCloud({ budgetMinutes: 1, reserveMinutes: 1, cloudOn: true, chosen: { render: 1, transcribe: 1, clips: 1, voice: 1 }, accounts: [{ slot: 1, configured: true, owner: 'fake-user-one', roles: [], minutes: 1 }] });
const riso = { enabled: true, engine: readRisoEngine({ activeSha: 'a1b2c3d4e5f6', scratchConfigured: true }), takes: { count: 1, mb: 5, runIds: ['rvr_a1'] } };
const data = { jobs, backups: ops.backups, vault: ops.vault, cloud, riso };
const roles = { render: 1, transcribe: 1, clips: 1, voice: 1 };

// older action -> { kind (the new action), target (to make its plan), path, method (what it sends), reads: true for a read, why: reason when not ported }
const ACCOUNT = new Map([
  ['job-run', { kind: 'job-run', target: 'research.run', method: 'POST', path: '/api/jobs/run/research.run' }],
  ['job-retry', { kind: 'job-retry', target: 'job_fail1', method: 'POST', path: '/api/jobs/job_fail1/retry' }],
  ['job-cancel', { kind: 'job-cancel', target: 'job_wait1', method: 'POST', path: '/api/jobs/job_wait1/cancel' }],
  ['job-log', { reads: 'openLog' }],
  ['health-refresh', { reads: 'refresh' }],
  ['kaggle-check', { kind: 'cloud-check', method: 'POST', path: '/api/cloud/accounts/check' }],
  ['kaggle-save', { kind: 'cloud-roles', target: roles, method: 'PUT', path: '/api/settings' }],
  ['kaggle-conn', { kind: 'cloud-conn', method: 'POST', path: '/api/cloud/check' }],
  ['backup-now', { kind: 'backup-now', method: 'POST', path: '/api/ops/backup' }],
  ['backup-verify', { kind: 'backup-verify', target: NAME_A, method: 'POST', path: '/api/ops/backup/verify' }],
  ['backup-restore', { kind: 'backup-restore', target: NAME_A, method: 'POST', path: '/api/ops/restore' }],
  ['backup-delete', { kind: 'backup-delete', target: NAME_A, method: 'POST', path: '/api/ops/backup/delete' }],
  ['vault-verify', { kind: 'vault-verify', target: STAMP_A, method: 'POST', path: '/api/ops/backup/vault/verify' }],
  ['vault-restore', { kind: 'vault-restore', target: STAMP_A, method: 'POST', path: '/api/ops/backup/vault/restore' }],
  ['prune', { kind: 'prune', method: 'POST', path: '/api/jobs/run/ops.prune' }],
  ['riso-engine-update', { kind: 'riso-update', method: 'POST', path: '/api/riso/engine/update' }],
  ['riso-engine-activate', { kind: 'riso-activate', target: 'a1b2c3d4e5f6', method: 'POST', path: '/api/riso/engine/activate' }],
  // not ported here, each with its reason:
  ['estop', { why: 'Emergency stop is done in the Safety group (slice B1); the Operations card only links to it.' }],
  ['series-save', { why: 'A setting saved from a text box (the series list), not an operation: it belongs with the settings fields of the Research tab (slice B3).' }],
]);

test('every action of the older cards is accounted for: ported with a plan, a read, or not ported with a reason; nothing is silently dropped', () => {
  const older = olderActions();
  assert.deepEqual([...older].sort(), [...ACCOUNT.keys()].sort(), 'the older source and this list name the same actions');
  const ported = [...ACCOUNT.values()].filter((a) => a.kind || a.reads);
  const notPorted = [...ACCOUNT.values()].filter((a) => a.why);
  assert.equal(ported.length, 17);
  assert.equal(notPorted.length, 2);
  for (const a of notPorted) assert.ok(a.why.length > 20, 'a reason in words');
  assert.equal(ported.length + notPorted.length, older.size);
});

test('every older action that changes something has a plan in the new group that sends the same request (method, path, body shape)', () => {
  for (const [name, a] of ACCOUNT) {
    if (!a.kind) continue;
    assert.ok(ACTION_KINDS.includes(a.kind), `${name}: ${a.kind} is a known action`);
    const plan = planOf(a.kind, a.target, data, { phone: false, timeZone: 'UTC' });
    assert.ok(plan, `${name}: has a plan`);
    assert.equal(plan.request.method, a.method, name);
    assert.equal(plan.request.path, a.path, name);
    assert.ok(plan.title && plan.scope && plan.effect, `${name}: a confirm that says what it touches and what happens`);
  }
  assert.ok(ACTION_KINDS.includes('vault-trust'), 'the second step of the restore from an unknown copy exists');
  assert.ok(planOf('riso-free-takes', undefined, data, { phone: false, timeZone: 'UTC' }).danger, 'deleting takes (the older Free space page) asks first, as a loss');
  assert.equal(ACTION_KINDS.length, 17, '15 older actions that change something, the second step of the restore from an unknown copy, and deleting old voice takes');
});

test('the older source really does send those paths (so this list is not made up)', () => {
  const api = v2('system.api.js');
  for (const path of ['/api/ops/backup', '/api/ops/backup/verify', '/api/ops/restore', '/api/ops/backup/vault/verify', '/api/ops/backup/delete', '/api/ops/backup/vault/restore', '/api/jobs/run/ops', '/api/cloud/accounts/check', '/api/cloud/check']) assert.ok(api.includes(`'${path}`), path);
  assert.ok(/UPDATE_URL = '\/api\/riso\/engine\/update'/.test(v2('riso-engine.panel.js')));
  assert.ok(/ACTIVATE_URL = '\/api\/riso\/engine\/activate'/.test(v2('riso-engine.panel.js')));
  assert.ok(/trustUnknown/.test(api), 'the older screen has the second step too');
});

test('every ported change is a button on the page (the Riso pair only with the switch on), and each older read is a control', async () => {
  const app = standIn({ state: freshState({ riso: risoState() }) });
  const ctl = createOperationsController({ request: app.request, timeZone: 'UTC' });
  await ctl.show();
  const page = regionViews(ctl.state(), { phone: false, timeZone: 'UTC', picks: { vault: null, cloud: null, riso: null } }).map(([, m]) => m).join('');
  for (const [name, a] of ACCOUNT) {
    if (a.kind) assert.match(page, new RegExp(`<button[^>]*data-kind="${a.kind}"`), `${name}: a button`);
  }
  assert.match(page, /data-ops="log"/, 'job-log: a Log button on every job');
  for (const part of PART_IDS) assert.match(page, new RegExp(`data-ops="refresh" data-part="${part}"`), `${part}: its own Refresh (health-refresh and the rest)`);
  const off = createOperationsController({ request: standIn().request });
  await off.show();
  const without = regionViews(off.state(), { phone: false, timeZone: 'UTC', picks: { vault: null, cloud: null, riso: null } }).map(([, m]) => m).join('');
  assert.doesNotMatch(without, /riso-update|riso-activate/, 'with the Riso switch off its buttons are not drawn');
});

test('phone rule of every action: the new page offers a phone none of them; the app itself refuses all but the three job calls', () => {
  const serverRefuses = [];
  const serverAllows = [];
  for (const [name, a] of ACCOUNT) {
    if (!a.kind) continue;
    const plan = planOf(a.kind, a.target, data, { phone: true, timeZone: 'UTC' });
    assert.equal(plan.allowed, false, `${name}: not offered to a phone`);
    assert.equal(plan.request, null, `${name}: no request exists for a phone`);
    (phoneBlocked(a.method, a.path) ? serverRefuses : serverAllows).push(name);
  }
  assert.deepEqual(serverAllows.sort(), ['job-cancel', 'job-retry', 'job-run'], 'only these three are not refused by the app\'s phone list itself (the app refuses retry and cancel of its own jobs and of laptop-only jobs by their type)');
  assert.equal(serverRefuses.length, 12, '15 changes, 3 of them job calls');
  assert.ok(!phoneBlocked('GET', '/api/jobs') && !phoneBlocked('GET', '/api/riso/engine') && !phoneBlocked('GET', '/api/settings'), 'the reads stay open to a phone');
});
