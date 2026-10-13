// Review fixes 13 Oct 2026: the Telegram overflow line is its own clean line (no "⚠️ … : " left-overs), and a failed
// second backup copy (Google Drive / OneDrive folder) reaches his phone instead of failing quietly every night.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { alertText } from '../src/notify/messages.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { updateSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';

test('an overflow line is plain text: no warning sign, no empty title or trailing colon', () => {
  const text = alertText([{ kind: 'more', text: '…and 7 more failed jobs (Operations → Jobs)' }]);
  assert.match(text, /…and 7 more failed jobs \(Operations → Jobs\)/);
  assert.doesNotMatch(text, /⚠️|<b><\/b>|: $/m);
});

test('a failed backup copy names the folder and the reason, and says the laptop copy is fine', () => {
  const text = alertText([{ kind: 'backup_copy', dir: 'G:\\My Drive\\ai-popup-backups', error: 'not enough space' }]);
  assert.match(text, /backup copy to <b>G:\\My Drive\\ai-popup-backups<\/b> failed: not enough space/);
  assert.match(text, /laptop is fine/);
});

test('a very long alert stays under Telegram\'s limit and is cut between lines, never inside a tag', () => {
  const events = Array.from({ length: 40 }, (_, i) => ({ kind: 'job', type: `task.${i}`, status: 'failed', error: 'x'.repeat(200) }));
  const text = alertText(events);
  assert.ok(text.length <= 4096, `length ${text.length}`);
  assert.match(text, /more in the app \(Operations\)\.$/);
  assert.equal((text.match(/<b>/g) ?? []).length, (text.match(/<\/b>/g) ?? []).length, 'every <b> is closed');
});

test('checkAlerts sends a backup_copy_failed report from the window to the paired chat', async () => {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '77777' } } }, 'test');
  const settings = settingsFor(db);
  const cursor = new Date(Date.now() - 120_000).toISOString();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)", JSON.stringify({ cursor, pairedAt: cursor }), nowIso());
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rep'), 'backup_copy_failed', at.slice(0, 10), at.slice(0, 10), 'x', JSON.stringify({ dir: 'D:\\Backups', error: 'folder missing' }), at);
  const calls = [];
  const service = createTelegramService({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings,
    log: { warn() {}, error() {} }, client: { call: async (method, params) => { calls.push({ method, params }); return {}; } }, alertEveryMs: 9_999_999 });
  service.start({ poll: false });
  await service.checkAlerts();
  service.stop();
  const sent = calls.filter((c) => c.method === 'sendMessage').map((c) => c.params.text).join('\n');
  assert.match(sent, /backup copy to <b>D:\\Backups<\/b> failed: folder missing/);
});
