// Wave I item 4: ops pulse — job success/failure rates + Telegram alert at ≥30% fail over ≥5 runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { jobPulse, pulseAlerts, sendPulseAlerts } from '../src/ops/pulse.js';
import { newId, nowIso } from '../src/core/util.js';

function insertJob(db, { type, status, last_error = null, finishedAgo = 0 }) {
  const at = new Date(Date.now() - finishedAgo * 1000).toISOString();
  db.run(
    `INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, last_error, created_at, updated_at, finished_at)
     VALUES (?, ?, '{}', ?, 0, 1, 3, ?, ?, ?, ?, ?)`,
    newId('job'), type, status, at, last_error, at, at, at,
  );
}

test('jobPulse: counts succeeded and failed per type in 24h', () => {
  const db = freshDb();
  for (let i = 0; i < 3; i++) insertJob(db, { type: 'content.render', status: 'succeeded' });
  for (let i = 0; i < 2; i++) insertJob(db, { type: 'content.render', status: 'failed', last_error: 'OOM' });
  const pulse = jobPulse(db);
  const row = pulse.types24h.find((t) => t.type === 'content.render');
  assert.ok(row, 'content.render should appear');
  assert.equal(row.total, 5);
  assert.equal(row.succeeded, 3);
  assert.equal(row.failed, 2);
});

test('jobPulse: excludes jobs outside the 24h window from 24h view', () => {
  const db = freshDb();
  insertJob(db, { type: 'ops.backup', status: 'succeeded', finishedAgo: 25 * 3600 });
  const pulse = jobPulse(db);
  const row = pulse.types24h.find((t) => t.type === 'ops.backup');
  assert.equal(row, undefined, 'old job should not appear in 24h window');
});

test('jobPulse: groups errors by fingerprint', () => {
  const db = freshDb();
  for (let i = 0; i < 3; i++) insertJob(db, { type: 'content.render', status: 'failed', last_error: 'CUDA OOM' });
  insertJob(db, { type: 'content.render', status: 'failed', last_error: 'network timeout' });
  const pulse = jobPulse(db);
  const ooms = pulse.errorGroups.find((g) => g.type === 'content.render' && g.last_error === 'CUDA OOM');
  assert.ok(ooms, 'CUDA OOM group should exist');
  assert.equal(ooms.count, 3);
});

test('pulseAlerts: flags type with ≥30% fail rate over ≥5 runs', () => {
  const pulse = {
    types24h: [
      { type: 'content.render', total: 10, succeeded: 6, failed: 4 },  // 40% fail → alert
      { type: 'ops.backup', total: 10, succeeded: 9, failed: 1 },       // 10% fail → no alert
      { type: 'ops.prune', total: 3, succeeded: 0, failed: 3 },         // 100% but < 5 → no alert
    ],
  };
  const alerts = pulseAlerts(pulse);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, 'content.render');
});

test('sendPulseAlerts: deduped — sends once per type per day', async () => {
  const db = freshDb();
  const calls = [];
  const fakeSend = async (msg) => calls.push(msg);
  const alerts = [{ type: 'content.render', total: 10, succeeded: 6, failed: 4 }];

  await sendPulseAlerts(db, alerts, fakeSend);
  await sendPulseAlerts(db, alerts, fakeSend);

  assert.equal(calls.length, 1, 'should send only once per day per job type');
});

test('sendPulseAlerts: empty alerts list sends nothing', async () => {
  const db = freshDb();
  const calls = [];
  const fakeSend = async (msg) => calls.push(msg);
  await sendPulseAlerts(db, [], fakeSend);
  assert.equal(calls.length, 0);
});

// --- Finding 2: dedup row written AFTER send ---

test('sendPulseAlerts: send failure leaves no dedup row; next call retries', async () => {
  const db = freshDb();
  let callCount = 0;
  const failingSend = async () => { callCount += 1; throw new Error('network hiccup'); };
  const alerts = [{ type: 'content.render', total: 10, succeeded: 6, failed: 4 }];

  await sendPulseAlerts(db, alerts, failingSend);
  await sendPulseAlerts(db, alerts, failingSend);

  assert.equal(callCount, 2, 'should retry on failure (no dedup row left after failed send)');
});
