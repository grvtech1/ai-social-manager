// Tests for the 13 Oct 2026 review fixes:
//   Fix 1 — planning.autodraft respects production.maxWaitingScripts
//   Fix 2 — telegram checkAlerts accounts for all failures beyond the old LIMIT cap
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { newId, nowIso } from '../src/core/util.js';
import { updateSettings } from '../src/core/settings.js';

// ── Shared helpers ───────────────────────────────────────────────────────────

const noopSecrets = { has: () => false, get: async () => null };
const noop = () => {};
const ctx = { log: noop, job: { id: 'test-job' }, heartbeat: noop };

/** Today's date in ISO format (UTC), which matches what localDate returns for UTC timezone. */
function isoToday() {
  return new Date().toISOString().slice(0, 10);
}

/** Insert a minimal topic so a calendar slot with topic_id passes the not-null check. */
function insertTopic(db) {
  const id = newId('top');
  db.run(
    "INSERT INTO topics (id, title, pillar, kind, origin, created_at, updated_at) VALUES (?, 'Test topic', 'tutorial', 'editorial', 'idea_bank', ?, ?)",
    id, nowIso(), nowIso()
  );
  return id;
}

/** Insert a calendar slot that planning.autodraft will pick up (today, planned, has topic_id). */
function insertPlannedSlot(db, topicId, date = isoToday()) {
  const id = newId('slt');
  db.run(
    "INSERT INTO calendar_slots (id, date, pillar, topic_id, title, kind, slot_index, created_at, updated_at) VALUES (?, ?, 'tutorial', ?, 'Test slot', 'standard', 0, ?, ?)",
    id, date, topicId, nowIso(), nowIso()
  );
  return id;
}

/** Insert a content item in state 'scripted' to represent one that is waiting for camera recording. */
function insertScriptedItem(db) {
  const id = newId('cnt');
  db.run(
    "INSERT INTO content_items (id, title, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Waiting video', 'en', 'scripted', '[\"youtube\"]', ?, ?)",
    id, nowIso(), nowIso()
  );
  return id;
}

// ── Fix 1: planning.autodraft + maxWaitingScripts ────────────────────────────

test('autodraft: skips all slots when scripted count equals maxWaitingScripts', () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { maxWaitingScripts: 3 },
    publishing: { timezone: 'UTC' },
  });
  // 3 items already waiting for a recording
  insertScriptedItem(db);
  insertScriptedItem(db);
  insertScriptedItem(db);
  // A slot that would normally be drafted
  const topicId = insertTopic(db);
  insertPlannedSlot(db, topicId);

  const logs = [];
  const testCtx = { log: (...args) => logs.push(args), job: { id: 'j1' }, heartbeat: noop };
  const handlers = createHandlers({ db, secrets: noopSecrets, getSettings: () => settings });
  const result = handlers['planning.autodraft']({}, testCtx);

  assert.deepEqual(result.started, [], 'no drafts started');
  assert.equal(result.skipped, 1, 'the one slot is skipped');
  assert.equal(result.waiting, 3, 'reports how many are waiting');
  assert.equal(result.limit, 3, 'reports the configured limit');
  assert.ok(logs.some((l) => /wait|skip/i.test(l[0])), 'a plain-English log line is emitted');
});

test('autodraft: skips when scripted count exceeds maxWaitingScripts', () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { maxWaitingScripts: 2 },
    publishing: { timezone: 'UTC' },
  });
  // 3 items waiting, limit is 2
  insertScriptedItem(db);
  insertScriptedItem(db);
  insertScriptedItem(db);
  const topicId = insertTopic(db);
  insertPlannedSlot(db, topicId);
  insertPlannedSlot(db, topicId, new Date(Date.now() + 86400_000).toISOString().slice(0, 10));

  const handlers = createHandlers({ db, secrets: noopSecrets, getSettings: () => settings });
  const result = handlers['planning.autodraft']({}, ctx);

  assert.deepEqual(result.started, []);
  assert.equal(result.skipped, 2);
  assert.equal(result.waiting, 3);
  assert.equal(result.limit, 2);
});

test('autodraft: limit 0 means never auto-draft (skips even with 0 waiting scripts)', () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { maxWaitingScripts: 0 },
    publishing: { timezone: 'UTC' },
  });
  // No scripted items at all, but limit = 0 means always skip
  const topicId = insertTopic(db);
  insertPlannedSlot(db, topicId);

  const handlers = createHandlers({ db, secrets: noopSecrets, getSettings: () => settings });
  const result = handlers['planning.autodraft']({}, ctx);

  assert.deepEqual(result.started, []);
  assert.equal(result.skipped, 1, 'slot skipped even though nothing is waiting');
  assert.equal(result.waiting, 0);
  assert.equal(result.limit, 0);
});

test('autodraft: proceeds and drafts when scripted count is below maxWaitingScripts', () => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { maxWaitingScripts: 3 },
    publishing: { timezone: 'UTC' },
  });
  // Only 1 scripted item, limit is 3 — should proceed to draft
  insertScriptedItem(db);
  const topicId = insertTopic(db);
  insertPlannedSlot(db, topicId);

  const handlers = createHandlers({ db, secrets: noopSecrets, getSettings: () => settings });
  const result = handlers['planning.autodraft']({}, ctx);

  // skipped should be 0 (the waiting check did not block)
  assert.equal(result.skipped, 0, 'no skips from the waiting-scripts guard');
  // started may or may not have an entry depending on whether produceFromSlot succeeds,
  // but it must not be blocked by the limit
  assert.equal(result.waiting, 1, 'reports current waiting count');
  assert.equal(result.limit, 3, 'reports configured limit');
});

test('autodraft: drafts only up to the limit (2 waiting + limit 3 = at most 1 new draft of 3 open slots)', () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { maxWaitingScripts: 3, autoDraftDaysAhead: 3 }, publishing: { timezone: 'UTC' } });
  insertScriptedItem(db);
  insertScriptedItem(db);
  const topicId = insertTopic(db);
  for (let d = 0; d < 3; d += 1) insertPlannedSlot(db, topicId, new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10));
  const tried = [];
  const handlers = createHandlers({ db, secrets: noopSecrets, getSettings: () => settings });
  const result = handlers['planning.autodraft']({}, { ...ctx, log: (...a) => tried.push(a) });
  assert.equal(result.skipped, 2, 'two of the three slots wait for a later day');
  assert.ok(result.started.length + tried.filter((l) => /could not start/.test(l[0])).length <= 1, 'at most one slot was attempted');
});

test('autodraft: limit 0 says auto-draft is off, not that scripts are waiting', () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { maxWaitingScripts: 0 }, publishing: { timezone: 'UTC' } });
  const logs = [];
  createHandlers({ db, secrets: noopSecrets, getSettings: () => settings })['planning.autodraft']({}, { ...ctx, log: (...a) => logs.push(a) });
  assert.ok(logs.some((l) => /auto-draft is off/.test(l[0])));
  assert.ok(!logs.some((l) => /already wait/.test(l[0])));
});

// ── Fix 2: telegram checkAlerts accounts for all failures ───────────────────

// Fake Telegram client: captures every bot.call() without network access.
function makeFakeClient() {
  const calls = [];
  return {
    calls,
    call: async (method, params) => {
      calls.push({ method, params });
      return {};
    },
  };
}

/** The failed-job batch, independently of Doctor and Pulse messages sent in the same tick. */
function jobFailureText(client) {
  const sent = client.calls.filter((c) => c.method === 'sendMessage' && c.params.text.includes('task.'));
  assert.equal(sent.length, 1, 'exactly one batch contains the failed jobs from this test');
  return sent[0].params.text;
}

test('checkAlerts: 15 failed jobs in one window are all accounted for in the sent text', async () => {
  const db = freshDb();
  // Enable telegram with a paired chatId
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '55555' } } }, 'test');
  const settings = settingsFor(db);

  // Write a telegram state with a cursor set to 2 minutes ago so jobs in the next minute are in window
  const cursorIso = new Date(Date.now() - 120_000).toISOString();
  const untilIso  = new Date(Date.now() -   1_000).toISOString(); // jobs between cursor and "1 s ago"
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    'telegram_state',
    JSON.stringify({ cursor: cursorIso, pairedAt: cursorIso }),
    nowIso()
  );

  // Insert 15 failed jobs with timestamps inside the window
  for (let i = 0; i < 15; i++) {
    const id = newId('job');
    // Spread timestamps inside the window
    const ts = new Date(Date.parse(cursorIso) + (i + 1) * 5_000).toISOString();
    db.run(
      "INSERT INTO jobs (id, type, payload_json, status, run_after, last_error, created_at, updated_at) VALUES (?, ?, '{}', 'failed', ?, ?, ?, ?)",
      id, `task.type.${i}`, ts, `something broke ${i}`, ts, ts
    );
  }

  const client = makeFakeClient();
  const service = createTelegramService({
    db,
    secrets: noopSecrets,
    getSettings: () => settings,
    log: { warn: noop, error: noop },
    client,
    alertEveryMs: 9999999, // don't let the timer fire during test
  });
  service.start({ poll: false });

  // Manually set until to untilIso so all 15 jobs (inserted above) are in window.
  // checkAlerts() computes until = nowIso() internally, so the jobs must be BEFORE now.
  // Our jobs are inserted with ts up to cursor + 75 s, which is still < now, so they qualify.
  await service.checkAlerts();

  service.stop();

  const text = jobFailureText(client);

  // The total count of 15 must be reflected: either all 15 listed, or 8 + "7 more" summary.
  // The jobs array has 15 entries; after the fix we show 8 individually and add a "7 more" line.
  const jobLines = (text.match(/⚠️/g) ?? []).length;
  // All 15 jobs are accounted for in the sent message
  assert.ok(jobLines >= 8, `at least 8 job lines in text, got ${jobLines}`);
  assert.match(text, /7.*more|more.*7/i, 'summary line mentions the 7 remaining failures');
});

test('checkAlerts: fewer than 9 failed jobs are all shown individually (no overflow line)', async () => {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '55556' } } }, 'test');
  const settings = settingsFor(db);

  const cursorIso = new Date(Date.now() - 120_000).toISOString();
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    'telegram_state',
    JSON.stringify({ cursor: cursorIso, pairedAt: cursorIso }),
    nowIso()
  );

  for (let i = 0; i < 5; i++) {
    const id = newId('job');
    const ts = new Date(Date.parse(cursorIso) + (i + 1) * 5_000).toISOString();
    db.run(
      "INSERT INTO jobs (id, type, payload_json, status, run_after, last_error, created_at, updated_at) VALUES (?, ?, '{}', 'failed', ?, ?, ?, ?)",
      id, `task.five.${i}`, ts, `error ${i}`, ts, ts
    );
  }

  const client = makeFakeClient();
  const service = createTelegramService({
    db, secrets: noopSecrets, getSettings: () => settings,
    log: { warn: noop, error: noop }, client, alertEveryMs: 9999999,
  });
  service.start({ poll: false });
  await service.checkAlerts();
  service.stop();

  const text = jobFailureText(client);
  const jobLines = (text.match(/⚠️/g) ?? []).length;
  assert.equal(jobLines, 5, '5 individual lines, no overflow summary');
  assert.doesNotMatch(text, /more failed/i, 'no overflow summary when all fit');
});
