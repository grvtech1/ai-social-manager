// R4-W1 (W1-D item 1): the overview warns that a sign-in ends soon ONLY when the app really knows a credential end date
// that needs the owner. Real data (read-only look at data/app.db, 5 Nov 2026):
//   - Instagram: a 60-day token, token_expires_at = its real end; the daily job renews it from 20 days before the end.
//   - YouTube:   token_expires_at is the 1-hour ACCESS token (already "ended" most of the time, renewed on use): never an alert.
//   - Facebook:  a page token that does not end; token_expires_at is null.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import * as apiCore from '../src/web/api-core.js';
import * as health from '../src/ops/health.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-05T06:00:00Z');
const at = (ms) => new Date(ms).toISOString();
const ending = (platform, account, tz = 'UTC') => apiCore.signInEndingAlert(platform, account, NOW, tz);

test('Instagram ending in 2 days: a warn that names the day and says what to do', () => {
  const a = ending('instagram', { status: 'connected', token_expires_at: at(NOW + 2 * DAY + 3600_000) });
  assert.deepEqual(a, { level: 'warn', text: 'Instagram sign-in ends Sat 7 Nov. Reconnect now; it takes about 1 minute.', action: 'publishing' });
});

test('the day is told in the owner\'s time zone, not UTC', () => {
  // 7 Nov 20:00 UTC is already Sunday 8 Nov, 01:30 in India.
  const a = ending('instagram', { status: 'connected', token_expires_at: '2026-11-07T20:00:00Z' }, 'Asia/Kolkata');
  assert.match(a.text, /^Instagram sign-in ends Sun 8 Nov\. /);
});

test('Instagram ending in 5 days: a warn too (the window is the same 7 days the Telegram connection doctor uses)', () => {
  const a = ending('instagram', { status: 'connected', token_expires_at: at(NOW + 5 * DAY) });
  assert.equal(a?.level, 'warn');
  assert.match(a.text, /^Instagram sign-in ends Tue 10 Nov\. /);
});

test('Instagram ending in 8 days or more: nothing yet (the daily job renews it from 20 days before the end)', () => {
  assert.equal(ending('instagram', { status: 'connected', token_expires_at: at(NOW + 8 * DAY) }), null);
  assert.equal(ending('instagram', { status: 'connected', token_expires_at: at(NOW + 46 * DAY) }), null, 'the real account today: 46 days left');
});

// R4-W1 W1-D F2: ONE window. api-core uses the very constant health.js uses for its Telegram "token expires in Nd" warning.
test('the window is health.js WARN_EXPIRY_DAYS (7), the same exported constant api-core uses', () => {
  assert.equal(health.WARN_EXPIRY_DAYS, 7);
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'web', 'api-core.js'), 'utf8');
  assert.match(src, /import \{[^}]*\bWARN_EXPIRY_DAYS\b[^}]*\} from '\.\.\/ops\/health\.js'/, 'imported, not copied');
  assert.doesNotMatch(src, /(const|let) \w*WARN\w*DAYS\s*=\s*\d/, 'no second number');
  const edge = (ms) => ending('instagram', { status: 'connected', token_expires_at: at(NOW + ms) });
  assert.equal(edge(health.WARN_EXPIRY_DAYS * DAY)?.level, 'warn', 'follows the constant, not a copy');
  assert.equal(edge(health.WARN_EXPIRY_DAYS * DAY + 1000), null);
});

// R4-W1 W1-D F3: the edges.
test('boundaries: exactly 7 days left is a warn, exactly now is danger, one second past 7 days is nothing', () => {
  const edge = (ms) => ending('instagram', { status: 'connected', token_expires_at: at(NOW + ms) });
  assert.equal(edge(7 * DAY)?.level, 'warn');
  assert.equal(edge(7 * DAY + 1000), null);
  assert.equal(edge(1000)?.level, 'warn', 'one second left');
  assert.equal(edge(0)?.level, 'danger', 'ends exactly now');
  assert.equal(edge(-1000)?.level, 'danger');
});

// R4-W1 W1-D F1: Node's en-GB writes September as "Sept"; the label must say "Sep" like the other months say 3 letters.
test('a September date reads "Sep" (fixed date, so this test never rots)', () => {
  const a = apiCore.signInEndingAlert('instagram', { status: 'connected', token_expires_at: '2026-09-12T08:00:00Z' }, Date.parse('2026-09-10T00:00:00Z'), 'UTC');
  assert.equal(a.text, 'Instagram sign-in ends Sat 12 Sep. Reconnect now; it takes about 1 minute.');
});

test('Instagram whose end date has passed while the status still says connected: danger', () => {
  const a = ending('instagram', { status: 'connected', token_expires_at: at(NOW - 3600_000) });
  assert.deepEqual(a, { level: 'danger', text: 'Instagram sign-in has ended. Reconnect now; it takes about 1 minute.', action: 'publishing' });
});

test('YouTube: the 1-hour access token (past or near) never raises a sign-in alert', () => {
  assert.equal(ending('youtube', { status: 'connected', token_expires_at: at(NOW - 0.05 * DAY) }), null, 'the real row today: ended 1 h ago');
  assert.equal(ending('youtube', { status: 'connected', token_expires_at: at(NOW + 3600_000) }), null, 'ending in 1 hour');
});

test('Facebook (no end date) and an Instagram without or with an unreadable date: no alert, nothing invented', () => {
  assert.equal(ending('facebook', { status: 'connected', token_expires_at: null }), null);
  assert.equal(ending('instagram', { status: 'connected', token_expires_at: null }), null);
  assert.equal(ending('instagram', { status: 'connected', token_expires_at: 'not a date' }), null);
});

test('an account that is not connected is left to the existing "expired / error" alert (no second alert)', () => {
  for (const status of ['expired', 'error', 'disconnected']) {
    assert.equal(ending('instagram', { status, token_expires_at: at(NOW + DAY) }), null, status);
  }
});

test('the alert never carries a token, an account id or a name', () => {
  const a = ending('instagram', { status: 'connected', account_id: 'ig_ACCOUNT_ID_998877', account_name: 'secret_handle', token_expires_at: at(NOW + DAY), details: { token: 'TOKEN_abc' } });
  const raw = JSON.stringify(a);
  assert.doesNotMatch(raw, /998877|secret_handle|TOKEN_abc|ig_/);
});

// ── the real /api/overview route ────────────────────────────────────────────
function overviewAlerts(db) {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  apiCore.registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: { info: () => {}, warn: () => {} } });
  let body = null;
  const res = { writeHead: () => {}, end: (b) => { body = JSON.parse(b); } };
  routes['get /api/overview']({}, res, {}, new URL('http://127.0.0.1/api/overview'));
  return body.data.alerts;
}

test('/api/overview: an Instagram token ending in 2 days adds one warn that links to the Accounts page; YouTube\'s ended access token adds none', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17841400000000000', account_name: 'someone', token_expires_at: at(Date.now() + 2 * DAY) });
  saveAccount(db, 'youtube', { status: 'connected', account_id: 'UC_channel', token_expires_at: at(Date.now() - 3600_000) });
  saveAccount(db, 'facebook', { status: 'connected', account_id: 'page1', token_expires_at: null });
  const signIn = overviewAlerts(db).filter((a) => /sign-in/.test(a.text));
  assert.equal(signIn.length, 1);
  assert.equal(signIn[0].level, 'warn');
  assert.equal(signIn[0].action, 'publishing');
  assert.match(signIn[0].text, /^Instagram sign-in ends [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}\. Reconnect now; it takes about 1 minute\.$/);
  assert.doesNotMatch(JSON.stringify(signIn), /17841400000000000|someone|UC_channel/);
  db.close();
});

test('/api/overview: nothing about sign-in while the tokens are fine', () => {
  const db = freshDb();
  saveAccount(db, 'instagram', { status: 'connected', token_expires_at: at(Date.now() + 40 * DAY) });
  assert.equal(overviewAlerts(db).filter((a) => /sign-in/.test(a.text)).length, 0);
  db.close();
});
