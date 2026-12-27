// App v5 (UI3 Settings slice C3): Settings > Operations, the pure side. What this proves: a damaged answer is "not known" (null), never "ok" and never zero; a
// damaged row is left out and counted; a name, a file and an error are cut, cleaned and shown without folders or links; a card name from a link is
// looked up in a fixed list; an action exists only for what the app last reported and only in a state that suits it; a phone's plan has no request; the
// second step of a restore from an unknown copy exists only after the app asked for it; the words of an error come from its code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJobs, readJobDetail, readDoctor, readPulse, readCosts, readCloud, readBatches, readFlows, readLogs, readOpsParts, readRisoGate, readRisoEngine, readTakeSpace, packOf, typedPackOf, canRetry, canCancel, jobIdOf, ROLE_KEYS } from '../public/v5/features/settings/ops.read.model.js';
import { planOf, partOf, partOfKind, kindOf, PART_IDS, RUNNABLE, ACTION_KINDS, backupSummary, pruneSummary, testOutcome, stagedOutcome, followWords, stampIso, risoMadeOutcome, risoActivatedOutcome, missWords } from '../public/v5/features/settings/ops.model.js';
import { clip, baseName, sizeText, usd, whenText, countOf, plainProblem, plainLine } from '../public/v5/features/settings/ops.text.model.js';
import { operations as S } from '../public/v5/strings/en.operations.js';
import { freshState, risoState, NAME_A, NAME_B, STAMP_A, STAMP_B, HOSTILE } from './v5-ops-fixtures.mjs';

const state = freshState();
const jobs = readJobs(state.jobs);
const ops = readOpsParts({ backups: state.backups, vault: state.vault, lastBackup: state.lastBackup, lastSchedulerTick: state.lastTick, sleepGaps: state.sleepGaps });
const cloud = readCloud({ budgetMinutes: 1800, reserveMinutes: 120, cloudOn: true, chosen: state.cloud.chosen, accounts: [{ slot: 1, configured: true, owner: 'fake-user-one', roles: ['render'], minutes: 600 }, { slot: 2, configured: true, owner: 'fake-user-two', roles: ['clips'], minutes: 1700 }, { slot: 3, configured: false, owner: null, roles: [], minutes: 0 }] });
const riso = { enabled: true, engine: readRisoEngine({ activeSha: 'a1b2c3d4e5f6', createdAt: '2026-12-18T09:00:00.000Z', fileCount: 42, scratchConfigured: true }) };
const takes = readTakeSpace({ runs: [{ runId: 'rvr_old1', sizeMB: 12.4, inUse: false }, { runId: 'rvr_used', sizeMB: 9, inUse: true }, { runId: '../x', sizeMB: 9, inUse: false }, { runId: 'rvr_empty', sizeMB: 0, inUse: false }] });
const data = { jobs, backups: ops.backups, vault: ops.vault, cloud, riso: { ...riso, takes } };

test('text helpers: control characters and long runs are cleaned, a file name loses its folders, numbers that are not reported stay null', () => {
  assert.equal(clip('a\u0000b\n  c'), 'a b c');
  assert.equal(clip(5), '');
  assert.ok(clip('x'.repeat(500), 40).length <= 40);
  assert.equal(baseName('C:\\Users\\someone\\data\\backup-1.tar.gz'), 'backup-1.tar.gz');
  assert.equal(baseName('/home/x/y/out.mp4'), 'out.mp4');
  assert.equal(baseName('..'), '');
  assert.equal(baseName({}), '');
  assert.equal(sizeText(1_500_000), '1.5 MB');
  assert.equal(sizeText(2_340_000_000), '2.34 GB');
  assert.equal(sizeText(undefined), null, 'no size is not 0 MB');
  assert.equal(sizeText('12'), null);
  assert.equal(usd(undefined), null);
  assert.equal(usd(0), '$0.00', 'a real zero is shown as zero');
  assert.equal(countOf(-1), null);
  assert.equal(countOf(1.5), null);
  assert.equal(whenText('not a date'), '');
  assert.equal(whenText('2026-12-20T10:30:00Z', 'UTC'), '20 Dec, 10:30 am');
  assert.doesNotMatch(plainProblem('Failed to read C:\\Users\\someone\\secret\\file.txt'), /Users|someone|secret/);
});

test('jobs: phase, last change, artifact name; a damaged answer is null; a damaged row is left out and counted; an odd id is never used', () => {
  assert.equal(readJobs(null), null);
  assert.equal(readJobs({ rows: [] }), null);
  assert.equal(jobs.rows.length, 4);
  const done = jobs.rows.find((r) => r.id === 'job_done1');
  assert.equal(done.phase, 'succeeded');
  assert.equal(done.artifact, NAME_A, 'the file name only, never its folder');
  assert.equal(done.changed, '2026-12-20T02:00:00.000Z');
  assert.equal(jobs.counts.running, 1);
  assert.equal(jobs.counts.waiting, 1);
  assert.equal(jobs.counts.failed, 1);
  const got = readJobs([{ id: 'ok1', type: 'a.b', status: 'weird' }, { id: '../../etc', type: 'x.y', status: 'failed' }, null, 5, { type: '' }, { id: 'q"><b>', type: 'z', status: 'queued' }]);
  assert.equal(got.rows.length, 3);
  assert.equal(got.unreadable, 3);
  assert.equal(got.rows[0].phase, 'unknown', 'a phase the app does not use is "not known"');
  assert.equal(got.rows[1].id, null, 'a path-like id is shown but never put in a request');
  assert.equal(got.rows[2].id, null);
  assert.equal(readJobs([{ type: 'a', status: 'queued', attempts: 'many' }]).rows[0].tries.done, null, 'a missing number is not zero');
  assert.equal(jobIdOf('job_1'), 'job_1');
  for (const odd of ['', 'a/b', 'a b', 'x'.repeat(81), 5, null, '__proto__/x', '%2e%2e']) assert.equal(jobIdOf(odd), null, JSON.stringify(odd));
});

test('jobs: a hostile name stays plain text (the view escapes it) and is cut; a hostile artifact name loses its folder', () => {
  const got = readJobs([{ id: 'j1', type: HOSTILE + 'x'.repeat(200), status: 'succeeded', result: { file: `/tmp/${HOSTILE}.tar.gz` } }]);
  assert.ok(got.rows[0].type.length <= 60);
  assert.ok(got.rows[0].artifact.length <= 80);
  assert.doesNotMatch(got.rows[0].artifact, /\/tmp/);
});

test('job actions fit the state: retry for failed, paused or cancelled (never a posting job); cancel for waiting, paused or failed', () => {
  const by = (id) => jobs.rows.find((r) => r.id === id);
  assert.equal(canRetry(by('job_fail1')), true);
  assert.equal(canRetry(by('job_done1')), false);
  assert.equal(canRetry(by('job_run1')), false);
  assert.equal(canCancel(by('job_wait1')), true);
  assert.equal(canCancel(by('job_fail1')), true);
  assert.equal(canCancel(by('job_run1')), false);
  assert.equal(canCancel(by('job_done1')), false);
  assert.equal(canRetry({ id: 'p', type: 'publish.post.x', phase: 'failed' }), false, 'a posting job is never retried from here');
  assert.equal(canRetry({ id: null, type: 'a', phase: 'failed' }), false, 'no id, no request');
});

test('a job log keeps the newest 50 events, in plain words, with no path', () => {
  const events = Array.from({ length: 70 }, (_, i) => ({ at: '2026-12-21T10:00:00Z', level: i === 69 ? 'error' : 'info', message: i === 69 ? 'Could not open C:\\fake-folder\\x.txt' : `step ${i}` }));
  const got = readJobDetail({ job: { type: 'a.b', status: 'running', result: null }, events });
  assert.equal(got.events.length, 50);
  assert.equal(got.events.at(-1).level, 'error');
  assert.doesNotMatch(got.events.at(-1).text, /fake-folder/);
  assert.equal(readJobDetail({ events: [] }), null);
  assert.equal(readJobDetail(null), null);
});

test('health: only green, amber and red are statuses; anything else is "not known"; a damaged check is null', () => {
  assert.equal(readDoctor({ sources: 'no' }), null);
  assert.equal(readDoctor(null), null);
  const got = readDoctor({ sources: [{ label: 'A', status: 'green' }, { label: 'B', status: 'amber', detail: 'x' }, { label: 'C', status: 'red' }, { label: 'D', status: 'fine' }, { label: 'E', status: '__proto__' }, { status: 'green' }] });
  assert.deepEqual(got.rows.map((r) => r.status), ['green', 'amber', 'red', 'unknown', 'unknown']);
  assert.deepEqual(got.counts, { good: 1, check: 1, problem: 1, unknown: 2 });
  assert.equal(got.unreadable, 1);
  assert.equal(readPulse({ types24h: 1 }), null);
  const pulse = readPulse({ types24h: [{ type: 'a', total: 0, succeeded: 0, failed: 0 }, { type: 'b', total: 4, succeeded: 3, failed: 1 }], types7d: [], errorGroups: [{ type: 'b', last_error: 'timed out', count: 1 }] });
  assert.equal(pulse.day[0].rate, null, 'a job that did not run has no rate');
  assert.equal(pulse.day[1].rate, 25);
});

test('costs: numbers as reported; a missing number is null, a real zero stays zero; a damaged answer is null', () => {
  assert.equal(readCosts('x'), null);
  assert.equal(readCosts(null), null);
  const got = readCosts({ day: '2026-12-22', today: 0, thisMonth: undefined, limits: { dailyUsd: 2 }, recent: [{ provider: 'p', operation: 'o', estimated_usd: 0.1, actual_usd: null }, 'bad'] });
  assert.equal(got.today, 0);
  assert.equal(got.month, null);
  assert.equal(got.limits.daily, 2);
  assert.equal(got.limits.monthly, null);
  assert.equal(got.recent.length, 1);
  assert.equal(got.recent[0].actual, null);
});

test('cloud accounts: three slots, owners as text, hours from minutes, nearly used from the budget; the state of cloud work may be unknown', () => {
  assert.equal(readCloud({ accounts: 'x' }), null);
  assert.equal(cloud.accounts.length, 3);
  assert.equal(cloud.budgetHours, 30);
  assert.equal(cloud.accounts[1].nearly, true);
  assert.equal(cloud.accounts[0].nearly, false);
  assert.equal(cloud.accounts[2].hours, 0);
  assert.deepEqual(ROLE_KEYS, ['render', 'transcribe', 'clips', 'voice']);
  assert.equal(readCloud({ accounts: [{ slot: 9, configured: true }, { slot: 1 }] }).accounts.length, 1, 'a slot that does not exist is left out');
  assert.equal(readCloud({ accounts: [], cloudOn: 'yes' }).cloudOn, null, 'a state that is not true or false is unknown');
  const unknownHours = readCloud({ accounts: [{ slot: 1, configured: true, owner: 'u' }] });
  assert.equal(unknownHours.accounts[0].hours, null, 'no minutes reported is not zero hours');
  assert.equal(readBatches({ batches: 'x' }), null);
  assert.equal(readBatches({ active: true, batches: [{ created_at: '2026-12-21T04:00:00Z', status: 'done', sent: ['a'], bytes: 5_242_880 }] }).rows[0].megabytes, 5);
});

test('data and logs: flows and lines are cleaned; a link in a log line becomes [link]; a damaged answer is null', () => {
  assert.equal(readFlows({ flows: 'x' }), null);
  assert.equal(readLogs({ a: 1 }), null);
  const flows = readFlows({ flows: [{ name: 'A flow', direction: 'upload', hosts: ['example.test', '', 5], sends: 'Text', cost: 'Free', active: 'yes' }, { name: '' }] });
  assert.equal(flows.rows.length, 1);
  assert.deepEqual(flows.rows[0].hosts, ['example.test']);
  assert.equal(flows.rows[0].active, null, 'a state that is not true or false is unknown');
  const logs = readLogs([{ ts: '2026-12-22T07:00:00Z', level: 'warn', msg: 'see https://example.test/secret?token=abc' }, { level: 'weird', msg: 5 }, 7]);
  assert.match(logs.rows[0].text, /\[link\]/);
  assert.doesNotMatch(logs.rows[0].text, /token=abc/);
  assert.equal(logs.rows[1].level, 'info');
  assert.equal(logs.unreadable, 1);
});

test('the state of the app: a backup file name that does not look like one is left out and counted, a stamp that does not look like one is dropped', () => {
  assert.equal(readOpsParts(null), null);
  assert.equal(readOpsParts('x'), null);
  assert.equal(ops.backups.rows.length, 2);
  assert.equal(ops.backups.rows[0].name, NAME_B, 'newest first');
  assert.equal(ops.backups.rows[1].databaseOnly, false);
  const bad = readOpsParts({ backups: [{ name: '../backup-1.tar.gz', size: 1 }, { name: 'backup-x.tar.gz.exe' }, { name: `backup-${HOSTILE}.tar.gz` }, { name: NAME_A, size: 5 }], vault: { configured: true, reachable: true, stamps: [STAMP_A, '../x', 'a"b', 5], count: 1 } });
  assert.equal(bad.backups.rows.length, 1);
  assert.equal(bad.backups.unreadable, 3);
  assert.deepEqual(bad.vault.stamps, [STAMP_A]);
  assert.equal(readOpsParts({}).backups, null, 'a list the app did not give is not an empty list');
  assert.equal(readOpsParts({ backups: [] }).vault, null, 'a missing backup folder state is unknown');
  assert.equal(ops.system.asleep, 1);
  assert.equal(readOpsParts({ lastBackup: { ok: 'yes' } }).backups, null);
  assert.equal(readOpsParts({ backups: [], lastBackup: { ok: 'yes' } }).backups.last, null, 'a last backup that does not say true or false is not read');
  assert.equal(ops.backups.last.ok, true);
});

test('a card named by a link is looked up in a fixed list: anything else selects nothing', () => {
  for (const id of PART_IDS) assert.equal(partOf(id), id);
  assert.deepEqual([...PART_IDS], ['jobs', 'system', 'scripts', 'week', 'links', 'backups', 'run', 'cleanup', 'takes', 'riso', 'health', 'vault', 'costs', 'cloud', 'data']);
  for (const odd of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '../x', '%2e%2e', 'a'.repeat(5000), '', 'Jobs', ['jobs'], null, undefined, 3, {}]) assert.equal(partOf(odd), null, String(odd));
  for (const odd of ['__proto__', 'constructor', 'x']) assert.equal(partOfKind(odd), null);
  assert.equal(partOfKind('prune'), 'cleanup');
});

test('errors read as their code: laptop, stale, offline, missing, untrusted, refused, other', () => {
  assert.equal(kindOf({ code: 'laptop_only', status: 403 }), 'laptop');
  assert.equal(kindOf({ code: 'local_only' }), 'laptop');
  assert.equal(kindOf({ code: 'csrf' }), 'stale');
  assert.equal(kindOf({ code: 'bad_origin' }), 'stale');
  assert.equal(kindOf({ code: 'offline' }), 'offline');
  assert.equal(kindOf({ code: 'timeout' }), 'offline');
  assert.equal(kindOf({ code: 'not_found', status: 404 }), 'missing');
  assert.equal(kindOf({ status: 404 }), 'missing');
  assert.equal(kindOf({ code: 'untrusted_snapshot', status: 409 }), 'untrusted');
  assert.equal(kindOf({ code: 'invalid', status: 400 }), 'refused');
  assert.equal(kindOf({ status: 500 }), 'other');
  assert.equal(kindOf(null), 'other');
  assert.equal(kindOf(undefined), 'other');
});

test('every action has a plan with what it touches and what happens, and a request that is fixed (nothing from the screen is put in an address)', () => {
  const ask = (kind, target, extra = {}) => planOf(kind, target, data, { phone: false, timeZone: 'UTC', ...extra });
  const plans = {
    run: ask('job-run', 'research.run'), retry: ask('job-retry', 'job_fail1'), cancel: ask('job-cancel', 'job_wait1'), now: ask('backup-now'),
    verify: ask('backup-verify', NAME_A), restore: ask('backup-restore', NAME_A), del: ask('backup-delete', NAME_A),
    vverify: ask('vault-verify', STAMP_A), vrestore: ask('vault-restore', STAMP_A), vtrust: ask('vault-trust', STAMP_A, { trustFor: STAMP_A }), prune: ask('prune'),
    check: ask('cloud-check'), conn: ask('cloud-conn'), roles: ask('cloud-roles', { render: '2', transcribe: 1, clips: '2', voice: 3 }),
    rupdate: ask('riso-update'), ractivate: ask('riso-activate', 'FEDCBA987654'), rfree: ask('riso-free-takes'),
  };
  assert.equal(Object.keys(plans).length, ACTION_KINDS.length, 'every kind of action is covered');
  for (const [name, plan] of Object.entries(plans)) {
    assert.ok(plan, name);
    assert.equal(plan.allowed, true, name);
    assert.ok(plan.title && plan.scope && plan.effect && plan.confirmLabel && plan.cancelLabel, `${name}: title, scope, effect, both labels`);
    assert.ok(plan.request, name);
    assert.ok(Object.isFrozen(plan), name);
  }
  assert.deepEqual(plans.rfree.request, { method: 'POST', path: '/api/riso/takes/free', body: { runIds: ['rvr_old1'] } }, 'only runs no reel uses, with takes to delete');
  assert.deepEqual(plans.run.request, { method: 'POST', path: '/api/jobs/run/research.run' });
  assert.deepEqual(plans.retry.request, { method: 'POST', path: '/api/jobs/job_fail1/retry' });
  assert.deepEqual(plans.cancel.request, { method: 'POST', path: '/api/jobs/job_wait1/cancel' });
  assert.deepEqual(plans.now.request, { method: 'POST', path: '/api/ops/backup' });
  assert.deepEqual(plans.verify.request, { method: 'POST', path: '/api/ops/backup/verify', body: { name: NAME_A } });
  assert.deepEqual(plans.restore.request, { method: 'POST', path: '/api/ops/restore', body: { name: NAME_A } });
  assert.deepEqual(plans.del.request, { method: 'POST', path: '/api/ops/backup/delete', body: { name: NAME_A } });
  assert.deepEqual(plans.vverify.request, { method: 'POST', path: '/api/ops/backup/vault/verify', body: { stamp: STAMP_A } });
  assert.deepEqual(plans.vrestore.request, { method: 'POST', path: '/api/ops/backup/vault/restore', body: { stamp: STAMP_A } }, 'no trustUnknown on the first ask');
  assert.deepEqual(plans.vtrust.request, { method: 'POST', path: '/api/ops/backup/vault/restore', body: { stamp: STAMP_A, trustUnknown: true } });
  assert.deepEqual(plans.prune.request, { method: 'POST', path: '/api/jobs/run/ops.prune' });
  assert.deepEqual(plans.check.request, { method: 'POST', path: '/api/cloud/accounts/check' });
  assert.deepEqual(plans.conn.request, { method: 'POST', path: '/api/cloud/check', body: {} });
  assert.deepEqual(plans.roles.request, { method: 'PUT', path: '/api/settings', body: { cloud: { accounts: { render: 2, transcribe: 1, clips: 2, voice: 3 } } } });
  assert.deepEqual(plans.rupdate.request, { method: 'POST', path: '/api/riso/engine/update' });
  assert.deepEqual(plans.ractivate.request, { method: 'POST', path: '/api/riso/engine/activate', body: { sha: 'fedcba987654' } }, 'a typed name is made lower case; the request is the pack name only');
  assert.match(plans.restore.scope, /20 Dec, 2:00 am/);
  assert.match(plans.restore.scope, /With recordings/);
  assert.match(plans.restore.scope, /12\.0 MB/);
  assert.match(plans.restore.effect, /next time the app starts/);
  assert.match(plans.restore.effect, /pre-restore/);
  assert.match(plans.del.effect, /cannot be undone/);
  assert.match(plans.prune.effect, /cannot be undone/);
  assert.match(plans.retry.scope, /3 of 3 times/);
});

test('a delete of a backup that holds recordings warns when the backup folder has no copy; with a copy it does not', () => {
  const noCopy = { ...data, vault: { ...ops.vault, newest: null } };
  assert.match(planOf('backup-delete', NAME_A, noCopy, {}).effect, new RegExp(S.backups.deleteWarn));
  assert.doesNotMatch(planOf('backup-delete', NAME_A, data, {}).effect, new RegExp(S.backups.deleteWarn));
  assert.doesNotMatch(planOf('backup-delete', NAME_B, noCopy, {}).effect, new RegExp(S.backups.deleteWarn), 'a database-only backup holds no recordings');
});

test('an action that does not fit what the app reported has no plan: wrong state, not on the list, unknown kind', () => {
  const none = (kind, target, extra = {}) => assert.equal(planOf(kind, target, data, extra), null, `${kind} ${JSON.stringify(target)}`);
  none('job-retry', 'job_done1');
  none('job-retry', 'job_run1');
  none('job-retry', 'nope');
  none('job-cancel', 'job_run1');
  none('job-cancel', 'job_done1');
  none('job-run', 'content.render');
  none('job-run', '../../x');
  none('job-run', 'ops.prune');
  none('backup-verify', 'backup-nope.tar.gz');
  none('backup-restore', '../backup-1.tar.gz');
  none('backup-delete', undefined);
  none('vault-verify', '2000-01-01T00-00-00-000Z');
  none('vault-restore', '..');
  none('vault-trust', STAMP_A);
  none('vault-trust', STAMP_A, { trustFor: STAMP_B });
  for (const kind of ['__proto__', 'constructor', 'toString', 'delete-everything', '', null, 5, {}]) assert.equal(planOf(kind, 'x', data, {}), null, String(kind));
  assert.equal(planOf('backup-verify', NAME_A, {}, {}), null, 'nothing read yet: nothing to act on');
  assert.equal(planOf('job-retry', 'job_fail1', { jobs: null }, {}), null);
});

test('roles: all four jobs, each an account the app listed; anything else has no plan', () => {
  const picks = { render: 1, transcribe: 2, clips: 2, voice: 3 };
  assert.ok(planOf('cloud-roles', picks, data, {}));
  for (const bad of [{ ...picks, voice: 4 }, { ...picks, voice: 0 }, { ...picks, voice: '1; drop' }, { render: 1 }, null, 'x', [1, 2, 3, 4], { ...picks, voice: undefined }, { ...picks, voice: '__proto__' }]) assert.equal(planOf('cloud-roles', bad, data, {}), null, JSON.stringify(bad));
  assert.equal(planOf('cloud-roles', picks, { ...data, cloud: readCloud({ accounts: [{ slot: 1, configured: true }] }) }, {}), null, 'an account the app did not list is refused');
  const extra = planOf('cloud-roles', { ...picks, admin: true }, data, {});
  assert.deepEqual(Object.keys(extra.request.body.cloud.accounts), ROLE_KEYS, 'only the four jobs are ever sent');
});

test('a phone is allowed nothing: every plan is not allowed and carries no request', () => {
  for (const [kind, target] of [['job-run', 'research.run'], ['job-retry', 'job_fail1'], ['job-cancel', 'job_wait1'], ['backup-now'], ['backup-verify', NAME_A], ['backup-restore', NAME_A], ['backup-delete', NAME_A], ['vault-verify', STAMP_A], ['vault-restore', STAMP_A], ['prune'], ['cloud-check'], ['cloud-conn'], ['cloud-roles', { render: 1, transcribe: 1, clips: 1, voice: 1 }]]) {
    const plan = planOf(kind, target, data, { phone: true });
    assert.ok(plan, kind);
    assert.equal(plan.allowed, false, kind);
    assert.equal(plan.request, null, kind);
    assert.equal(plan.reason, S.laptopOnly, kind);
  }
  assert.equal(planOf('vault-trust', STAMP_A, data, { phone: true, trustFor: STAMP_A }).request, null);
});

test('what a finished backup or clean-up says comes from the job read back, with only known counts', () => {
  assert.equal(backupSummary({ size: 12_000_000 }), 'Backup written (12.0 MB).');
  assert.equal(backupSummary({ size: 3_000_000, databaseOnly: true }), 'Backup written (3.0 MB, without recordings).');
  assert.equal(backupSummary({}), 'Backup written.');
  assert.equal(backupSummary(null), 'Backup written.');
  assert.match(backupSummary({ size: 1_000_000, vault: { newUploads: 2, uploads: 9 } }), /2 new files copied, 9 in all/);
  assert.match(backupSummary({ size: 1_000_000, vault: { newUploads: 1, uploads: 9 } }), /1 new file copied/);
  assert.match(backupSummary({ size: 1_000_000, vaultError: 'x at C:\\secret' }), /copy to the backup folder failed/);
  assert.doesNotMatch(backupSummary({ size: 1, vaultError: 'x at C:\\secret' }), /secret/);
  assert.equal(pruneSummary({ jobEvents: 4, aiCache: 0, logs: 2, evil: 99, exports: 'x' }), 'Removed: job logs: 4, log files: 2.');
  assert.equal(pruneSummary({}), S.cleanup.nothing);
  assert.equal(pruneSummary({ jobEvents: -1 }), S.cleanup.nothing);
  assert.equal(followWords('backups', null), null);
  assert.equal(followWords('backups', { phase: 'running' }).text, 'The new backup is running.');
  assert.equal(followWords('backups', { phase: 'queued' }).text, 'The new backup is waiting.');
  assert.equal(followWords('backups', { phase: 'succeeded', result: { size: 1_000_000 } }).tone, 'ok');
  assert.match(followWords('backups', { phase: 'failed', problem: 'The disk is full.' }).text, /The disk is full/);
  assert.equal(followWords('cleanup', { phase: 'failed', problem: '' }).tone, 'error');
  assert.equal(followWords('cleanup', { phase: 'succeeded', result: { jobEvents: 1 } }).text, 'Removed: job logs: 1.');
  assert.doesNotMatch(followWords('backups', { phase: 'running', result: { size: 5_000_000 } }).text, /written/, 'a job that is not done never reports a written size');
});

test('a test or a restore says "passed" or "ready" only when the app said so', () => {
  assert.equal(testOutcome({ ok: true, contentItems: 5, assets: 12 }, S.backups.said, 'assets').text, 'Test passed. 5 videos and 12 files can be restored.');
  assert.equal(testOutcome({ ok: true }, S.backups.said, 'assets').text, S.backups.said.testOkNoCount);
  assert.equal(testOutcome({ ok: false, problem: 'x at C:\\secret\\y' }, S.backups.said, 'assets').tone, 'error');
  assert.doesNotMatch(testOutcome({ ok: false, problem: 'x at C:\\secret\\y' }, S.backups.said, 'assets').text, /secret/);
  for (const odd of [{}, null, { ok: 'true' }, { ok: 1 }, 'ok', []]) assert.equal(testOutcome(odd, S.backups.said, 'assets').tone, 'info', JSON.stringify(odd));
  assert.equal(stagedOutcome({ staged: NAME_A }, S.backups.said).tone, 'ok');
  for (const odd of [{}, null, { staged: '' }, { staged: true }, 'x']) assert.equal(stagedOutcome(odd, S.backups.said).tone, 'info', JSON.stringify(odd));
  assert.equal(stampIso(STAMP_A), '2026-12-19T02:30:00.000Z');
});

test('the group has one name in the menu and a line about it; every card has a name', () => {
  for (const id of PART_IDS) assert.ok(S.parts[id], id);
  assert.equal(Object.keys(S.parts).length, PART_IDS.length);
  assert.ok(RUNNABLE.every((t) => S.jobs.names[t]), 'every job that can be started has a name');
});

test('the Riso engine pack card: the gate is "exactly true" and nothing else; a damaged answer is unknown', () => {
  assert.equal(readRisoGate({ settings: { risoReels: { enabled: true } } }), true);
  for (const off of [false, 'true', 1, 'yes', null, undefined, {}, [], 0]) assert.equal(readRisoGate({ settings: { risoReels: { enabled: off } } }), false, JSON.stringify(off));
  assert.equal(readRisoGate({ settings: {} }), false, 'no Riso setting at all is off');
  assert.equal(readRisoGate({ settings: { risoReels: 'on' } }), false);
  for (const damaged of [null, undefined, 'x', 5, [], {}, { settings: null }, { settings: 'x' }]) assert.equal(readRisoGate(damaged), null, JSON.stringify(damaged));
});

test('the engine pack answer is read as the older screen reads it; a strange pack name or a strange answer is "not known"', () => {
  assert.deepEqual({ ...readRisoEngine({ activeSha: 'a1b2c3d4e5f6', createdAt: '2026-12-18T09:00:00.000Z', fileCount: 42, scratchConfigured: true }) }, { activeSha: 'a1b2c3d4e5f6', createdAt: '2026-12-18T09:00:00.000Z', fileCount: 42, scratchConfigured: true });
  assert.deepEqual({ ...readRisoEngine({ activeSha: null, scratchConfigured: false }) }, { activeSha: null, createdAt: null, fileCount: null, scratchConfigured: false }, 'no pack is a real answer; a missing number is null, not 0');
  assert.equal(readRisoEngine({ activeSha: 'a1b2c3d4e5f6', scratchConfigured: 'yes' }).scratchConfigured, false, 'only a real true counts');
  for (const odd of ['A1B2C3D4E5F6', 'short', '../../etc/passwd', 'a1b2c3d4e5f6a', 5, {}, [], HOSTILE]) assert.equal(readRisoEngine({ activeSha: odd }), null, String(odd));
  for (const damaged of [null, undefined, 'x', 3, []]) assert.equal(readRisoEngine(damaged), null);
});

test('a pack name: 12 letters a to f and numbers; a typed one forgives spaces and capitals; nothing else passes', () => {
  assert.equal(packOf('a1b2c3d4e5f6'), 'a1b2c3d4e5f6');
  for (const odd of ['A1B2C3D4E5F6', ' a1b2c3d4e5f6', 'a1b2c3d4e5f', 'a1b2c3d4e5f6a', 'g1b2c3d4e5f6', '', null, undefined, 12, {}, ['a1b2c3d4e5f6']]) assert.equal(packOf(odd), null, String(odd));
  assert.equal(typedPackOf('  A1B2C3D4E5F6 '), 'a1b2c3d4e5f6');
  for (const odd of ['a1b2c3d4e5f', 'zzzzzzzzzzzz', '../../x', '__proto__', HOSTILE, 'a1b2 c3d4e5f6', '', null, undefined, 5]) assert.equal(typedPackOf(odd), null, String(odd));
});

test('Riso plans exist only while the switch is exactly on and the app says its Riso folder is set up; a phone has none', () => {
  const on = { ...data };
  assert.ok(planOf('riso-update', undefined, on, {}));
  assert.ok(planOf('riso-activate', 'a1b2c3d4e5f6', on, {}));
  const off = { ...data, riso: { enabled: false, engine: null } };
  assert.equal(planOf('riso-update', undefined, off, {}), null);
  assert.equal(planOf('riso-activate', 'a1b2c3d4e5f6', off, {}), null);
  assert.equal(planOf('riso-update', undefined, { ...data, riso: null }, {}), null, 'never read = off');
  assert.equal(planOf('riso-update', undefined, { jobs, backups: ops.backups, vault: ops.vault, cloud }, {}), null, 'no reading at all = off');
  assert.equal(planOf('riso-update', undefined, { ...data, riso: { enabled: 'true', engine: riso.engine } }, {}), null, 'only a real true');
  const noFolder = { ...data, riso: { enabled: true, engine: readRisoEngine({ activeSha: null, scratchConfigured: false }) } };
  assert.equal(planOf('riso-update', undefined, noFolder, {}), null);
  assert.equal(planOf('riso-activate', 'a1b2c3d4e5f6', noFolder, {}), null);
  assert.equal(planOf('riso-activate', 'a1b2c3d4e5f', on, {}), null, 'a short name');
  assert.equal(planOf('riso-activate', HOSTILE, on, {}), null);
  assert.equal(planOf('riso-update', undefined, { ...data, riso: { enabled: true, engine: null } }, {}), null, 'an engine that could not be read');
  const phone = planOf('riso-update', undefined, on, { phone: true });
  assert.equal(phone.allowed, false);
  assert.equal(phone.request, null);
  assert.equal(planOf('riso-activate', 'a1b2c3d4e5f6', on, { phone: true }).request, null);
  assert.equal(partOfKind('riso-update'), 'riso');
  assert.equal(partOfKind('riso-activate'), 'riso');
  assert.equal(planOf('riso-update', undefined, on, {}).danger, false);
  assert.match(planOf('riso-update', undefined, on, {}).effect, /does not change until you activate/);
  assert.match(planOf('riso-activate', 'a1b2c3d4e5f6', on, {}).scope, /a1b2c3d4e5f6/);
});

test('what the Riso card says after a change comes from the answer and the engine read back', () => {
  const engine = (activeSha) => readRisoEngine({ activeSha, scratchConfigured: true });
  assert.equal(risoMadeOutcome({ sha12: 'fedcba987654' }, engine('a1b2c3d4e5f6')).text, 'A new pack was made: fedcba987654. It is not active until you activate it.');
  assert.match(risoMadeOutcome({ sha12: 'a1b2c3d4e5f6' }, engine('a1b2c3d4e5f6')).text, /have not changed/);
  for (const odd of [{}, null, { sha12: '../x' }, { sha12: HOSTILE }, { sha12: 5 }]) {
    const out = risoMadeOutcome(odd, engine(null));
    assert.equal(out.tone, 'info');
    assert.equal(out.text, S.riso.said.updatedUnknown);
  }
  assert.equal(risoActivatedOutcome('fedcba987654', engine('fedcba987654')).text, 'Pack fedcba987654 is now active.');
  assert.equal(risoActivatedOutcome('fedcba987654', engine('a1b2c3d4e5f6')).tone, 'info', 'the app accepted it but reports another pack: not "active"');
  assert.equal(risoActivatedOutcome('fedcba987654', null).tone, 'info');
  assert.equal(missWords('riso-activate', 'nope'), S.riso.badSha);
  assert.equal(missWords('riso-activate', 'a1b2c3d4e5f6'), S.said.notNow);
  assert.equal(missWords('job-retry', 'nope'), S.said.notNow);
  assert.ok(risoState().enabled);
});

// ---------- fix round: no hidden paid or cloud work, truthful words, real clean-up counts ----------
test('the jobs with a plain Run are exactly these five, and none of them reaches a paid AI or the Kaggle GPU on its own', () => {
  assert.deepEqual([...RUNNABLE], ['research.run', 'report.weekly', 'ops.backup', 'accounts.refresh', 'experiments.analyze']);
  assert.equal(planOf('job-run', 'planning.autodraft', data, {}), null, 'the auto-draft writes scripts and can make videos in the cloud: it has a card of its own, not a plain Run');
  const scripts = { days: 2, byItself: true, topics: [{ day: 'Sun 27 Dec', title: 'Made-up topic' }], waiting: 0, limit: 3, starts: 1 };
  const own = planOf('scripts-write', undefined, { ...data, scripts }, {});
  assert.equal(own.request.path, '/api/jobs/run/planning.autodraft');
  assert.match(own.scope, /1 script is written now/, 'its question says how many');
  assert.match(own.effect, /Kaggle GPU minutes/, 'and what a video that is made in the cloud uses');
  assert.equal(planOf('scripts-write', undefined, data, {}), null, 'without the numbers there is no question, so no start');
  for (const type of RUNNABLE) assert.ok(planOf('job-run', type, data, {}), type);
});

test('Try again is hidden for jobs that spend paid AI, use the Kaggle GPU or are asked for again elsewhere; Cancel is hidden where the app always refuses it', () => {
  const failed = (type) => ({ id: 'job_x1', type, phase: 'failed' });
  const hidden = ['cloud.dispatch', 'aiclips.dispatch', 'voice.dispatch', 'voice.poll', 'voice.collect', 'voice.transliterate', 'content.render', 'reels.render', 'engine.reels', 'shot.render', 'content.script',
    'fullai.next', 'content.storyboard', 'riso.file', 'riso.timeline', 'riso.render', 'riso.voice.dispatch', 'veo.submit', 'veo.poll', 'content.edit_propose', 'publish.post', 'publish.post.retry', 'imagepost.publish', 'community.send_reply'];
  for (const type of hidden) assert.equal(canRetry(failed(type)), false, `${type} is not retried from the list`);
  for (const type of ['research.run', 'report.weekly', 'ops.backup', 'ops.prune', 'accounts.refresh', 'experiments.analyze']) assert.equal(canRetry(failed(type)), true, type);
  for (const type of ['veo.submit', 'veo.poll', 'voice.dispatch', 'voice.poll']) assert.equal(canCancel({ id: 'job_x1', type, phase: 'queued' }), false, `${type} is stopped from its own screen`);
  assert.equal(canCancel({ id: 'job_x1', type: 'research.run', phase: 'queued' }), true);
  assert.equal(planOf('job-retry', 'job_cloud1', { ...data, jobs: readJobs([{ id: 'job_cloud1', type: 'cloud.dispatch', status: 'failed', attempts: 1, max_attempts: 3 }]) }, {}), null, 'and no plan exists for it');
});

test('a job id of "." or ".." is never used; an id with a colon is', () => {
  for (const odd of ['.', '..', '', '../x', 'a/b', 'x'.repeat(81), null, 5]) assert.equal(jobIdOf(odd), null, String(odd));
  for (const good of ['job_1', 'job:1', 'a.b', '...x']) assert.equal(jobIdOf(good), good, good);
});

test('a finished clean-up counts everything the app removes, so a real result never reads "nothing old enough"', () => {
  const real = { removedRenders: 7, freedMB: 900, dryRun: false, logs: 0, exports: 0, tmp: 3, jobEvents: 0, aiCache: 0, healthAlerts: 0, toolCalls: 0, catchUpOffers: 0, keywordDms: 0 };
  const text = pruneSummary(real);
  assert.notEqual(text, S.cleanup.nothing);
  assert.match(text, /working files of video makes: 7/);
  assert.match(text, /temporary files: 3/);
  assert.match(text, /900 MB/);
  assert.match(pruneSummary({ healthAlerts: 2, toolCalls: 4, catchUpOffers: 1, keywordDms: 5 }), /old health alerts: 2.*tool records: 4.*catch-up offers: 1.*keyword message records: 5/);
  assert.equal(pruneSummary({ removedRenders: 0, freedMB: 0, tmp: 0, jobEvents: 0 }), S.cleanup.nothing, 'all zeros really is nothing');
  assert.equal(pruneSummary({ freedMB: -5, tmp: 'x', logs: 1.5 }), S.cleanup.nothing, 'odd numbers are not counted');
  assert.equal(pruneSummary(null), S.cleanup.nothing);
});

test('the clean-up confirm names the Kaggle leftovers and the keyword message records', () => {
  const plan = planOf('prune', undefined, data, {});
  assert.match(plan.effect, /Kaggle/);
  assert.match(plan.effect, /keyword message/);
  assert.match(plan.effect, /cannot be undone/);
});

test('restore, delete, clean-up and the copy that is not this app\'s are danger confirms; the harmless ones are not', () => {
  const ask = (kind, target, extra = {}) => planOf(kind, target, data, { timeZone: 'UTC', ...extra });
  for (const plan of [ask('backup-restore', NAME_A), ask('backup-delete', NAME_A), ask('prune'), ask('vault-restore', STAMP_A), ask('vault-trust', STAMP_A, { trustFor: STAMP_A })]) assert.equal(plan.danger, true, plan.kind);
  for (const plan of [ask('backup-now'), ask('backup-verify', NAME_A), ask('vault-verify', STAMP_A), ask('cloud-check'), ask('cloud-conn'), ask('riso-update')]) assert.equal(plan.danger, false, plan.kind);
});

test('a problem text from the app never lets a token-like string through', () => {
  const tokens = [['sk', '-abcdefghijklmnopqrstuvwx1234'].join(''), ['gh', 'p_abcdefghijklmnopqrstuvwxyz0123456789'].join(''), ['AI', 'zaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q'].join(''), // built in pieces so the key scan does not see a key shape in the file
     'Bearer abc.def.ghi', 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', 'KGAT_0123456789abcdef0123456789abcdef'];
  for (const token of tokens) {
    for (const out of [plainProblem(`Failed with ${token} again`), plainLine(`Failed with ${token} again`)]) {
      assert.doesNotMatch(out, new RegExp(token.slice(0, 14).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), token);
      assert.match(out, /Failed with .*again/);
    }
  }
  assert.doesNotMatch(plainProblem('HTTP 429 too many requests'), /hidden/, 'an ordinary problem text is not touched by the token rule');
  assert.doesNotMatch(plainProblem('ConnectionRefusedErrorHandlerFactoryBean'), /hidden/, 'a long word with no digit is not a token');
});

test('"Not read" never claims that nothing changed (a change may have gone through before the read failed)', () => {
  assert.doesNotMatch(S.readFailed, /nothing (was )?changed/i);
  for (const text of [S.errors.unread, S.errors.offline, S.errors.other, S.errors.refused, S.errors.missing, S.errors.stale]) assert.doesNotMatch(text, /nothing (was )?changed/i);
});
