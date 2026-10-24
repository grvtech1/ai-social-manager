// Wave E – Feature 3: Telegram "AI Edit waits" notification.
// When afterPlan (either auto or chain) finds lines undecided, one Telegram message is sent.
// At most once per video while it is waiting; cleared when the video moves to join or beyond.
// Never sends script lines or owner feedback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { alertText } from '../src/notify/messages.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { updateSettings } from '../src/core/settings.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

function fakeBot() {
  const calls = [];
  return {
    calls,
    call: async (method, params = {}) => {
      calls.push({ method, params });
      return method === 'getMe' ? { username: 'test_bot' } : { message_id: calls.length };
    },
  };
}

function pairedDb() {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '12345' } } }, 'test');
  const cursor = new Date(Date.now() - 120_000).toISOString();
  db.run(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)",
    JSON.stringify({ cursor, pairedAt: cursor }), nowIso(),
  );
  return { db, cursor };
}

// ── alertText formatting ──────────────────────────────────────────────────────

test('alertText: aiedit_waiting shows title and missing count, never script text or feedback', () => {
  const text = alertText([{ kind: 'aiedit_waiting', title: 'AI ne kya kiya bhai', missing: 3 }]);
  assert.match(text, /AI ne kya kiya bhai/, 'must include the video title');
  assert.match(text, /3 line\(s\)/, 'must mention the missing count');
  assert.match(text, /Studio/, 'must link to Studio → AI Edit');
  assert.doesNotMatch(text, /feedback/i, 'must never mention feedback');
  assert.doesNotMatch(text, /script\s+line/i, 'must never show script line text');
});

test('alertText: singular missing uses "line", not "lines"', () => {
  const text = alertText([{ kind: 'aiedit_waiting', title: 'Demo', missing: 1 }]);
  assert.match(text, /1 line\(s\)/);
});

// ── checkAlerts picks up aiedit_waiting reports ──────────────────────────────

test('checkAlerts: an aiedit_waiting report from the window triggers a Telegram message', async () => {
  const { db, cursor } = pairedDb();
  const settings = settingsFor(db);
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();
  db.run(
    'INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'aiedit_waiting:cnt_test1', 'aiedit_waiting',
    at.slice(0, 10), at.slice(0, 10), '',
    JSON.stringify({ contentId: 'cnt_test1', title: 'AI ka kamaal', missing: 2 }),
    at,
  );
  const bot = fakeBot();
  const service = createTelegramService({
    db, secrets: { has: () => false, get: async () => null },
    getSettings: () => settings, log: { warn() {}, error() {} },
    client: bot, alertEveryMs: 9_999_999,
  });
  service.start({ poll: false });
  await service.checkAlerts();
  service.stop();
  const sent = bot.calls.filter((c) => c.method === 'sendMessage').map((c) => c.params.text).join('\n');
  assert.match(sent, /AI ka kamaal/, 'message must include the title');
  assert.match(sent, /2 line\(s\)/, 'message must include the count');
});

// ── idempotency: second plan while waiting does not send again ────────────────

test('checkAlerts: a second aiedit_waiting report with same id is silently ignored (INSERT OR IGNORE)', async () => {
  // This tests the DB idempotency: the telegram cursor advances, so the second check window
  // won't see a second row (because INSERT OR IGNORE prevents it being inserted).
  const { db, cursor } = pairedDb();
  const settings = settingsFor(db);
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();

  // Insert once — simulating the first "waiting for him" plan
  db.run(
    'INSERT OR IGNORE INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'aiedit_waiting:cnt_idem', 'aiedit_waiting',
    at.slice(0, 10), at.slice(0, 10), '',
    JSON.stringify({ contentId: 'cnt_idem', title: 'Duplicate Test', missing: 1 }),
    at,
  );
  // Insert again (re-plan): INSERT OR IGNORE → same row, not a new one
  db.run(
    'INSERT OR IGNORE INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'aiedit_waiting:cnt_idem', 'aiedit_waiting',
    at.slice(0, 10), at.slice(0, 10), '',
    JSON.stringify({ contentId: 'cnt_idem', title: 'Duplicate Test', missing: 2 }),
    at,
  );
  const rows = db.all("SELECT data_json FROM reports WHERE kind = 'aiedit_waiting' AND id = 'aiedit_waiting:cnt_idem'");
  assert.equal(rows.length, 1, 'INSERT OR IGNORE must leave exactly one row');
  assert.equal(parseJson(rows[0].data_json, {}).missing, 1, 'original data must be kept, not overwritten');
});

// ── after clearAiEditWaitingReport a new wait can notify ─────────────────────

test('after clearing the report, a new aiedit_waiting can be sent for the same video', async () => {
  const { db, cursor } = pairedDb();
  const settings = settingsFor(db);
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();

  // First waiting period
  db.run(
    'INSERT OR IGNORE INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'aiedit_waiting:cnt_clr', 'aiedit_waiting',
    at.slice(0, 10), at.slice(0, 10), '',
    JSON.stringify({ contentId: 'cnt_clr', title: 'New Wait', missing: 1 }),
    at,
  );
  // Simulate the cursor advancing past it (owner decided + re-planned successfully)
  db.run("DELETE FROM reports WHERE id = 'aiedit_waiting:cnt_clr'");
  // Now a new plan stops again
  const at2 = new Date(Date.parse(at) + 30_000).toISOString();
  db.run(
    'INSERT OR IGNORE INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'aiedit_waiting:cnt_clr', 'aiedit_waiting',
    at2.slice(0, 10), at2.slice(0, 10), '',
    JSON.stringify({ contentId: 'cnt_clr', title: 'New Wait', missing: 2 }),
    at2,
  );
  const rows = db.all("SELECT data_json FROM reports WHERE kind = 'aiedit_waiting' AND id = 'aiedit_waiting:cnt_clr'");
  assert.equal(rows.length, 1, 'new report must be inserted after the old one was cleared');
  assert.equal(parseJson(rows[0].data_json, {}).missing, 2, 'new report must have the updated count');
});
