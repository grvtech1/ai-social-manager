// After a lost upload, a server error or no answer from YouTube means "ask again": never "not there", never a second upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { reconcilePost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';

const secrets = { has: () => false, get: async () => null, setJson: async () => {}, getJson: async (k) => (k === 'youtube_tokens' ? { refresh_token: 'r', access_token: 'a', expires_at: Date.now() + 3_600_000 } : null) };

/** A post whose upload was lost on the way: only the upload session's address is known. */
async function lost() {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube'] } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.upload], account_id: 'UC_x', account_name: 'Channel', details: { uploadsPlaylist: 'UU_x' } });
  const item = createContentItem(db, { title: 'Lost upload', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [id] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post'");
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?", JSON.stringify({ uri: 'https://upload.example/session-1', size: 100 }), id);
  const sends = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post' AND status = 'queued'").n;
  return { db, settings, id, sends, check: () => reconcilePost({ db, secrets, settings, postId: id }) };
}

/** YouTube: the session answers with `session()`, the channel's uploads list is empty. */
function youtube(t, session) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('https://upload.example/')) return session();
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  });
  return calls;
}

const unsure = [
  ['a 500', () => new Response('oops', { status: 500 })],
  ['a 503', () => new Response('', { status: 503 })],
  ['a 429', () => new Response('', { status: 429 })],
  ['no answer', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }],
];

for (const [name, session] of unsure) {
  test(`${name} from the upload session: asked again later, nothing is sent`, async (t) => {
    const w = await lost();
    const calls = youtube(t, session);
    await assert.rejects(w.check, (err) => err.retryable === true);
    assert.equal(w.sends(), 0);
    assert.equal(w.db.get('SELECT state FROM posts WHERE id = ?', w.id).state, 'needs_reconciliation');
    assert.equal(calls.length, 1, 'the channel is not searched on a guess');
  });
}

test('a session YouTube no longer knows is still looked up on the channel, as before', async (t) => {
  const w = await lost();
  const calls = youtube(t, () => new Response('', { status: 404 }));
  await w.check();
  assert.ok(calls.some((u) => u.includes('playlistItems')));
  assert.equal(w.sends(), 1);
});

test('an open session is resumed, as before', async (t) => {
  const w = await lost();
  youtube(t, () => new Response('', { status: 308 }));
  await w.check();
  assert.equal(w.sends(), 1);
});
