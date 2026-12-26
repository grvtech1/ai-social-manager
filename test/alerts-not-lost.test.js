// News for his phone is not lost when a send or a write fails, and he hears when the background work stands still.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { updateSettings, updateOps } from '../src/core/settings.js';
import { connectionHealth } from '../src/ops/health.js';
import { newId, nowIso } from '../src/core/util.js';

const SAID = 'The app could not save its work. Free some disk space.';
const secrets = { has: () => false, get: async () => null, list: () => [] };
const stopped = () => ({ running: true, lastLoopAt: Date.now(), current: null, lastProblem: { at: Date.now(), text: SAID } });

/** A database with a paired phone and one piece of news (a backup copy that failed) since the last look. */
function phone() {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '77777' } } }, 'test');
  const cursor = new Date(Date.now() - 120_000).toISOString();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)", JSON.stringify({ cursor, pairedAt: cursor }), nowIso());
  const at = new Date(Date.parse(cursor) + 10_000).toISOString();
  db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    newId('rep'), 'backup_copy_failed', at.slice(0, 10), at.slice(0, 10), 'x', JSON.stringify({ dir: 'D:\\Backups', error: 'folder missing' }), at);
  return db;
}

/** `refuse(text)` returns the error a send throws, or nothing. */
function service(db, { refuse = () => null, workerStatus, dbSeen = db } = {}) {
  const sent = [];
  const client = { call: async (method, params) => {
    if (method !== 'sendMessage') return {};
    const err = refuse(params.text);
    if (err) throw err;
    sent.push(params.text);
    return {};
  } };
  const settings = settingsFor(db);
  const bot = createTelegramService({ db: dbSeen, secrets, getSettings: () => settings, log: { info() {}, warn() {}, error() {} }, client, alertEveryMs: 9_999_999, workerStatus });
  const check = async () => { bot.start({ poll: false }); try { await bot.checkAlerts(); } finally { bot.stop(); } };
  return { sent, check };
}
const news = (sent) => sent.filter((t) => t.includes('D:\\Backups'));

test('a send that fails comes again at the next check, and once only', async () => {
  let offline = true;
  const { sent, check } = service(phone(), { refuse: () => (offline ? new Error('network down') : null) });
  await check();
  offline = false;
  await check();
  await check();
  assert.equal(news(sent).length, 1);
});

test('a text Telegram refuses is replaced by one short line and does not come again', async () => {
  const tried = [];
  const refuse = (text) => { tried.push(text); return text.includes('D:\\Backups') ? Object.assign(new Error('Bad Request'), { httpStatus: 400 }) : null; };
  const { sent, check } = service(phone(), { refuse });
  await check();
  await check();
  assert.deepEqual(sent.filter((t) => /happened/.test(t)), ['1 thing happened. Open the app to see it.']);
  assert.equal(tried.filter((t) => t.includes('D:\\Backups')).length, 1);
});

test('work that stands still is told once a day; work he paused is not a fault', async () => {
  const db = phone();
  const { sent, check } = service(db, { workerStatus: stopped });
  updateOps(db, { paused: { worker: true } }, 'test');
  await check();
  assert.equal(sent.some((t) => t.includes('Background work')), false);
  updateOps(db, { paused: { worker: false } }, 'test');
  await check();
  await check();
  const told = sent.filter((t) => t.includes('Background work'));
  assert.equal(told.length, 1);
  assert.match(told[0], /🔴 <b>Background work<\/b>: The app could not save its work\. Free some disk space\. /);
});

test('when nothing can be written (a full disk) he still gets each message once', async () => {
  const db = phone();
  const full = () => { throw Object.assign(new Error('database or disk is full'), { errcode: 13 }); };
  const readOnly = { ...db, run: (sql, ...p) => (/INSERT (OR IGNORE )?INTO (settings|health_alerts)/.test(sql) ? full() : db.run(sql, ...p)) };
  const { sent, check } = service(db, { workerStatus: stopped, dbSeen: readOnly });
  await check();
  await check();
  assert.equal(news(sent).length, 1);
  assert.equal(sent.filter((t) => t.includes('Background work')).length, 1);
});

test('the health list has a "Background work" line when the worker is asked', () => {
  const db = freshDb();
  const quiet = { statfs: () => ({ bavail: 100e9, bsize: 1 }), lastBackupFn: () => ({ ok: true, at: nowIso() }) };
  assert.equal(connectionHealth(db, secrets, {}, quiet).some((s) => s.source === 'worker'), false);
  const line = connectionHealth(db, secrets, {}, { ...quiet, workerStatus: stopped }).find((s) => s.source === 'worker');
  assert.deepEqual(line, { link: '#/operations', source: 'worker', label: 'Background work', status: 'red', detail: SAID });
  const fine = connectionHealth(db, secrets, {}, { ...quiet, workerStatus: () => ({ running: true, lastLoopAt: Date.now(), current: null }) }).find((s) => s.source === 'worker');
  assert.equal(fine.status, 'green');
});
