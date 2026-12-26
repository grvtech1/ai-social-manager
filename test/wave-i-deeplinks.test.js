// Wave I item 6: deep links — health sources carry setup links, Telegram alerts are actionable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { connectionHealth, sendHealthAlerts } from '../src/ops/health.js';
import { alertText } from '../src/notify/messages.js';
import { nowIso } from '../src/core/util.js';

const fakeSecrets = (names = []) => ({
  list: () => names.map((n) => ({ name: n })),
  has: (name) => names.includes(name),
});
const fakeStatfs = (freeGb) => () => ({ bavail: Math.round(freeGb * 1e9), bsize: 1 });
const fakeLastBackup = (result) => () => result;

const goodOpts = {
  statfs: fakeStatfs(10),
  lastBackupFn: fakeLastBackup({ ok: true, at: nowIso() }),
};

test('connectionHealth: every source includes a link field (setup deep link)', () => {
  const db = freshDb();
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json) VALUES ('youtube', 'connected', 'T', '[]')`);
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json) VALUES ('instagram', 'connected', 'T', '[]')`);
  db.run(`INSERT INTO accounts (platform, status, account_name, scopes_json) VALUES ('facebook', 'connected', 'T', '[]')`);
  const sources = connectionHealth(db, fakeSecrets(['kaggle_token_1']), {}, goodOpts);
  for (const s of sources) {
    assert.ok(typeof s.link === 'string' && s.link.length > 0, `source "${s.source}" missing link: ${JSON.stringify(s)}`);
    assert.ok(s.link.startsWith('#/'), `source "${s.source}" link should be a hash route: ${s.link}`);
  }
});

test('connectionHealth: voice source added for openai provider without key → red', () => {
  const db = freshDb();
  const sources = connectionHealth(
    db,
    fakeSecrets([]),
    { production: { voice: { provider: 'openai' } } },
    goodOpts,
  );
  const voice = sources.find((s) => s.source === 'voice');
  assert.ok(voice, 'voice source should exist when provider is openai');
  assert.equal(voice.status, 'red');
  assert.equal(voice.link, '#/setup?tab=production&section=voice');
});

test('connectionHealth: voice source green for openai when key present', () => {
  const db = freshDb();
  const sources = connectionHealth(
    db,
    fakeSecrets(['openai_api_key']),
    { production: { voice: { provider: 'openai' } } },
    goodOpts,
  );
  const voice = sources.find((s) => s.source === 'voice');
  assert.ok(voice, 'voice source should exist');
  assert.equal(voice.status, 'green');
});

test('connectionHealth: voice source not checked for free providers (kokoro/sapi/piper)', () => {
  const db = freshDb();
  for (const provider of ['kokoro', 'sapi', 'piper', 'upload']) {
    const sources = connectionHealth(
      db,
      fakeSecrets([]),
      { production: { voice: { provider } } },
      goodOpts,
    );
    const voice = sources.find((s) => s.source === 'voice');
    assert.ok(!voice || voice.status === 'green', `free provider ${provider} should not add red voice source`);
  }
});

test('sendHealthAlerts: Telegram message includes the source link as an HTML anchor', async () => {
  const db = freshDb();
  const sent = [];
  const sources = [{ source: 'gemini', label: 'Gemini', status: 'red', detail: 'API key missing', link: '#/setup?tab=ai' }];
  await sendHealthAlerts(db, sources, (msg) => { sent.push(msg); return Promise.resolve(); }, { base: 'https://laptop.ts.net' });
  assert.equal(sent.length, 1, 'should send one message');
  assert.ok(sent[0].includes('href="https://laptop.ts.net/#/setup?tab=ai"'), `link not found in: ${sent[0]}`);
});

// app-core finding 7: he reads this on his phone, where "localhost" is the phone itself.
test('sendHealthAlerts: without a phone address there is no link', async () => {
  const db = freshDb();
  const sent = [];
  await sendHealthAlerts(db, [{ source: 'gemini', label: 'Gemini', status: 'red', detail: 'API key missing', link: '#/setup?tab=ai' }], async (msg) => { sent.push(msg); });
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /href=|localhost/);
});

test('alertText: aiedit_waiting deep link points to studio/{contentId}', () => {
  const text = alertText([{ kind: 'aiedit_waiting', title: 'Test', missing: 2, contentId: 'cnt_deeplink99' }]);
  assert.ok(text.includes('#/studio/cnt_deeplink99'), `studio deep link not found in: ${text}`);
});
