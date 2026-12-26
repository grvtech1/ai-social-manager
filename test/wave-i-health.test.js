// Wave I item 3: connection doctor — per-source green/amber/red, Telegram dedup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { connectionHealth, sendHealthAlerts } from '../src/ops/health.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { nowIso } from '../src/core/util.js';

const fakeSecrets = (names = []) => ({
  list: () => names.map((n) => ({ name: n })),
  has: (name) => names.includes(name),
});

// Mirrors the real secrets.has() which throws for any name not in SECRET_DEFS.
const strictFakeSecrets = (names = []) => ({
  list: () => names.map((n) => ({ name: n })),
  has: (name) => {
    if (!Object.hasOwn(SECRET_DEFS, name)) throw new Error(`Unknown secret "${name}"`);
    return names.includes(name);
  },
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

// YouTube access tokens expire in ~1 hour and are refreshed on use.
// A "stale" token_expires_at must NOT produce a false alarm — it is green until last_error says otherwise.
test('connectionHealth: youtube access token past expiry → still green (false-alarm prevention)', () => {
  const db = freshDb();
  // Simulate a token that expired 5 hours ago (normal: just needs a refresh on next use).
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('youtube', 'connected', 'Test', '[]', '2020-01-01T00:00:00.000Z')`);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.equal(yt.status, 'green', 'stale access-token expiry must not trigger a false alarm');
});

// Instagram long-lived tokens (~60 days) expiring soon → amber is still expected.
test('connectionHealth: instagram token expiring in 3 days → amber', () => {
  const db = freshDb();
  const in3days = new Date(Date.now() + 3 * 86_400_000).toISOString();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('instagram', 'connected', 'Test', '[]', ?)`, in3days);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: fakeStatfs(10),
    lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
  });
  const ig = sources.find((s) => s.source === 'instagram');
  assert.equal(ig.status, 'amber');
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
    minFree: 3e9, // the app's floor (the tests lower the real one)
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

// --- Finding 1: strict fake exposes wrong Kaggle secret names ---

test('connectionHealth: strict fake — kaggle absent → amber (no Unknown secret throw)', () => {
  // With the strict fake, has() throws for any name not in SECRET_DEFS.
  // Before the fix health.js used kaggle_token_1/2/3 which are not in SECRET_DEFS.
  const db = freshDb();
  let threw = false;
  let sources;
  try {
    sources = connectionHealth(db, strictFakeSecrets([]), {}, {
      statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
      lastBackupFn: () => ({ ok: true, at: nowIso() }),
    });
  } catch {
    threw = true;
  }
  assert.equal(threw, false, 'connectionHealth must not throw with strict fake');
  const kaggle = sources.find((s) => s.source === 'kaggle');
  assert.ok(kaggle, 'kaggle source must be present');
  assert.equal(kaggle.status, 'amber', 'no token saved → amber');
});

test('connectionHealth: strict fake — kaggle_api_token present → green', () => {
  const db = freshDb();
  const sources = connectionHealth(db, strictFakeSecrets(['kaggle_api_token']), {}, {
    statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
    lastBackupFn: () => ({ ok: true, at: nowIso() }),
  });
  const kaggle = sources.find((s) => s.source === 'kaggle');
  assert.equal(kaggle.status, 'green');
});

// --- Finding 2: dedup row inserted BEFORE send → silences whole day on Telegram hiccup ---

test('sendHealthAlerts: send failure leaves no dedup row; next call retries', async () => {
  const db = freshDb();
  let callCount = 0;
  const failingSend = async () => { callCount += 1; throw new Error('network hiccup'); };
  const sources = [{ source: 'disk', label: 'Disk', status: 'red', detail: 'low', link: null }];

  await sendHealthAlerts(db, sources, failingSend);
  // After a failed send there should be no dedup row, so next call retries.
  await sendHealthAlerts(db, sources, failingSend);

  assert.equal(callCount, 2, 'should retry on failure (no dedup row left)');
});

test('sendHealthAlerts: amber then red on same day — red is sent', async () => {
  const db = freshDb();
  const calls = [];
  const okSend = async (msg) => calls.push(msg);
  const amber = [{ source: 'backup', label: 'Backup', status: 'amber', detail: '3d ago', link: null }];
  const red   = [{ source: 'backup', label: 'Backup', status: 'red',   detail: '8d ago', link: null }];

  await sendHealthAlerts(db, amber, okSend);
  await sendHealthAlerts(db, red, okSend);

  assert.equal(calls.length, 2, 'red must not be suppressed by earlier amber dedup row');
  assert.match(calls[1], /red|🔴/i, 'second message should be the red alert');
});

test('sendHealthAlerts: detail with < and & is escaped in the sent message', async () => {
  const db = freshDb();
  const calls = [];
  const okSend = async (msg) => calls.push(msg);
  const sources = [{ source: 'disk', label: 'Disk', status: 'red', detail: 'err: a<b>&c', link: null }];

  await sendHealthAlerts(db, sources, okSend);

  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes('<b>') || calls[0].includes('&lt;b&gt;') || !calls[0].includes('a<b>'),
    'raw < from detail must not appear unescaped in the sent text');
  assert.ok(!calls[0].includes('a<b>&c'), 'unescaped HTML special chars must not appear in message');
});

// --- Finding 4: YouTube false alarms from 1-hour access-token expiry ---

test('connectionHealth: youtube connected, no last_error → green regardless of token_expires_at', () => {
  const db = freshDb();
  // token_expires_at set to 5 minutes from now (a just-refreshed access token).
  const in5min = new Date(Date.now() + 5 * 60_000).toISOString();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('youtube', 'connected', 'Test', '[]', ?)`, in5min);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
    lastBackupFn: () => ({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.equal(yt.status, 'green', 'a freshly-refreshed youtube token must show green, not amber/red');
});

test('connectionHealth: youtube invalid_grant → red', () => {
  const db = freshDb();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, last_error) VALUES ('youtube', 'connected', 'Test', '[]', 'Refresh token expired or revoked')`, );
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
    lastBackupFn: () => ({ ok: true, at: nowIso() }),
  });
  const yt = sources.find((s) => s.source === 'youtube');
  assert.equal(yt.status, 'red');
  assert.match(yt.detail, /revoked|expired|invalid/i);
});

test('connectionHealth: instagram token_expires_at far future → green', () => {
  const db = freshDb();
  const in50days = new Date(Date.now() + 50 * 86_400_000).toISOString();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('instagram', 'connected', 'Test', '[]', ?)`, in50days);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
    lastBackupFn: () => ({ ok: true, at: nowIso() }),
  });
  const ig = sources.find((s) => s.source === 'instagram');
  assert.equal(ig.status, 'green');
});

test('connectionHealth: instagram expiry NaN → amber', () => {
  const db = freshDb();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json, token_expires_at) VALUES ('instagram', 'connected', 'Test', '[]', 'not-a-date')`);
  const sources = connectionHealth(db, fakeSecrets([]), {}, {
    statfs: () => ({ bavail: 10_000_000_000, bsize: 1 }),
    lastBackupFn: () => ({ ok: true, at: nowIso() }),
  });
  const ig = sources.find((s) => s.source === 'instagram');
  assert.equal(ig.status, 'amber', 'unparseable expiry must give amber not green');
  assert.match(ig.detail, /padhi nahi ja saki|expiry|unreadable/i);
});
