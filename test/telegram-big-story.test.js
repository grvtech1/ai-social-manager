// Telegram "badi khabar" alert (src/notify/big-story.js): one message when a story enters the Ideas big-story lane
// (a candidate topic with demand.bigStory he has not seen yet), at most once per story key (health_alerts), only while
// Telegram is paired and on, escaped with tgEscape; a failed send is noted once and never retried. No real Telegram.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { bigStoryText, sendBigStoryAlerts } from '../src/notify/big-story.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { updateSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';
import { PORT } from '../src/config.js';

function topic(db, { title = 'Dots: personal AI agent app launches', key = 'dots', outlets = 4, status = 'candidate', seenAt = null, big = true } = {}) {
  const id = newId('top');
  const demand = {
    story: { key, label: 'Dots' },
    ...(big ? { bigStory: { lane: 'personal AI agents', outlets, from: '2026-10-24T08:00:00Z', to: '2026-10-25T09:00:00Z', seenAt } } : {}),
  };
  db.run(`INSERT INTO topics (id, title, pillar, kind, status, score, demand_json, evidence_ids_json, origin, created_at, updated_at)
    VALUES (?, ?, 'news', 'time_sensitive', ?, 0.8, ?, '[]', 'research', ?, ?)`, id, title, status, JSON.stringify(demand), nowIso(), nowIso());
  return id;
}
const quietLog = () => {
  const lines = [];
  return { lines, warn: (msg, meta) => lines.push([msg, meta]), error: () => {}, info: () => {} };
};

test('the message: the title, why it is big (outlets, 48 h, the lane) in Hinglish, and the link to Ideas; HTML escaped', () => {
  const text = bigStoryText({ title: 'Dots <beta> & "agents"', bigStory: { lane: 'personal AI agents', outlets: 4 } });
  assert.match(text, /Badi khabar/);
  assert.match(text, /Dots &lt;beta&gt; &amp; "agents"/);
  assert.doesNotMatch(text, /<beta>/);
  assert.match(text, /4 trusted outlets/);
  assert.match(text, /48 ghante/);
  assert.match(text, /personal AI agents/);
  assert.match(text, new RegExp(`<a href="http://localhost:${PORT}/#/research">`));
});

test('one message per story: a second tick, or a second topic of the same story, sends nothing new', async () => {
  const db = freshDb();
  topic(db);
  topic(db, { title: 'Dots agent app tops 1M downloads' });
  const sent = [];
  const send = async (text) => { sent.push(text); };
  await sendBigStoryAlerts(db, send, { log: quietLog() });
  await sendBigStoryAlerts(db, send, { log: quietLog() });
  assert.equal(sent.length, 1);
  assert.equal(db.get("SELECT status FROM health_alerts WHERE id = 'bigstory:dots'").status, 'sent');
});

test('only the lane: a story he has already seen, a dismissed one, or one that is not big sends nothing', async () => {
  const db = freshDb();
  topic(db, { key: 'seen', seenAt: '2026-10-25T10:00:00Z' });
  topic(db, { key: 'gone', status: 'dismissed' });
  topic(db, { key: 'small', big: false });
  const sent = [];
  await sendBigStoryAlerts(db, async (t) => { sent.push(t); }, { log: quietLog() });
  assert.equal(sent.length, 0);
});

test('a failed send is noted once, never retried, and the next story still goes', async () => {
  const db = freshDb();
  topic(db, { key: 'first', title: 'First big story' });
  topic(db, { key: 'second', title: 'Second big story', outlets: 3 });
  const log = quietLog();
  const sent = [];
  let calls = 0;
  const send = async (text) => {
    calls += 1;
    if (calls === 1) throw new Error('Telegram sendMessage failed: network');
    sent.push(text);
  };
  await sendBigStoryAlerts(db, send, { log });
  await sendBigStoryAlerts(db, send, { log });
  assert.equal(calls, 2, 'the failed one is not tried again');
  assert.equal(sent.length, 1);
  assert.equal(log.lines.length, 1, 'noted once');
  assert.match(log.lines[0][0], /badi khabar/i);
  assert.deepEqual(db.all("SELECT status FROM health_alerts WHERE source = 'bigstory' ORDER BY status").map((r) => r.status), ['failed', 'sent']);
});

function service(db, settings, calls, { fail = false } = {}) {
  const cursor = new Date(Date.now() - 120_000).toISOString();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)", JSON.stringify({ cursor, pairedAt: cursor }), nowIso());
  return createTelegramService({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings, log: quietLog(),
    client: { call: async (method, params) => { if (fail && /Badi khabar/.test(params.text ?? '')) throw new Error('down'); calls.push({ method, params }); return {}; } }, alertEveryMs: 9_999_999 });
}

test('the alert tick sends it to the paired chat while Telegram is on', async () => {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '77777' } } }, 'test');
  const settings = settingsFor(db);
  topic(db);
  const calls = [];
  const s = service(db, settings, calls);
  s.start({ poll: false });
  await s.checkAlerts();
  await s.checkAlerts();
  s.stop();
  const big = calls.filter((c) => c.method === 'sendMessage' && /Badi khabar/.test(c.params.text));
  assert.equal(big.length, 1);
  assert.equal(big[0].params.chat_id, '77777');
  assert.equal(big[0].params.parse_mode, 'HTML');
});

test('not paired, or Telegram off: nothing is sent and nothing is marked (it goes once he turns it on)', async () => {
  for (const telegram of [{ enabled: true, chatId: null }, { enabled: false, chatId: '77777' }]) {
    const db = freshDb();
    updateSettings(db, { notifications: { telegram } }, 'test');
    const settings = settingsFor(db);
    topic(db);
    const calls = [];
    const s = service(db, settings, calls);
    s.start({ poll: false });
    await s.checkAlerts();
    s.stop();
    assert.equal(calls.filter((c) => /Badi khabar/.test(c.params?.text ?? '')).length, 0, JSON.stringify(telegram));
    assert.equal(db.get("SELECT COUNT(*) AS n FROM health_alerts WHERE source = 'bigstory'").n, 0);
  }
});

test('a Telegram failure in the tick never breaks the other alerts', async () => {
  const db = freshDb();
  updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '77777' } } }, 'test');
  const settings = settingsFor(db);
  topic(db);
  const calls = [];
  const s = service(db, settings, calls, { fail: true });
  s.start({ poll: false });
  await assert.doesNotReject(s.checkAlerts());
  s.stop();
  assert.equal(db.get("SELECT status FROM health_alerts WHERE id = 'bigstory:dots'").status, 'failed');
});
