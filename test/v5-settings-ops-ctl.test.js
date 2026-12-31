// App v5 (UI3 Settings slice C3): what the Operations cards DO, run against a stand-in app (no browser, no network, no real backup, restore, folder or account).
// What this proves: opening only reads; Refresh and Try again only read; every change opens a confirm first and sends nothing until it is confirmed; a double
// press sends one request; after every change the state is read again and the card says what that reading shows; the second step of a restore from an unknown
// copy exists only after the app asked for it; a phone sends nothing; a failure never says "nothing changed" unless it is the app's own refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { operations as S } from '../public/v5/strings/en.operations.js';
import { standIn, freshState, risoState, refusal, NAME_A, NAME_B, STAMP_A } from './v5-ops-fixtures.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };
const lines = (calls) => calls.map(([m, p]) => `${m} ${p}`);
const lost = () => Object.assign(new Error('x'), { code: 'offline', status: 0 });

async function open(app, extra = {}) {
  const phoneNow = { value: extra.phone === true };
  const seen = { phone: 0 };
  const ctl = createOperationsController({ request: app.request, phone: () => phoneNow.value, onPhone: () => { seen.phone += 1; phoneNow.value = true; }, timeZone: 'UTC' });
  if (extra.read !== false) await ctl.show();
  return { ctl, seen, phoneNow };
}
const note = (ctl, part) => ctl.state().notes[part];
const confirmOf = (ctl) => ctl.state().confirm;
const withRiso = (over) => standIn({ state: freshState({ riso: risoState(over) }) });

test('opening only reads: every card is read once, nothing is sent, every state is ready', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  assert.deepEqual(app.posts(), []);
  const routines = ['GET /api/bundles', 'GET /api/calendar?', 'GET /api/content?state=approved', 'GET /api/content?state=scripted', 'GET /api/settings', 'GET /api/settings']; // the two cards he can start by hand (v5-ops-routines-ctl.test.js)
  assert.deepEqual(lines(app.calls).map((l) => l.replace(/from=.*/, '')).sort(), [...routines, 'GET /api/cloud/accounts', 'GET /api/cloud/batches', 'GET /api/costs', 'GET /api/dataflows', 'GET /api/films', 'GET /api/jobs', 'GET /api/logs', 'GET /api/ops', 'GET /api/ops/health', 'GET /api/ops/pulse', 'GET /api/settings'].sort());
  for (const id of ['scripts', 'week', 'jobs', 'health', 'costs', 'cloud', 'data', 'ops', 'riso', 'films']) assert.equal(ctl.state().src[id].status, 'ready', id);
  assert.equal(ctl.state().src.jobs.data.rows.length, 4);
  assert.equal(ctl.state().confirm, null);
});

test('before the answer a card says it is reading; a damaged answer is a failed read with Try again, never "ok"', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'GET /api/jobs': { answer: { rows: 'not a list' } }, 'GET /api/costs': { answer: 'x' }, 'GET /api/ops': { answer: 5 }, 'GET /api/cloud/accounts': { answer: { accounts: 'no' } }, 'GET /api/ops/health': { answer: {} }, 'GET /api/settings': { answer: 7 } } });
  const ctl = createOperationsController({ request: app.request });
  assert.equal(ctl.state().src.jobs.status, 'idle');
  const pending = ctl.show();
  assert.equal(ctl.state().src.jobs.status, 'loading');
  await pending;
  for (const id of ['jobs', 'costs', 'ops', 'cloud', 'health', 'riso']) {
    assert.equal(ctl.state().src[id].status, 'failed', id);
    assert.equal(ctl.state().src[id].data, null, `${id}: no old value is kept`);
    assert.equal(ctl.state().src[id].kind, 'unread', id);
  }
  assert.equal(ctl.state().src.data.status, 'ready', 'a card that read fine is not affected');
});

test('a read that the app refuses or loses is failed: stale needs Reload page, a lost connection can be tried again; nothing is kept', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'GET /api/costs': { throw: refusal('bad_origin', 403) }, 'GET /api/jobs': { throw: lost() } } });
  const { ctl } = await open(app);
  assert.equal(ctl.state().src.costs.kind, 'stale');
  assert.equal(ctl.state().src.jobs.kind, 'other');
  assert.equal(ctl.state().src.jobs.data, null);
  assert.deepEqual(app.posts(), []);
});

test('a secondary read may fail alone: the card shows what it has; both reads of the data card failing is a failed card', { timeout: 10000 }, async () => {
  const alone = standIn({ rules: { 'GET /api/ops/pulse': { throw: refusal('boom', 500) }, 'GET /api/cloud/batches': { throw: refusal('boom', 500) }, 'GET /api/logs': { throw: refusal('boom', 500) } } });
  const a = await open(alone);
  assert.equal(a.ctl.state().src.health.status, 'ready');
  assert.equal(a.ctl.state().src.health.data.pulse, null);
  assert.equal(a.ctl.state().src.cloud.data.batches, null);
  assert.equal(a.ctl.state().src.data.data.logs, null);
  assert.ok(a.ctl.state().src.data.data.flows);
  const both = standIn({ rules: { 'GET /api/dataflows': { throw: refusal('boom', 500) }, 'GET /api/logs': { throw: refusal('boom', 500) } } });
  assert.equal((await open(both)).ctl.state().src.data.status, 'failed');
});

test('Refresh and Try again only read: one card is read, nothing is sent', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  await ctl.refresh('jobs');
  assert.deepEqual(lines(app.calls), ['GET /api/jobs']);
  app.calls.length = 0;
  await ctl.refresh('backups');
  assert.deepEqual(lines(app.calls), ['GET /api/ops']);
  app.calls.length = 0;
  await ctl.refresh('health');
  assert.deepEqual(lines(app.calls).sort(), ['GET /api/ops/health', 'GET /api/ops/pulse']);
  await ctl.refresh('nope');
  await ctl.refresh('__proto__');
  assert.deepEqual(app.posts(), []);
});

test('a change opens a confirm that says what it touches and what happens; nothing is sent; Cancel closes it and sends nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-restore', NAME_A);
  const c = confirmOf(ctl);
  assert.equal(c.kind, 'backup-restore');
  assert.equal(c.part, 'backups');
  assert.match(c.words.scope, /20 Dec, 2:00 am/);
  assert.match(c.words.effect, /pre-restore/);
  assert.deepEqual(app.calls, []);
  ctl.cancelConfirm();
  assert.equal(confirmOf(ctl), null);
  await ctl.confirmYes();
  assert.deepEqual(app.calls, [], 'a closed question confirms nothing');
});

test('a double press of Confirm sends one request; the state is read again; the card says what that reading shows', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('job-retry', 'job_fail1');
  await Promise.all([ctl.confirmYes(), ctl.confirmYes()]);
  assert.deepEqual(lines(app.calls), ['POST /api/jobs/job_fail1/retry', 'GET /api/jobs']);
  assert.equal(note(ctl, 'jobs').tone, 'ok');
  assert.equal(note(ctl, 'jobs').text, 'The job is waiting now.');
  assert.equal(ctl.state().src.jobs.data.rows.find((r) => r.id === 'job_fail1').phase, 'queued');
  assert.equal(ctl.state().busy, null);
});

test('while a change is in flight, a second ask, Refresh and open do nothing (one request at a time)', { timeout: 10000 }, async () => {
  let release;
  const hold = new Promise((r) => { release = r; });
  const app = standIn({ rules: { 'POST /api/jobs/job_wait1/cancel': { hold } } });
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('job-cancel', 'job_wait1');
  const pending = ctl.confirmYes();
  await flush();
  assert.equal(ctl.state().busy.kind, 'job-cancel');
  ctl.ask('backup-now');
  await ctl.refresh('jobs');
  await ctl.show();
  assert.equal(confirmOf(ctl), null);
  assert.deepEqual(lines(app.calls), ['POST /api/jobs/job_wait1/cancel']);
  release();
  await pending;
  assert.equal(note(ctl, 'jobs').text, S.jobs.said.cancelled);
});

test('starting a job: one request, then the list is read again and the card says the phase it shows; a job the list does not show is not claimed', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('job-run', 'research.run');
  assert.match(confirmOf(ctl).words.title, /Start research now\?/);
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls), ['POST /api/jobs/run/research.run', 'GET /api/jobs']);
  assert.equal(note(ctl, 'run').text, 'Started. It is waiting now, and stands at the top of this page.');
  assert.equal(ctl.state().at.run, 'research.run', 'the answer stands under the row that was pressed');
  const unlisted = standIn({ rules: { 'GET /api/jobs': { answer: [] } } });
  const o = await open(unlisted);
  o.ctl.ask('job-run', 'report.weekly');
  await o.ctl.confirmYes();
  assert.equal(note(o.ctl, 'run').text, S.jobs.said.startedUnlisted);
});

test('cancel says "cancelled" only when the list shows it; a job that is not cancelled says its real phase', { timeout: 10000 }, async () => {
  const stays = standIn({ rules: { 'POST /api/jobs/job_wait1/cancel': { answer: { id: 'job_wait1' } } } });
  const a = await open(stays);
  a.ctl.ask('job-cancel', 'job_wait1');
  await a.ctl.confirmYes();
  assert.equal(note(a.ctl, 'jobs').tone, 'info');
  assert.equal(note(a.ctl, 'jobs').text, 'The job is waiting now, not cancelled.');
  const works = standIn();
  const b = await open(works);
  b.ctl.ask('job-cancel', 'job_wait1');
  await b.ctl.confirmYes();
  assert.equal(note(b.ctl, 'jobs').text, S.jobs.said.cancelled);
  assert.equal(confirmOf(b.ctl), null);
});

test('a wrong-state action opens nothing and sends nothing: the card says it cannot be done and reads again', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  for (const [kind, target] of [['job-retry', 'job_done1'], ['job-cancel', 'job_run1'], ['job-run', 'content.render'], ['backup-delete', 'backup-not-on-the-list.tar.gz'], ['vault-restore', '1999-01-01T00-00-00-000Z'], ['__proto__', 'x'], ['constructor', 'x']]) {
    ctl.ask(kind, target);
    await flush(); // each card reads its list again (one read at a time per list), then the next press is looked at
  }
  assert.equal(confirmOf(ctl), null);
  assert.deepEqual(app.posts(), []);
  assert.equal(note(ctl, 'jobs').text, S.said.notNow);
  assert.equal(note(ctl, 'backups').text, S.said.notNow);
  assert.equal(note(ctl, 'vault').text, S.said.notNow);
});

test('a confirm that no longer fits closes itself when the list is read again, and Confirm then sends nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  ctl.ask('job-retry', 'job_fail1');
  assert.ok(confirmOf(ctl));
  app.state.jobs.find((j) => j.id === 'job_fail1').status = 'succeeded'; // another screen retried it and it worked
  app.calls.length = 0;
  await ctl.refresh('jobs');
  assert.equal(confirmOf(ctl), null, 'the question is gone');
  assert.equal(note(ctl, 'jobs').text, S.said.notNow);
  await ctl.confirmYes();
  assert.deepEqual(app.posts(), []);
});

test('back up now: one request, the job is read back, and the card says its phase, not "written"; Refresh reads the job again and then says what it made', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-now');
  assert.match(confirmOf(ctl).words.effect, /some minutes/);
  await ctl.confirmYes();
  const id = ctl.state().follow.backups.id;
  assert.deepEqual(lines(app.calls), ['POST /api/ops/backup', 'GET /api/ops', 'GET /api/jobs', `GET /api/jobs/${id}`]);
  assert.equal(note(ctl, 'backups'), undefined, 'the line of its job says how it goes: it is not said twice');
  assert.equal(ctl.state().follow.backups.phase, 'queued');
  const job = app.state.jobs.find((j) => j.id === id);
  job.status = 'succeeded';
  job.result = { size: 12_000_000, file: 'C:\\fake-folder\\x\\backup-new.tar.gz' };
  app.calls.length = 0;
  await ctl.refresh('backups');
  assert.deepEqual(lines(app.calls).sort(), ['GET /api/ops', `GET /api/jobs/${id}`].sort());
  assert.equal(ctl.state().follow.backups.phase, 'succeeded');
  assert.equal(note(ctl, 'backups'), undefined, 'the old "started" line goes; the job line says what happened');
});

test('a backup that the app accepts but whose job cannot be read says so and never claims it was written', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'GET /api/jobs/job_new4': { throw: refusal('boom', 500) } } });
  const { ctl } = await open(app);
  ctl.ask('backup-now');
  await ctl.confirmYes();
  assert.equal(note(ctl, 'backups').text, S.backups.said.startedUnknown);
  assert.equal(ctl.state().follow.backups.phase, 'unknown');
});

test('test restore: passed only when the app says ok; a failed test is an error; a strange answer is "not known"', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-verify', NAME_A);
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls), ['POST /api/ops/backup/verify']);
  assert.equal(note(ctl, 'backups').text, 'Test passed. 5 videos and 12 files can be restored.');
  const failing = standIn({ rules: { 'POST /api/ops/backup/verify': { answer: { ok: false, problem: 'A missing upload at C:\\secret\\y' } } } });
  const f = await open(failing);
  f.ctl.ask('backup-verify', NAME_B);
  await f.ctl.confirmYes();
  assert.equal(note(f.ctl, 'backups').tone, 'error');
  assert.doesNotMatch(note(f.ctl, 'backups').text, /secret/);
  const odd = standIn({ rules: { 'POST /api/ops/backup/verify': { answer: { ok: 'true' } } } });
  const o = await open(odd);
  o.ctl.ask('backup-verify', NAME_A);
  await o.ctl.confirmYes();
  assert.equal(note(o.ctl, 'backups').tone, 'info');
  assert.equal(note(o.ctl, 'backups').text, S.backups.said.testUnknown);
});

test('restore: a confirm first, then one request; "ready" only when the app names what it prepared; a lost answer says it MAY have been prepared', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-restore', NAME_B);
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls), ['POST /api/ops/restore']);
  assert.deepEqual(app.calls[0][2], { name: NAME_B });
  assert.equal(note(ctl, 'backups').text, S.backups.said.staged);
  assert.doesNotMatch(note(ctl, 'backups').text, /scripts|stop\.ps1|C:/, 'the app\'s own note with its script names never comes through');
  const gone = standIn({ rules: { 'POST /api/ops/restore': { throw: lost() } } });
  const l = await open(gone);
  l.ctl.ask('backup-restore', NAME_A);
  await l.ctl.confirmYes();
  assert.equal(note(l.ctl, 'backups').text, S.backups.restoreMaybe);
  assert.doesNotMatch(note(l.ctl, 'backups').text, /nothing (was )?changed/i);
  const odd = standIn({ rules: { 'POST /api/ops/restore': { answer: {} } } });
  const o = await open(odd);
  o.ctl.ask('backup-restore', NAME_A);
  await o.ctl.confirmYes();
  assert.equal(note(o.ctl, 'backups').text, S.backups.said.stagedUnknown);
});

test('delete: "deleted" only when the list read back no longer has it; otherwise it says the backup is still listed', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-delete', NAME_A);
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls), ['POST /api/ops/backup/delete', 'GET /api/ops']);
  assert.equal(note(ctl, 'backups').text, S.backups.said.deleted);
  assert.equal(ctl.state().src.ops.data.backups.rows.length, 1);
  const stays = standIn({ rules: { 'POST /api/ops/backup/delete': { answer: { deleted: NAME_A } } } });
  const s = await open(stays);
  s.ctl.ask('backup-delete', NAME_A);
  await s.ctl.confirmYes();
  assert.equal(note(s.ctl, 'backups').text, S.backups.said.notDeleted);
});

test('the backup folder: the second explicit step exists only after the app says the copy is not its own, and "no" forgets it', { timeout: 10000 }, async () => {
  const app = standIn({ state: freshState({ untrusted: true }) });
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('vault-trust', STAMP_A);
  assert.equal(confirmOf(ctl), null, 'the second step is never asked for by a press');
  ctl.ask('vault-restore', STAMP_A);
  assert.equal(confirmOf(ctl).kind, 'vault-restore');
  await ctl.confirmYes();
  assert.deepEqual(app.posts().map(([m, p, b]) => [m, p, b]), [['POST', '/api/ops/backup/vault/restore', { stamp: STAMP_A }]], 'the first request never carries trustUnknown');
  assert.equal(confirmOf(ctl).kind, 'vault-trust', 'the app asked, so the second question is open');
  assert.match(confirmOf(ctl).words.title, /not made by this app/);
  assert.equal(ctl.state().busy, null);
  assert.equal(ctl.state().trustFor, STAMP_A);
  ctl.cancelConfirm();
  assert.equal(confirmOf(ctl), null);
  assert.equal(ctl.state().trustFor, null, 'a "no" forgets the app\'s question');
  await ctl.confirmYes();
  assert.equal(app.posts().length, 1, 'nothing more was sent');
  ctl.ask('vault-trust', STAMP_A);
  assert.equal(confirmOf(ctl), null, 'after a "no" the second step cannot be asked for directly either');
  ctl.ask('vault-restore', STAMP_A);
  await ctl.confirmYes();
  assert.equal(confirmOf(ctl).kind, 'vault-trust');
  await ctl.confirmYes();
  assert.deepEqual(app.posts().at(-1), ['POST', '/api/ops/backup/vault/restore', { stamp: STAMP_A, trustUnknown: true }]);
  assert.equal(app.posts().length, 3);
  assert.equal(note(ctl, 'vault').text, S.vault.said.staged);
  assert.equal(ctl.state().trustFor, null);
});

test('a copy the app trusts is restored with one confirm and a body without trustUnknown; a test of it passes only on ok', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('vault-verify', STAMP_A);
  await ctl.confirmYes();
  assert.equal(note(ctl, 'vault').text, 'Test passed. 5 videos and 3 files are intact.');
  ctl.ask('vault-restore', STAMP_A);
  await ctl.confirmYes();
  assert.deepEqual(app.posts().map(([, p, b]) => [p, b]), [['/api/ops/backup/vault/verify', { stamp: STAMP_A }], ['/api/ops/backup/vault/restore', { stamp: STAMP_A }]]);
  assert.equal(note(ctl, 'vault').text, S.vault.said.staged);
});

test('clean-up: a confirm that says what goes, one request, then the job is read back; the counts come only from a finished job', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('prune');
  assert.match(confirmOf(ctl).words.effect, /cannot be undone/);
  assert.deepEqual(app.calls, []);
  await ctl.confirmYes();
  const id = ctl.state().follow.cleanup.id;
  assert.deepEqual(lines(app.calls), ['POST /api/jobs/run/ops.prune', 'GET /api/jobs', `GET /api/jobs/${id}`]);
  assert.equal(note(ctl, 'cleanup'), undefined, 'the line of its job says how it goes');
  const job = app.state.jobs.find((j) => j.id === id);
  job.status = 'succeeded';
  job.result = { jobEvents: 7, logs: 2, evil: 5 };
  await ctl.refresh('cleanup');
  assert.equal(ctl.state().follow.cleanup.phase, 'succeeded');
  assert.equal(ctl.state().follow.cleanup.result.jobEvents, 7);
});

test('cloud accounts: the check (it contacts Kaggle, it only checks) asks first, reads the list again and says how many were named', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('cloud-check');
  assert.match(confirmOf(ctl).words.effect, /sent to Kaggle/);
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls).sort(), ['GET /api/cloud/accounts', 'GET /api/cloud/batches', 'POST /api/cloud/accounts/check'], 'one check, then the card is read again');
  assert.equal(note(ctl, 'cloud').text, 'The accounts were checked: 1 named, 1 with a problem. The list was read again.');
  const odd = standIn({ rules: { 'POST /api/cloud/accounts/check': { answer: {} } } });
  const o = await open(odd);
  o.ctl.ask('cloud-check');
  await o.ctl.confirmYes();
  assert.equal(note(o.ctl, 'cloud').text, S.cloud.said.checkedUnknown);
});

test('cloud accounts: saving which account does which job sends the four roles, reads back, and says "saved" only when the app reports them', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('cloud-roles', { render: '2', transcribe: '2', clips: '2', voice: '1' });
  assert.match(confirmOf(ctl).words.scope, /Making videos: Account 2/);
  await ctl.confirmYes();
  assert.deepEqual(app.posts(), [['PUT', '/api/settings', { cloud: { accounts: { render: 2, transcribe: 2, clips: 2, voice: 1 } } }]]);
  assert.equal(note(ctl, 'cloud').text, S.cloud.said.saved);
  assert.equal(ctl.state().src.cloud.data.cloud.chosen.render, 2);
  const stays = standIn({ rules: { 'PUT /api/settings': { answer: {} } } });
  const s = await open(stays);
  s.ctl.ask('cloud-roles', { render: 1, transcribe: 1, clips: 1, voice: 1 });
  await s.ctl.confirmYes();
  assert.equal(note(s.ctl, 'cloud').text, S.cloud.said.savedDifferent);
  s.ctl.ask('cloud-roles', { render: 1 });
  assert.equal(confirmOf(s.ctl), null, 'an incomplete pick sends nothing');
});

test('Kaggle connection: only a check (it asks first); the user name is data; an answer without a name says it did not name the account', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('cloud-conn');
  await ctl.confirmYes();
  assert.deepEqual(lines(app.calls), ['POST /api/cloud/check']);
  assert.equal(ctl.state().conn, 'Connected to Kaggle as fake-user-one.');
  const none = standIn({ rules: { 'POST /api/cloud/check': { answer: {} } } });
  const n = await open(none);
  n.ctl.ask('cloud-conn');
  await n.ctl.confirmYes();
  assert.equal(n.ctl.state().conn, S.cloud.connUnknown);
  assert.ok(!app.calls.some(([, p]) => /jobs\/run|dispatch|kernel|gpu|run/i.test(p)), 'the connection check starts no job and no run');
});

test('a phone is offered nothing: a press opens no confirm, sends nothing, and says "only on the laptop"', { timeout: 10000 }, async () => {
  const app = withRiso();
  const { ctl } = await open(app, { phone: true });
  app.calls.length = 0;
  const roles = { render: 1, transcribe: 1, clips: 1, voice: 1 };
  const asks = [['job-run', 'research.run'], ['job-retry', 'job_fail1'], ['job-cancel', 'job_wait1'], ['backup-now'], ['backup-verify', NAME_A], ['backup-restore', NAME_A], ['backup-delete', NAME_A],
    ['vault-verify', STAMP_A], ['vault-restore', STAMP_A], ['prune'], ['cloud-check'], ['cloud-conn'], ['cloud-roles', roles], ['riso-update'], ['riso-activate', 'fedcba987654']];
  for (const [kind, target] of asks) { ctl.ask(kind, target); assert.equal(confirmOf(ctl), null, kind); }
  await ctl.confirmYes();
  assert.deepEqual(app.calls, [], 'not one request');
  for (const part of ['jobs', 'backups', 'vault', 'cleanup', 'cloud', 'riso']) assert.equal(note(ctl, part).text, S.errors.laptop, part);
  await ctl.refresh('jobs');
  assert.deepEqual(lines(app.calls), ['GET /api/jobs'], 'a phone reads');
});

test('a page that thought it was a laptop and meets a phone: the confirm is refused at the press and nothing is sent', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl, phoneNow } = await open(app);
  app.calls.length = 0;
  ctl.ask('backup-delete', NAME_A);
  assert.ok(confirmOf(ctl));
  phoneNow.value = true;
  await ctl.confirmYes();
  assert.deepEqual(app.calls, []);
  assert.equal(confirmOf(ctl), null);
  assert.equal(note(ctl, 'backups').text, S.errors.laptop);
});

test('the app saying "laptop only" limits the page (onPhone) and reads again; its own words never come through', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'POST /api/ops/backup/delete': { throw: refusal('laptop_only', 403, 'Backups are laptop only: C:\\Users\\x\\secret') } } });
  const { ctl, seen } = await open(app);
  ctl.ask('backup-delete', NAME_A);
  await ctl.confirmYes();
  assert.equal(seen.phone, 1);
  assert.equal(note(ctl, 'backups').text, S.errors.laptop);
  assert.doesNotMatch(JSON.stringify(ctl.state().notes), /secret|Users/);
});

test('failures read from their code: stale needs Reload page; a lost answer claims nothing; a refusal reads again; none leaks the app\'s words', { timeout: 10000 }, async () => {
  const cases = [
    ['csrf', 403, 'stale', true, false], ['offline', 0, 'offline', false, true], ['timeout', 0, 'offline', false, true],
    ['not_found', 404, 'missing', false, false], ['invalid', 400, 'refused', false, false], ['boom', 500, 'other', false, true],
  ];
  for (const [code, status, kind, reload, retry] of cases) {
    const app = standIn({ rules: { 'POST /api/jobs/job_wait1/cancel': { throw: refusal(code, status, 'raw C:\\Users\\x\\token=abc') } } });
    const { ctl } = await open(app);
    ctl.ask('job-cancel', 'job_wait1');
    await ctl.confirmYes();
    const n = note(ctl, 'jobs');
    assert.equal(n.kind, kind, code);
    assert.equal(n.tone, 'error', code);
    assert.equal(n.reload, reload, code);
    assert.equal(n.retry, retry, code);
    assert.equal(n.text, S.errors[kind], code);
    assert.doesNotMatch(n.text, /secret|token|Users/, code);
    assert.doesNotMatch(n.text, /nothing (was )?changed/i, `${code}: no claim that nothing changed`);
    assert.deepEqual(lines(app.calls).slice(-2), ['POST /api/jobs/job_wait1/cancel', 'GET /api/jobs'], `${code}: the list is read again`);
    assert.equal(ctl.state().busy, null);
  }
});

test('a change that went through but cannot be read back says so, and Try again only reads', { timeout: 10000 }, async () => {
  const rules = {};
  const fine = standIn({ rules });
  const f = await open(fine);
  rules['GET /api/jobs'] = { answer: { rows: 'now damaged' } };
  f.ctl.ask('job-retry', 'job_fail1');
  await f.ctl.confirmYes();
  assert.equal(note(f.ctl, 'jobs').kind, 'unread');
  assert.equal(note(f.ctl, 'jobs').retry, true);
  assert.equal(f.ctl.state().src.jobs.status, 'failed');
  fine.calls.length = 0;
  await f.ctl.refresh('jobs');
  assert.deepEqual(lines(fine.calls), ['GET /api/jobs'], 'Try again reads and never sends the change again');
  assert.equal(note(f.ctl, 'jobs'), undefined);
});

test('the log of a job: read on request only, for a job on the list; closing it forgets it', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  app.calls.length = 0;
  await ctl.openLog('not-on-the-list');
  assert.deepEqual(app.calls, []);
  await ctl.openLog('job_fail1');
  assert.deepEqual(lines(app.calls), ['GET /api/jobs/job_fail1']);
  assert.equal(ctl.state().log.status, 'ready');
  assert.equal(ctl.state().log.events.length, 2);
  assert.doesNotMatch(JSON.stringify(ctl.state().log.events), /fake-folder/);
  ctl.closeLog();
  assert.equal(ctl.state().log, null);
  const bad = standIn({ rules: { 'GET /api/jobs/job_fail1': { throw: refusal('boom', 500) } } });
  const b = await open(bad);
  await b.ctl.openLog('job_fail1');
  assert.equal(b.ctl.state().log.status, 'failed');
});

test('a job with an odd id can be seen but never acted on or read', { timeout: 10000 }, async () => {
  const state = freshState();
  state.jobs.push({ id: '../../etc/passwd', type: 'a.b', status: 'failed', attempts: 1, max_attempts: 3 });
  const app = standIn({ state });
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('job-retry', '../../etc/passwd');
  ctl.ask('job-cancel', null);
  await ctl.openLog('../../etc/passwd');
  await ctl.openLog(null);
  assert.deepEqual(app.calls.filter(([m]) => m !== 'GET'), []);
  assert.deepEqual(app.calls.filter(([, p]) => /etc/.test(p)), []);
  assert.equal(confirmOf(ctl), null);
});

test('wipe closes a question that is open and sends nothing; a page that was left draws nothing and answers nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  ctl.ask('backup-delete', NAME_A);
  ctl.wipe();
  assert.equal(confirmOf(ctl), null);
  assert.deepEqual(app.posts(), []);
  let draws = 0;
  ctl.subscribe(() => { draws += 1; });
  ctl.destroy();
  await ctl.refresh('jobs');
  ctl.ask('backup-now');
  await ctl.confirmYes();
  assert.equal(draws, 0);
  assert.deepEqual(app.posts(), []);
});

test('a late answer is dropped: an older, slower read never overwrites a newer one', { timeout: 10000 }, async () => {
  let release;
  const hold = new Promise((r) => { release = r; });
  const app = standIn();
  let first = true;
  const request = async (m, p, b) => {
    if (m === 'GET' && p === '/api/costs' && first) { first = false; await hold; return { today: 99, thisMonth: 99, limits: {}, recent: [] }; }
    return app.request(m, p, b);
  };
  const ctl = createOperationsController({ request });
  const older = ctl.refresh('costs');
  await flush();
  await ctl.refresh('costs');
  assert.equal(ctl.state().src.costs.data.today, 0.5);
  release();
  await older;
  assert.equal(ctl.state().src.costs.data.today, 0.5, 'the older answer was dropped');
});

// ---------- the Riso engine pack card ----------
test('Riso, switch off (the owner turned it down): only the saved switch is read; the engine route is never called; there is nothing to do', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  assert.equal(ctl.state().src.riso.data.enabled, false);
  assert.equal(ctl.state().src.riso.data.engine, null);
  assert.ok(!app.calls.some(([, p]) => p.startsWith('/api/riso')), 'no Riso route was called');
  ctl.ask('riso-update');
  ctl.ask('riso-activate', 'a1b2c3d4e5f6');
  await flush();
  assert.equal(confirmOf(ctl), null);
  assert.deepEqual(app.posts(), []);
  await ctl.refresh('riso');
  assert.deepEqual(lines(app.calls).filter((l) => /riso/.test(l)), []);
});

test('Riso, switch not exactly true ("true", 1, an empty setting) counts as off, and a damaged or failed settings read is no card', { timeout: 10000 }, async () => {
  for (const value of ['true', 1, 'yes', null, {}, []]) {
    const app = standIn({ rules: { 'GET /api/settings': { answer: { settings: { risoReels: { enabled: value } } } } } });
    const { ctl } = await open(app);
    assert.equal(ctl.state().src.riso.data.enabled, false, JSON.stringify(value));
    assert.ok(!app.calls.some(([, p]) => p.startsWith('/api/riso')), JSON.stringify(value));
  }
  const failed = standIn({ rules: { 'GET /api/settings': { throw: refusal('boom', 500) } } });
  const f = await open(failed);
  assert.equal(f.ctl.state().src.riso.status, 'failed');
  assert.equal(f.ctl.state().src.riso.data, null);
  assert.ok(!failed.calls.some(([, p]) => p.startsWith('/api/riso')));
});

test('Riso, switch on: the engine is read; the card shows the active pack; an engine that cannot be read keeps the card with a failed line', { timeout: 10000 }, async () => {
  const app = withRiso();
  const { ctl } = await open(app);
  assert.deepEqual(lines(app.calls).filter((l) => /riso/.test(l)), ['GET /api/riso/engine', 'GET /api/riso/takes/space']);
  assert.equal(ctl.state().src.riso.data.enabled, true);
  assert.equal(ctl.state().src.riso.data.engine.activeSha, 'a1b2c3d4e5f6');
  const broken = standIn({ state: freshState({ riso: risoState() }), rules: { 'GET /api/riso/engine': { throw: refusal('boom', 500) } } });
  const b = await open(broken);
  assert.equal(b.ctl.state().src.riso.status, 'ready');
  assert.equal(b.ctl.state().src.riso.data.enabled, true);
  assert.equal(b.ctl.state().src.riso.data.engine, null, 'the card stays and says it could not be read');
  const odd = standIn({ state: freshState({ riso: risoState() }), rules: { 'GET /api/riso/engine': { answer: { activeSha: '../../x' } } } });
  assert.equal((await open(odd)).ctl.state().src.riso.data.engine, null);
});

test('Riso update: a confirm first; one request; the engine is read again; the new pack is named from the answer and is not called active', { timeout: 10000 }, async () => {
  const app = withRiso();
  const { ctl } = await open(app);
  app.calls.length = 0;
  ctl.ask('riso-update');
  assert.equal(confirmOf(ctl).part, 'riso');
  assert.match(confirmOf(ctl).words.effect, /does not change until you activate/);
  assert.deepEqual(app.calls, []);
  await Promise.all([ctl.confirmYes(), ctl.confirmYes()]);
  assert.deepEqual(lines(app.calls), ['POST /api/riso/engine/update', 'GET /api/settings', 'GET /api/riso/engine', 'GET /api/riso/takes/space']);
  assert.equal(note(ctl, 'riso').text, 'A new pack was made: fedcba987654. It is not active until you activate it.');
  assert.equal(ctl.state().src.riso.data.engine.activeSha, 'a1b2c3d4e5f6', 'the active pack did not change');
  const lostAnswer = standIn({ state: freshState({ riso: risoState() }), rules: { 'POST /api/riso/engine/update': { throw: lost() } } });
  const l = await open(lostAnswer);
  l.ctl.ask('riso-update');
  await l.ctl.confirmYes();
  assert.equal(note(l.ctl, 'riso').text, S.errors.offline);
  assert.doesNotMatch(note(l.ctl, 'riso').text, /nothing (was )?changed/i);
  const nameless = standIn({ state: freshState({ riso: risoState() }), rules: { 'POST /api/riso/engine/update': { answer: {} } } });
  const n = await open(nameless);
  n.ctl.ask('riso-update');
  await n.ctl.confirmYes();
  assert.equal(note(n.ctl, 'riso').text, S.riso.said.updatedUnknown);
});

test('Riso activate: a mistyped name opens nothing and sends nothing; a good one asks first and is called active only when the engine read back says so', { timeout: 10000 }, async () => {
  const app = withRiso();
  const { ctl } = await open(app);
  app.calls.length = 0;
  for (const bad of ['', 'abc', 'a1b2c3d4e5f', 'zzzzzzzzzzzz', '../../x', '"><img src=x onerror=alert(1)>', '__proto__', null, undefined, 12]) {
    ctl.ask('riso-activate', bad);
    assert.equal(confirmOf(ctl), null, String(bad));
    assert.equal(note(ctl, 'riso').text, S.riso.badSha, String(bad));
  }
  assert.deepEqual(app.calls, [], 'a mistyped name is not even read for');
  ctl.ask('riso-activate', '  0123456789AB ');
  assert.equal(confirmOf(ctl).words.scope, 'The pack 0123456789ab.');
  assert.deepEqual(app.calls, []);
  await ctl.confirmYes();
  assert.deepEqual(app.calls.map(([m, p, b]) => [m, p, b]).slice(0, 1), [['POST', '/api/riso/engine/activate', { sha: '0123456789ab' }]]);
  assert.deepEqual(lines(app.calls).slice(1), ['GET /api/settings', 'GET /api/riso/engine', 'GET /api/riso/takes/space']);
  assert.equal(note(ctl, 'riso').text, 'Pack 0123456789ab is now active.');
  assert.equal(ctl.state().src.riso.data.engine.activeSha, '0123456789ab');
  const stays = standIn({ state: freshState({ riso: risoState() }), rules: { 'POST /api/riso/engine/activate': { answer: { activated: 'x' } } } });
  const s = await open(stays);
  s.ctl.ask('riso-activate', '0123456789ab');
  await s.ctl.confirmYes();
  assert.equal(note(s.ctl, 'riso').text, S.riso.said.notActive);
  assert.equal(note(s.ctl, 'riso').tone, 'info');
  const unknownPack = withRiso();
  const u = await open(unknownPack);
  u.ctl.ask('riso-activate', 'ffffffffffff');
  await u.ctl.confirmYes();
  assert.equal(note(u.ctl, 'riso').tone, 'error');
  assert.equal(note(u.ctl, 'riso').text, S.errors.refused);
  assert.doesNotMatch(note(u.ctl, 'riso').text, /fake|C:/);
});

test('Riso: when the Riso folder is not set up nothing can be made or activated, and a switch turned off meanwhile closes an open question', { timeout: 10000 }, async () => {
  const none = withRiso({ scratchConfigured: false, active: null });
  const a = await open(none);
  none.calls.length = 0;
  a.ctl.ask('riso-update');
  a.ctl.ask('riso-activate', 'a1b2c3d4e5f6');
  await flush();
  assert.equal(confirmOf(a.ctl), null);
  assert.deepEqual(none.posts(), []);
  const app = withRiso();
  const { ctl } = await open(app);
  ctl.ask('riso-update');
  assert.ok(confirmOf(ctl));
  app.state.riso.enabled = false; // switched off in another tab
  await ctl.refresh('riso');
  assert.equal(confirmOf(ctl), null, 'the question is closed');
  await ctl.confirmYes();
  assert.deepEqual(app.posts(), []);
});

// ---------- fix round ----------
test('"laptop only" on a READ limits the page to a phone\'s rights, like it does on a write; the failed card keeps no old value', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'GET /api/costs': { throw: refusal('laptop_only', 403, 'raw C:\\Users\\x\\secret') } } });
  const { ctl, seen } = await open(app);
  assert.equal(seen.phone, 1);
  assert.equal(ctl.state().src.costs.status, 'failed');
  assert.equal(ctl.state().src.costs.data, null);
});

test('a confirm whose list cannot be read any more is closed, and Confirm then sends nothing', { timeout: 10000 }, async () => {
  const rules = {};
  const app = standIn({ rules });
  const { ctl } = await open(app);
  ctl.ask('backup-delete', NAME_A);
  assert.ok(confirmOf(ctl));
  rules['GET /api/ops'] = { throw: refusal('boom', 500) };
  await ctl.refresh('backups');
  assert.equal(confirmOf(ctl), null, 'the question is closed: what it was about is not known now');
  await ctl.confirmYes();
  assert.deepEqual(app.posts(), []);
  ctl.ask('job-retry', 'job_fail1');
  assert.ok(confirmOf(ctl));
  rules['GET /api/jobs'] = { answer: { rows: 'damaged' } };
  await ctl.refresh('jobs');
  assert.equal(confirmOf(ctl), null, 'a damaged answer closes it too');
});

test('a confirm whose words changed since it was shown is closed with a note and nothing is sent: what is confirmed is what was read', { timeout: 10000 }, async () => {
  const app = standIn();
  const { ctl } = await open(app);
  ctl.ask('job-retry', 'job_fail1');
  const shown = confirmOf(ctl).words.scope;
  app.state.jobs.find((j) => j.id === 'job_fail1').attempts = 2; // the tries line of the question changes
  await ctl.refresh('jobs');
  assert.equal(confirmOf(ctl), null, 'it no longer says what is true, so it is closed');
  assert.equal(note(ctl, 'jobs').text, S.said.changedElsewhere);
  assert.deepEqual(app.posts(), []);
  ctl.ask('job-retry', 'job_fail1');
  assert.notEqual(confirmOf(ctl).words.scope, shown, 'asked again, it says the new state');
  await ctl.confirmYes();
  assert.equal(app.posts().length, 1);
});

test('Riso: a failed read keeps the card (the switch was on): the card says it could not be read; a switch that was never on stays no card', { timeout: 10000 }, async () => {
  const rules = {};
  const app = standIn({ state: freshState({ riso: risoState() }), rules });
  const { ctl } = await open(app);
  assert.equal(ctl.state().src.riso.data.enabled, true);
  for (const rule of [{ throw: refusal('boom', 500) }, { answer: 7 }, { throw: refusal('csrf', 403) }]) {
    rules['GET /api/settings'] = rule;
    await ctl.refresh('riso');
    assert.equal(ctl.state().src.riso.status, 'failed');
    assert.deepEqual({ ...ctl.state().src.riso.data }, { enabled: true, engine: null }, 'the card stays, with nothing old in it');
  }
  const never = standIn({ rules: { 'GET /api/settings': { throw: refusal('boom', 500) } } });
  assert.equal((await open(never)).ctl.state().src.riso.data, null);
  ctl.ask('riso-update');
  assert.equal(confirmOf(ctl), null, 'while the engine is not known nothing can be made');
});

test('Riso old takes: how much room they use, a confirm first, one request naming only those runs, and what is left is read again', async () => {
  let freed = false;
  const app = standIn({ state: freshState({ riso: risoState() }), rules: {
    'GET /api/riso/takes/space': { get answer() { return { runs: freed ? [] : [{ runId: 'rvr_old1', sizeMB: 12.4, inUse: false }, { runId: 'rvr_used', sizeMB: 9, inUse: true }] }; } },
    'POST /api/riso/takes/free': { get answer() { freed = true; return { freed: ['rvr_old1'], refused: [] }; } },
  } });
  const { ctl } = await open(app);
  assert.equal(ctl.state().src.riso.data.takes.count, 1);
  app.calls.length = 0;
  ctl.ask('riso-free-takes');
  assert.match(confirmOf(ctl).words.scope, /together 12 MB/);
  assert.deepEqual(app.posts(), [], 'nothing before the yes');
  await ctl.confirmYes();
  await flush();
  assert.deepEqual(app.posts(), [['POST', '/api/riso/takes/free', { runIds: ['rvr_old1'] }]]);
  assert.equal(note(ctl, 'takes').text, S.riso.said.takesDeleted);
});

