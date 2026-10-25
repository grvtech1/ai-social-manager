// Wave I item 3: connection doctor — per-source green/amber/red, Telegram dedup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { connectionHealth, sendHealthAlerts } from '../src/ops/health.js';
import { nowIso } from '../src/core/util.js';

const fakeSecrets = (names = []) => ({
  list: () => names.map((n) => ({ name: n })),
  has: (name) => names.includes(name),
});
const fakeStatfs = (freeGb) => () => ({ bavail: Math.round(freeGb * 1e9), bsize: 1 });
const fakeLastBackup = (result) => () => result;

test('connectionHealth: youtube connected without expiry → green', () => {
  const db = freshDb();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json) VALUES ('youtube', 'connected', 'Test', '[]')`);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.ok(yt, 'youtube source should exist');
  assert.equal(yt.status, 'green');
});

test('connectionHealth: youtube not connected → red', () => {
  const db = freshDb();
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.ok(yt);
  assert.equal(yt.status, 'red');
});

test('connectionHealth: expired youtube token → red', () => {
  const db = freshDb();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('youtube', 'connected', 'Test', '[]', '2020-01-01T00:00:00.000Z')`);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.equal(yt.status, 'red');
  assert.match(yt.detail, /expired/i);
});

test('connectionHealth: token expiring soon → amber', () => {
  const db = freshDb();
  const in3days = new Date(Date.now() + 3 * 86_400_000).toISOString();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('youtube', 'connected', 'Test', '[]', ?)`, in3days);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.equal(yt.status, 'amber');
});

test('connectionHealth: disk low → amber', () => {
  const db = freshDb();
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(3),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const disk = sources.find((s) => s.source === 'disk');
  assert.ok(disk, 'disk source should exist');
  assert.equal(disk.status, 'amber');
});

test('connectionHealth: disk very low → red', () => {
  const db = freshDb();
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(1),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const disk = sources.find((s) => s.source === 'disk');
  assert.equal(disk.status, 'red');
});

test('connectionHealth: backup never run → red', () => {
  const db = freshDb();
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup(null),
  });
  const backup = sources.find((s) => s.source === 'backup');
  assert.ok(backup);
  assert.equal(backup.status, 'red');
  assert.match(backup.detail, /never/i);
});

test('connectionHealth: backup stale → red', () => {
  const db = freshDb();
  const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: eightDaysAgo }),
  });
  const backup = sources.find((s) => s.source === 'backup');
  assert.equal(backup.status, 'red');
});

test('sendHealthAlerts: deduped — sends only once per source per day', async () => {
  const db = freshDb();
  const calls = [];
  const fakeSend = async (msg) => calls.push(msg);
  const sources = [{ source: 'youtube', label: 'YouTube', status: 'red', detail: 'Not connected' }];

  await sendHealthAlerts(db, sources, fakeSend);
  await sendHealthAlerts(db, sources, fakeSend);

  assert.equal(calls.length, 1, 'should send only once per day per source');
});

test('sendHealthAlerts: green sources not sent', async () => {
  const db = freshDb();
  const calls = [];
  const fakeSend = async (msg) => calls.push(msg);
  const sources = [{ source: 'youtube', label: 'YouTube', status: 'green', detail: null }];

  await sendHealthAlerts(db, sources, fakeSend);

  assert.equal(calls.length, 0, 'green source should not trigger an alert');
});
