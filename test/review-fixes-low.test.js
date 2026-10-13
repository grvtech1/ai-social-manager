// Review fixes 2026-10-14 (the LOW items): replies held by the emergency stop and sent only with the permission to
// reply, Instagram's public base URL named on this PC only, the share listener open only in public_url mode, and a
// warning when an account can still post while publishing is "Export only".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { sendReply } from '../src/community/comments.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { updateOps, updateSettings } from '../src/core/settings.js';
import { LOCAL_ONLY_SETTINGS, publicBaseOrigin } from '../src/core/local-tools.js';
import { createShareListener } from '../src/publishing/share-listener.js';
import { registerCore } from '../src/web/api-core.js';

const quiet = { info: () => {}, warn: () => {} };

function approvedReply(db, platform) {
  const id = `cmt_${platform}_${Math.random().toString(36).slice(2, 8)}`;
  db.run(
    `INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply)
     VALUES (?, ?, NULL, ?, 'viewer', 'kaise kare?', ?, ?, 'question', 'approved', 'api', 'Aise karo.')`,
    id, platform, `r_${id}`, new Date().toISOString(), new Date().toISOString(),
  );
  return id;
}

const statusOf = (db, id) => db.get('SELECT status FROM comments WHERE id = ?', id).status;

test('the emergency stop and the publishing pause hold an approved reply (it stays approved)', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const id = approvedReply(db, 'youtube');
  updateOps(db, { emergencyStop: true });
  await assert.rejects(sendReply({ db, secrets: null, settings, commentId: id }), (err) => err.paused === true && /Emergency stop/.test(err.message));
  assert.equal(statusOf(db, id), 'approved');
  updateOps(db, { emergencyStop: false, paused: { publishing: true } });
  await assert.rejects(sendReply({ db, secrets: null, settings, commentId: id }), (err) => err.paused === true && /paused/.test(err.message));
  assert.equal(statusOf(db, id), 'approved');
  db.close();
});

test('a reply is sent only by an account connected with permission to reply', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.analytics] });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_basic'] });
  for (const platform of ['youtube', 'instagram']) {
    const id = approvedReply(db, platform);
    await assert.rejects(sendReply({ db, secrets: null, settings, commentId: id }), (err) => err.code === 'missing_requirement' && /permission to reply/.test(err.message) && /Draft replies/.test(err.hint));
    assert.equal(statusOf(db, id), 'approved', 'nothing was claimed');
  }
  // With the permission the gate lets it through (it then needs the token, which this test does not have).
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.comments] });
  const id = approvedReply(db, 'youtube');
  const secrets = { get: async () => null };
  await assert.rejects(sendReply({ db, secrets, settings, commentId: id }), (err) => !/permission to reply/.test(err.message));
  assert.equal(statusOf(db, id), 'approved', 'a failed send goes back to approved');
  db.close();
});

test('Instagram public base URL comes only from data/local-tools.json, as a plain https origin (fails closed)', () => {
  const file = path.join(paths.data, 'local-tools.json');
  const named = (publicBaseUrl) => fs.writeFileSync(file, JSON.stringify({ publicBaseUrl }));
  try {
    fs.rmSync(file, { force: true });
    assert.throws(() => publicBaseOrigin(), (err) => err.code === 'missing_requirement' && /local-tools\.json/.test(err.hint));
    for (const [value, origin] of [['https://my-laptop.tail1234.ts.net', 'https://my-laptop.tail1234.ts.net'], ['https://abc-def.trycloudflare.com/', 'https://abc-def.trycloudflare.com'], ['https://videos.example.in:443', 'https://videos.example.in']]) {
      named(value);
      assert.equal(publicBaseOrigin(), origin, value);
    }
    // Values that parse differently in different URL parsers, or carry more than an origin, are refused.
    for (const bad of ['http://x.ts.net', 'https://attacker.com x.ts.net', 'https://attacker.com:99999', 'https://attacker.com@', 'https://x.ts.net\\@attacker.com',
      'https://user:pw@x.ts.net', 'https://x.ts.net/path', 'https://x.ts.net/?q=1', 'https://x.ts.net/#h', 'https://x.ts.net:8443', 'https://x.ts.net.', 'https://localhost', 'not a url']) {
      named(bad);
      assert.throws(() => publicBaseOrigin(), (err) => err.code === 'local_only', bad);
    }
  } finally {
    fs.rmSync(file, { force: true });
  }
  assert.ok(LOCAL_ONLY_SETTINGS.some((k) => k.join('.') === 'publishing.instagram.publicBaseUrl'), 'the dashboard cannot set it');
});

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('the share listener is open only while the Instagram upload method is public_url', async () => {
  const db = freshDb();
  const port = await freePort();
  const listener = createShareListener({ db, port, host: '127.0.0.1', mediaDir: paths.media, log: quiet });
  const url = `http://127.0.0.1:${port}`;
  const method = (uploadMethod) => ({ publishing: { instagram: { uploadMethod } } });
  try {
    listener.sync(method('resumable'));
    assert.equal(listener.isOpen(), false);
    await assert.rejects(fetch(`${url}/`));
    listener.sync(method('public_url'));
    await until(() => listener.isOpen());
    assert.equal((await fetch(`${url}/api/settings`)).status, 404, 'never the API');
    assert.equal((await fetch(`${url}/share/${'a'.repeat(43)}`)).status, 404, 'unknown token');
    listener.sync(method('resumable'));
    assert.equal(listener.isOpen(), false);
    await until(async () => fetch(`${url}/`).then(() => false, () => true));
  } finally {
    listener.close();
    db.close();
  }
});

async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

test('turned off and on again while a download still runs, the share listener reopens once it is done', async () => {
  const db = freshDb();
  const port = await freePort();
  const listener = createShareListener({ db, port, host: '127.0.0.1', mediaDir: paths.media, log: quiet });
  const method = (uploadMethod) => ({ publishing: { instagram: { uploadMethod } } });
  try {
    listener.sync(method('public_url'));
    await until(() => listener.isOpen());
    // A connection in the middle of a request (like Instagram fetching a video) holds the old listener's port.
    const busy = net.connect(port, '127.0.0.1');
    await new Promise((r) => busy.once('connect', r));
    busy.write('GET /share/');
    await new Promise((r) => setTimeout(r, 50));
    listener.sync(method('resumable'));
    listener.sync(method('public_url'));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(listener.isOpen(), false, 'waits for the running download');
    busy.destroy();
    await until(() => listener.isOpen());
    assert.equal((await fetch(`http://127.0.0.1:${port}/share/${'b'.repeat(43)}`)).status, 404, 'serving again');
  } finally {
    listener.close();
    db.close();
  }
});

function overview(db) {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: quiet });
  let body = null;
  const res = { writeHead: () => {}, end: (b) => { body = JSON.parse(b); } };
  routes['get /api/overview']({}, res, {}, new URL('http://127.0.0.1/api/overview'));
  return body.data.alerts;
}

test('the overview warns when an account can still post while publishing is "Export only"', () => {
  const db = freshDb();
  updateSettings(db, { publishing: { mode: 'export_only' } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.upload] });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_basic'] });
  const warned = overview(db).filter((a) => /still has permission to post/.test(a.text));
  assert.deepEqual(warned.map((a) => a.text.split(' ')[0]), ['youtube']);
  updateSettings(db, { publishing: { mode: 'publish_approved' } });
  assert.equal(overview(db).filter((a) => /still has permission to post/.test(a.text)).length, 0, 'fine while publishing is on');
  db.close();
});
