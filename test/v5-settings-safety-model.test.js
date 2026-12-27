// App v5 (UI3 Settings slice B1): the pure side of Settings > Safety. What the page may show and send: the state read from the app (a damaged
// answer is "unknown", never "running"), the worker line, the plan of each control, and the rule for the phone: a phone may STOP and PAUSE, it
// may never RELEASE or RESUME, and for those nothing is built to send. No DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAUSE_KEYS, readOps, workerLine, summaryOf, stopPlan, pausePlan, requestOf, errorKind, OPS_PATH, STOP_PATH, PAUSE_PATH,
} from '../public/v5/features/settings/safety.model.js';
import { safety as S } from '../public/v5/strings/en.safety.js';

const answer = (over = {}) => ({
  ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false }, ...over.ops },
  worker: { running: true, current: null, health: { ok: true }, ...over.worker },
  lastSchedulerTick: null, backups: [{ name: 'x' }], vault: { configured: true }, sleepGaps: [],
});

test('the four pause switches and the three calls are the older screen\'s own', () => {
  assert.deepEqual(PAUSE_KEYS, ['worker', 'scheduler', 'paidGeneration', 'publishing']);
  assert.equal(OPS_PATH, '/api/ops');
  assert.equal(STOP_PATH, '/api/ops/emergency-stop');
  assert.equal(PAUSE_PATH, '/api/ops/pause');
});

test('readOps keeps only what the page draws: stopped, the four pauses and the worker; nothing of backups or the vault', () => {
  const ops = readOps(answer({ ops: { emergencyStop: true, paused: { publishing: true, worker: false, scheduler: false, paidGeneration: false } } }));
  assert.equal(ops.stopped, true);
  assert.deepEqual({ ...ops.paused }, { worker: false, scheduler: false, paidGeneration: false, publishing: true });
  assert.deepEqual(Object.keys(ops).sort(), ['paused', 'stopped', 'worker']);
  assert.ok(Object.isFrozen(ops) && Object.isFrozen(ops.paused));
});

test('a damaged answer is unknown (null), never "running": a missing or non-boolean value is not read as off', () => {
  const bad = [null, undefined, {}, { ops: null }, { ops: {} }, { ops: { emergencyStop: false } }, { ops: { emergencyStop: 'false', paused: {} } },
    { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false } } },
    { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: 0, publishing: false } } },
    { ops: { emergencyStop: 0, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } } }];
  for (const odd of bad) assert.equal(readOps(odd), null, JSON.stringify(odd));
});

test('the worker line: paused, not running, a problem (in our words), busy with a plain job name, or idle', () => {
  const line = (a) => workerLine(readOps(answer(a)));
  assert.equal(line({ ops: { paused: { worker: true, scheduler: false, paidGeneration: false, publishing: false } } }), S.worker.paused);
  assert.equal(line({ worker: { running: false } }), S.worker.notRunning);
  assert.equal(line({ worker: { running: true, health: { ok: false, problem: 'C:\\Users\\x\\data\\app.db is locked (EBUSY)' } } }), S.worker.problem, 'the raw problem text is never shown');
  assert.equal(line({ worker: { current: { id: 'job_1', type: 'publish.post' } } }), 'Working on a post now.');
  assert.equal(line({ worker: { current: { id: 'job_2', type: 'content.script' } } }), 'Working on a script now.');
  assert.equal(line({ worker: { current: { id: 'job_3', type: 'ops.backup' } } }), 'Working on a backup now.');
  assert.equal(line({ worker: { current: { id: 'job_4', type: 'weird.<b>x</b>' } } }), 'Working on a background job now.', 'an unknown type is not shown as it came');
  assert.equal(line({}), S.worker.idle);
});

test('the worker line never says "Running" when the app did not say so: a missing, null, text, empty or non-boolean "running" is unknown', () => {
  for (const worker of [undefined, null, 'garbage', {}, { running: 'yes' }, { running: 1 }, { running: null }, []]) {
    const ops = readOps({ ...answer(), worker });
    assert.ok(ops, 'the rest of the state is still read');
    assert.equal(workerLine(ops), S.worker.unknown, JSON.stringify(worker));
    assert.notEqual(workerLine(ops), S.worker.idle, JSON.stringify(worker));
  }
  const paused = readOps({ ...answer({ ops: { paused: { worker: true, scheduler: false, paidGeneration: false, publishing: false } } }), worker: undefined });
  assert.equal(workerLine(paused), S.worker.paused, 'a pause the app reported is still said first');
  assert.equal(workerLine(readOps(answer({ worker: { running: true } }))), S.worker.idle, 'an explicit true is still idle');
});

test('the summary does not say "Everything is running" while the background work is not known to run', () => {
  for (const worker of [undefined, {}, { running: false }, { running: 'yes' }, { running: true, health: { ok: false } }]) {
    assert.equal(summaryOf(readOps({ ...answer(), worker })), S.summary.check, JSON.stringify(worker));
  }
  assert.equal(summaryOf(readOps({ ...answer({ ops: { emergencyStop: true } }), worker: undefined })), S.summary.stopped, 'a stop is still said first');
});

test('the summary: stopped first, then the paused parts by name, else nothing is stopped', () => {
  assert.equal(summaryOf(readOps(answer({ ops: { emergencyStop: true } }))), S.summary.stopped);
  assert.equal(summaryOf(readOps(answer({ ops: { paused: { worker: false, scheduler: true, paidGeneration: false, publishing: false } } }))), 'Paused: Scheduled work.');
  assert.equal(summaryOf(readOps(answer())), S.summary.running);
});

test('the stop control: a stop is allowed anywhere; a release only on the laptop, and the phone gets the reason', () => {
  const stop = stopPlan({ stopped: false, phone: false });
  assert.deepEqual({ kind: stop.kind, nextOn: stop.nextOn, allowed: stop.allowed, danger: stop.danger }, { kind: 'stop', nextOn: true, allowed: true, danger: true });
  assert.equal(stop.title, S.estop.stopTitle);
  assert.equal(stop.confirmLabel, S.estop.stopConfirm);
  assert.equal(stop.label, S.estop.stopButton);
  assert.equal(stopPlan({ stopped: false, phone: true }).allowed, true, 'a phone may stop');
  const release = stopPlan({ stopped: true, phone: false });
  assert.deepEqual({ kind: release.kind, nextOn: release.nextOn, allowed: release.allowed, danger: release.danger }, { kind: 'release', nextOn: false, allowed: true, danger: false });
  assert.equal(release.body, S.estop.releaseBody, 'the impact of a release is said before it');
  const onPhone = stopPlan({ stopped: true, phone: true });
  assert.deepEqual({ kind: onPhone.kind, allowed: onPhone.allowed, reason: onPhone.reason }, { kind: 'release', allowed: false, reason: 'Only on the laptop' });
});

test('a pause switch: a running part may be paused anywhere; resuming a paused part is for the laptop only', () => {
  const pause = pausePlan({ key: 'publishing', paused: false, phone: true });
  assert.deepEqual({ kind: pause.kind, nextPaused: pause.nextPaused, allowed: pause.allowed }, { kind: 'pause', nextPaused: true, allowed: true });
  const resumeLaptop = pausePlan({ key: 'worker', paused: true, phone: false });
  assert.deepEqual({ kind: resumeLaptop.kind, nextPaused: resumeLaptop.nextPaused, allowed: resumeLaptop.allowed }, { kind: 'resume', nextPaused: false, allowed: true });
  const resumePhone = pausePlan({ key: 'worker', paused: true, phone: true });
  assert.deepEqual({ kind: resumePhone.kind, allowed: resumePhone.allowed, reason: resumePhone.reason }, { kind: 'resume', allowed: false, reason: S.onlyLaptop });
  assert.equal(pausePlan({ key: 'nope', paused: false, phone: false }), null, 'an unknown part has no plan');
  assert.equal(pausePlan({ key: '__proto__', paused: false, phone: false }), null);
});

test('requestOf builds the older calls exactly; a plan that is not allowed builds nothing', () => {
  assert.deepEqual(requestOf(stopPlan({ stopped: false, phone: false })), { method: 'POST', path: '/api/ops/emergency-stop', body: { on: true } });
  assert.deepEqual(requestOf(stopPlan({ stopped: true, phone: false })), { method: 'POST', path: '/api/ops/emergency-stop', body: { on: false } });
  assert.deepEqual(requestOf(pausePlan({ key: 'scheduler', paused: false, phone: false })), { method: 'POST', path: '/api/ops/pause', body: { component: 'scheduler', paused: true } });
  assert.deepEqual(requestOf(pausePlan({ key: 'scheduler', paused: true, phone: false })), { method: 'POST', path: '/api/ops/pause', body: { component: 'scheduler', paused: false } });
  assert.equal(requestOf(stopPlan({ stopped: true, phone: true })), null);
  assert.equal(requestOf(pausePlan({ key: 'worker', paused: true, phone: true })), null);
  assert.equal(requestOf(null), null);
});

test('what a phone can send, over every state: only { on: true } and { component, paused: true } (the app refuses anything else)', () => {
  const sent = [];
  for (const stopped of [false, true]) sent.push(requestOf(stopPlan({ stopped, phone: true })));
  for (const key of PAUSE_KEYS) for (const paused of [false, true]) sent.push(requestOf(pausePlan({ key, paused, phone: true })));
  const real = sent.filter(Boolean);
  assert.equal(real.length, 1 + PAUSE_KEYS.length, 'one stop and one pause per part; every release and resume is dropped');
  for (const r of real) {
    assert.equal(r.method, 'POST');
    if (r.path === STOP_PATH) assert.deepEqual(r.body, { on: true });
    else {
      assert.deepEqual(Object.keys(r.body).sort(), ['component', 'paused']);
      assert.equal(r.body.paused, true);
    }
  }
});

test('errorKind: the code decides, never the words of the app; the phone refusal and a stale page have their own sentences', () => {
  assert.equal(errorKind({ code: 'laptop_only', status: 403, message: 'Releasing the stop is only possible on the laptop.' }), 'laptop');
  assert.equal(errorKind({ code: 'csrf', status: 403 }), 'stale');
  assert.equal(errorKind({ code: 'bad_origin', status: 403 }), 'stale');
  assert.equal(errorKind({ code: 'offline', status: 0 }), 'offline');
  assert.equal(errorKind({ code: 'timeout', status: 0 }), 'offline');
  assert.equal(errorKind({ code: 'invalid', status: 400, message: 'Unknown component' }), 'other');
  assert.equal(errorKind(new Error('boom')), 'other');
  assert.equal(errorKind(null), 'other');
  for (const kind of ['laptop', 'stale', 'offline', 'other', 'unread']) assert.ok(typeof S.errors[kind] === 'string' && S.errors[kind].length > 10, kind);
});

test('the words are plain: no file name, no code name, no "server", "CSRF" or "API"', () => {
  const texts = [];
  const walk = (node) => { if (typeof node === 'string') texts.push(node); else if (node && typeof node === 'object') Object.values(node).forEach(walk); };
  walk(S);
  assert.ok(texts.length > 30);
  for (const text of texts) assert.doesNotMatch(text, /csrf|\bapi\b|server|json|\.db|[A-Za-z]:\\|emergencyStop|paidGeneration|<|>/i, text);
  assert.equal(S.onlyLaptop, 'Only on the laptop');
});
