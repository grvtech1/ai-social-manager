// R4-W1 (W1-D item 2): the overview's alert texts say what is off and what to do, in plain English
// (no setting names like "paidGeneration", no "post(s)", no raw states like "needs_reconciliation", no raw error text).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { updateOps, updateSettings } from '../src/core/settings.js';
import { localDate } from '../src/core/util.js';
import { registerCore } from '../src/web/api-core.js';

function overviewAlerts(db) {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: { info: () => {}, warn: () => {} } });
  let body = null;
  const res = { writeHead: () => {}, end: (b) => { body = JSON.parse(b); } };
  routes['get /api/overview']({}, res, {}, new URL('http://127.0.0.1/api/overview'));
  return body.data.alerts;
}
const texts = (db) => overviewAlerts(db).map((a) => a.text);
const iso = (ms) => new Date(ms).toISOString();

test('each paused switch gets a plain sentence that says what to do (and where)', () => {
  const db = freshDb();
  updateOps(db, { paused: { worker: true, scheduler: true, paidGeneration: true, publishing: true } });
  const t = texts(db);
  assert.ok(t.includes('Background work is paused. Resume it on the System page.'), t.join(' | '));
  assert.ok(t.includes('Daily automatic work (research, drafts, backups) is paused. Resume it on the System page.'));
  assert.ok(t.includes('Paid AI features are paused. Turn them on in System when you want them.'));
  assert.ok(t.includes('Publishing is paused. Nothing goes live until you resume it on the System page.'));
  assert.ok(!t.some((x) => /paidGeneration|^worker |^scheduler /.test(x)), 'no setting names');
  db.close();
});

test('an expired or failing sign-in says it in plain words, without the raw error', () => {
  const db = freshDb();
  saveAccount(db, 'youtube', { status: 'expired', last_error: 'invalid_grant: Token has been expired or revoked' });
  saveAccount(db, 'instagram', { status: 'error', last_error: '{"error":{"code":190,"fbtrace_id":"AbC123"}}' });
  const a = overviewAlerts(db);
  assert.deepEqual(a.filter((x) => /YouTube|Instagram/.test(x.text)).map((x) => [x.level, x.text, x.action]), [
    ['danger', 'YouTube sign-in has ended. Reconnect now; it takes about 1 minute.', 'publishing'],
    ['danger', 'Instagram has a connection problem. Reconnect it on the Accounts page.', 'publishing'],
  ]);
  assert.doesNotMatch(JSON.stringify(a), /invalid_grant|fbtrace|190/);
  db.close();
});

test('the "can still post" warning names the platform properly and keeps its meaning', () => {
  const db = freshDb();
  updateSettings(db, { publishing: { mode: 'export_only' } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.upload] });
  const warned = overviewAlerts(db).filter((a) => /still has permission to post/.test(a.text));
  assert.deepEqual(warned.map((a) => a.text), ['YouTube still has permission to post, but Publishing is set to "Export only". Disconnect it and connect again to keep it read-only.']);
  db.close();
});

test('post, job and spending alerts read as sentences, never "post(s)" or raw states', () => {
  const db = freshDb();
  const now = iso(Date.now());
  const post = (id, state) => db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'ap', ?, 'api', ?, ?)`,
    id, `c_${id}`, `v_${id}`, state, now, now,
  );
  post('p1', 'failed'); post('p2', 'failed'); post('p3', 'needs_reconciliation'); post('p4', 'held_for_review');
  const job = (id, status) => db.run(
    `INSERT INTO jobs (id, type, status, run_after, created_at, updated_at) VALUES (?, 'x.test', ?, ?, ?, ?)`, id, status, now, now, now,
  );
  job('j1', 'paused'); job('j2', 'failed'); job('j3', 'failed');
  const tz = settingsFor(db).publishing.timezone;
  db.run(`INSERT INTO cost_ledger (at, day, month, provider, operation, estimated_usd) VALUES (?, ?, ?, 'test', 'test', 5000)`, now, localDate(new Date(), tz), localDate(new Date(), tz).slice(0, 7));
  const t = texts(db);
  assert.ok(t.includes('Posts that failed: 2.'), t.join(' | '));
  assert.ok(t.includes('Posts that need a check: 1.'));
  assert.ok(t.includes('Posts held for your review: 1.'));
  assert.ok(t.includes('Background jobs on hold: 1. Work is paused or a spending limit was reached.'));
  assert.ok(t.includes('Background jobs that failed in the last 24 hours: 2.'));
  assert.ok(t.some((x) => /^You have used \$[\d.]+ of your \$[\d.]+ daily AI limit\.$/.test(x)), t.join(' | '));
  assert.ok(!t.some((x) => /\(s\)|needs_reconciliation|held_for_review|last 24 h\b/.test(x)), 'no leftover technical wording');
  db.close();
});
