// Instagram through the Facebook Page: the two extra permissions are asked for but never required, and the Page's linked
// Instagram account is kept with the Facebook account. The Graph API is SIMULATED by a local mock server.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { getAccount } from '../src/publishing/oauth.js';

const TOKEN = `EAApage${'a'.repeat(60)}`;
const POSTING = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
const WITH_INSTAGRAM = [...POSTING, 'instagram_basic', 'instagram_content_publish'];
const LINKED = { id: '17840001', username: 'my_page' };

/** A Page with id 333 whose token has `state.scopes`; `state.linked` is the answer about the linked Instagram account. */
async function connected(state) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const fields = url.searchParams.get('fields') ?? '';
    seen.push(`${url.pathname}?${fields}`);
    const send = (json, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (url.pathname === '/debug_token') return send({ data: { is_valid: true, type: 'PAGE', profile_id: '333', scopes: state.scopes, expires_at: 0 } });
    if (fields.startsWith('instagram_business_account')) return state.linked?.http ? send({ error: { message: 'no', code: 100 } }, state.linked.http) : send({ id: '333', ...(state.linked ? { instagram_business_account: state.linked } : {}) });
    return send({ id: '333', name: 'My Page', link: 'https://www.facebook.com/mypage' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.ASM_TEST_FB_GRAPH = `http://127.0.0.1:${server.address().port}`;
  const fb = await import(`../src/publishing/facebook.js?connect=${Date.now()}-${Math.random()}`);
  const store = { facebook_app_id: '1', facebook_app_secret: 's' };
  const secrets = { get: async (k) => store[k] ?? null, getJson: async (k) => store[k] ?? null, setJson: async (k, v) => { store[k] = v; }, remove: (k) => { delete store[k]; } };
  const db = freshDb('ig-direct-connect');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const account = await fb.facebookConnectWithToken({ db, secrets, settings, token: TOKEN });
  return { fb, db, secrets, settings, account, seen, close: () => { server.close(); db.close(); } };
}

test('connect: the Page\'s linked Instagram account is kept with the Facebook account', async () => {
  const w = await connected({ scopes: WITH_INSTAGRAM, linked: LINKED });
  try {
    assert.deepEqual(w.account.details.instagram, LINKED);
    assert.equal(w.account.details.link, 'https://www.facebook.com/mypage', 'what was kept before stays');
    assert.ok(w.fb.facebookScopes(w.settings).includes('instagram_basic') && w.fb.facebookScopes(w.settings).includes('instagram_content_publish'));
    assert.ok(!w.fb.facebookScopes(settingsFor(w.db, { publishing: { mode: 'export_only' } })).some((s) => s.startsWith('instagram_')), 'Export only asks for less');
  } finally { w.close(); }
});

test('connect: a token without the Instagram permissions connects as before, and Facebook is not asked anything new', async () => {
  const w = await connected({ scopes: POSTING, linked: LINKED });
  try {
    assert.equal(w.account.status, 'connected');
    assert.equal(w.account.details.instagram, undefined);
    assert.equal(await w.fb.facebookCheck(w), 'token ok');
    assert.deepEqual(w.seen.filter((s) => s.includes('instagram')), []);
  } finally { w.close(); }
});

test('connect: when the linked account cannot be read, or there is none, the Page is connected all the same', async () => {
  for (const linked of [{ http: 400 }, { http: 500 }, null, { id: 'not a number' }]) {
    const w = await connected({ scopes: WITH_INSTAGRAM, linked });
    try {
      assert.equal(w.account.status, 'connected');
      assert.equal(w.account.details.instagram, null);
    } finally { w.close(); }
  }
});

test('the daily check reads the link again: a new link and a removed link are kept, a failed read changes nothing', async () => {
  const state = { scopes: WITH_INSTAGRAM, linked: null };
  const w = await connected(state);
  const linkedNow = async () => { await w.fb.facebookCheck(w); return getAccount(w.db, 'facebook').details; };
  try {
    state.linked = LINKED;
    assert.deepEqual((await linkedNow()).instagram, LINKED);
    state.linked = { http: 500 };
    assert.deepEqual(await linkedNow(), { link: 'https://www.facebook.com/mypage', tasks: null, instagram: LINKED });
    state.linked = null;
    assert.equal((await linkedNow()).instagram, null);
  } finally { w.close(); }
});
