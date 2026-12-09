// Every publish attempt that does not end with the post live leaves a trace per platform, also when it stops BEFORE
// anything is sent (token, hold, pause) and when the other platform's failure takes the one note on the post. Run
// through the real job handlers and worker. Instagram and Facebook are a local mock server; any other address is refused.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';

const graph = { calls: [], script: {} };
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const raw = Buffer.concat(chunks).toString();
    const body = new URLSearchParams(req.headers['content-type']?.includes('urlencoded') ? raw : '');
    const what = url.pathname.endsWith('/media_publish') ? 'igPublish'
      : req.method === 'POST' && url.pathname.endsWith('/17840000/media') ? (body.get('media_type') ? 'igCarousel' : 'igItem')
        : url.pathname.endsWith('/111/photos') ? 'fbPhoto' : url.pathname.endsWith('/111/feed') ? 'fbPost' : 'read';
    graph.calls.push(what);
    const send = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const planned = graph.script[what];
    if (planned === 'drop') return req.socket.destroy();
    if (planned) return send({ error: planned.error }, planned.status ?? 400);
    if (what === 'igItem') return send({ id: `item${graph.calls.length}` });
    if (what === 'igCarousel') return send({ id: 'car1' });
    if (what === 'igPublish') return send({ id: 'media900' });
    if (what === 'fbPhoto') return send({ id: `90${graph.calls.length}` });
    if (what === 'fbPost') return send({ id: '111_222' });
    if (url.pathname.endsWith('/content_publishing_limit')) return send({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
    if (url.pathname.endsWith('/media900')) return send({ id: 'media900', permalink: 'https://www.instagram.com/p/ABC/' });
    if (url.pathname.endsWith('/111_222')) return send({ permalink_url: 'https://www.facebook.com/111/posts/222' });
    return send({ status_code: 'FINISHED' });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, { ASM_TEST_IG_GRAPH: base, ASM_TEST_FB_GRAPH: base, ASM_TEST_IG_POLL_MS: '5' });
const realFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => (String(url).startsWith(base) ? realFetch(url, opts) : Promise.reject(new Error(`test: no network (${url})`)));
after(() => { globalThis.fetch = realFetch; server.close(); });

const { createHandlers } = await import('../src/jobs/handlers.js');
const { createWorker } = await import('../src/jobs/worker.js');
const { enqueue } = await import('../src/jobs/queue.js');
const { saveAccount } = await import('../src/publishing/oauth.js');
const { updateOps } = await import('../src/core/settings.js');
const { makeImagePost, publishImagePostAll } = await import('../src/imageposts/jobs.js');
const { approveImagePost, createImagePost, getImagePost, markPosted, updateCaption } = await import('../src/imageposts/store.js');
const { summary } = await import('../src/web/api-imageposts.js');

const CAPTION = 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?';
const workAi = async () => ({
  provider: 'fake', model: 'f', usd: 0,
  data: {
    title: 'Excel formula',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
      { type: 'steps', heading: 'Kaise', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
      { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam, B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
      { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
    ],
    caption: CAPTION, hashtags: ['#AI', '#Excel'],
  },
});
const GOOD = Date.now() + 30 * 86_400_000;
const tunnel = { available: () => true, acquire: async () => ({ origin: 'https://x.trycloudflare.com', release() {} }) };

/** An approved post, both accounts connected; `news: true` gives it a source whose saved record is gone (it is held at publish). */
async function world(name, { news = false } = {}) {
  graph.calls.length = 0;
  graph.script = {};
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const tokens = {
    instagram_tokens: { access_token: 'tok', user_id: '17840000', expires_at: GOOD },
    facebook_tokens: { page_token: 'EAApage', page_id: '111', page_name: 'AI PopUp' },
  };
  const secrets = { has: () => false, get: async () => null, getJson: async (k) => tokens[k] ?? null, setJson: async () => {} };
  const connect = () => {
    saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
    saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], token_expires_at: null, last_error: null });
  };
  connect();
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  if (news) {
    const spec = { ...getImagePost(db, post.id).spec, sources: [{ id: 's1', evidenceId: 'ev_gone', url: 'https://example.com/a', publisher: 'Example', title: 'A page' }] };
    db.run("UPDATE image_posts SET kind = 'news', spec_json = ? WHERE id = ?", JSON.stringify(spec), post.id);
  }
  await approveImagePost(db, post.id);
  const handlers = createHandlers({ db, secrets, getSettings: () => settingsFor(db), quickTunnel: tunnel });
  const quiet = { info() {}, warn() {}, error() {} };
  const id = post.id;
  const w = {
    db, id, tokens, connect, settings,
    get: () => getImagePost(db, id),
    view: () => summary(getImagePost(db, id)),
    queue: (platform) => enqueue(db, { type: platform === 'instagram' ? 'imagepost.publish' : 'imagepost.publish_facebook', payload: { postId: id }, idempotencyKey: `t:${platform}:${id}`, allowRepeat: true, maxAttempts: 1 }),
    both: () => publishImagePostAll(db, settingsFor(db), id, { tunnel }),
    /** The real worker runs every queued job; returns their statuses by type. */
    async work() {
      const worker = createWorker({ db, handlers, log: quiet, wait: () => new Promise((r) => setTimeout(r, 10)) });
      worker.start();
      const end = Date.now() + 30_000;
      while (db.get("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").n) {
        assert.ok(Date.now() < end, 'jobs did not finish');
        await new Promise((r) => setTimeout(r, 20));
      }
      await worker.stop();
      return Object.fromEntries(db.all('SELECT type, status FROM jobs ORDER BY created_at').map((j) => [j.type, j.status]));
    },
    async run(platform) { w.queue(platform); return (await w.work())[platform === 'instagram' ? 'imagepost.publish' : 'imagepost.publish_facebook']; },
  };
  return w;
}
const count = (what) => graph.calls.filter((c) => c === what).length;

test('Facebook live, Instagram token expired: saved, shown as partly published, and a later press publishes once', async () => {
  const w = await world('ip-rec-token');
  w.tokens.instagram_tokens.expires_at = 1;
  w.both();
  const jobs = await w.work();
  assert.deepEqual(jobs, { 'imagepost.publish': 'failed', 'imagepost.publish_facebook': 'succeeded' });
  const v = w.view();
  assert.equal(v.state, 'published');
  assert.deepEqual([v.publishStatus, v.publishLive, v.publishMissing, v.publishUnconfirmed], ['partial', ['facebook'], ['instagram'], []]);
  assert.equal(v.publishNotes.instagram, 'Not sent to Instagram: Instagram access expired');
  assert.equal(v.lastError, 'Not sent to Instagram: Instagram access expired', 'the Facebook success does not clear it');
  assert.equal(count('igItem') + count('igPublish'), 0);
  w.tokens.instagram_tokens.expires_at = GOOD;
  w.connect();
  assert.equal(await w.run('instagram'), 'succeeded');
  assert.deepEqual([w.view().publishStatus, w.view().lastError, w.view().publishNotes], ['live', null, {}]);
  assert.equal(w.get().igState.failure, undefined, 'the saved progress of the good run carries no old failure');
  assert.equal(count('igPublish'), 1);
  assert.equal(count('fbPost'), 1);
});

test('a news post already live elsewhere and not sent to Instagram says so', async () => {
  const w = await world('ip-rec-notsent', { news: true });
  markPosted(w.db, w.id, { platform: 'facebook' });
  assert.equal(await w.run('instagram'), 'failed');
  const v = w.view();
  assert.deepEqual([v.state, v.publishStatus, v.publishMissing], ['published', 'partial', ['instagram']]);
  assert.match(v.publishNotes.instagram, /^Not sent to Instagram: 1 source\(s\) could not be checked since it was approved/);
  assert.match(v.lastError, /^Not sent to Instagram: /);
  assert.equal(graph.calls.length, 0);
});

test('a Held note is never overwritten by the next job that cannot start', async () => {
  const w = await world('ip-rec-held', { news: true });
  w.both();
  await w.work();
  const v = w.view();
  assert.equal(v.state, 'review', 'the stored state machine is unchanged');
  assert.match(v.lastError, /^Held: /);
  assert.match(v.publishNotes.instagram, /^Held: /);
  assert.match(v.publishNotes.facebook, /^Not sent to Facebook: This post is not approved \(review\)/);
  assert.equal(graph.calls.length, 0);
});

test('Instagram fails with nothing saved, then Facebook fails, then Facebook works: Instagram still counts as missing', async () => {
  const w = await world('ip-rec-overwrite');
  graph.script = { igItem: { error: { message: 'Invalid parameter', code: 100 } }, fbPhoto: { error: { message: 'no', code: 100 } } };
  w.both();
  await w.work();
  assert.equal(w.get().state, 'approved');
  assert.match(w.view().publishNotes.instagram, /^Instagram carousel picture 1 failed: Invalid parameter \(Meta code 100\)/);
  graph.script = {};
  assert.equal(await w.run('facebook'), 'succeeded');
  const v = w.view();
  assert.deepEqual([v.publishStatus, v.publishMissing, v.publishUnconfirmed, v.lastError], ['partial', ['instagram'], [], null]);
  assert.match(v.publishNotes.instagram, /picture 1 failed/);
});

test('an unconfirmed Instagram publish keeps its warning: a Facebook pre-check failure and an expired token leave it', async () => {
  const w = await world('ip-rec-unconfirmed');
  graph.script = { igPublish: 'drop' };
  assert.equal(await w.run('instagram'), 'failed');
  const warning = w.view().lastError;
  assert.match(warning, /^Instagram publishing failed: Network error .* Check Instagram before resuming this post\.$/);
  assert.deepEqual(w.view().publishUnconfirmed, ['instagram']);
  delete w.tokens.facebook_tokens;
  assert.equal(await w.run('facebook'), 'failed');
  assert.equal(w.view().lastError, warning, 'another platform does not overwrite it');
  assert.equal(w.view().publishNotes.facebook, 'Not sent to Facebook: Facebook is not connected');
  w.tokens.instagram_tokens.expires_at = 1;
  assert.equal(await w.run('instagram'), 'failed');
  assert.equal(w.view().lastError, warning, '"nothing sent this time" does not replace "check your profile"');
  assert.equal(w.view().publishNotes.instagram, warning);
  assert.deepEqual(w.view().publishUnconfirmed, ['instagram']);
  assert.equal(count('igPublish'), 1);
  // Resume is as before: the saved carousel is published, no picture or carousel is made again.
  w.tokens.instagram_tokens.expires_at = GOOD;
  w.connect();
  graph.script = {};
  assert.equal(await w.run('instagram'), 'succeeded');
  assert.deepEqual([count('igItem'), count('igCarousel'), count('igPublish')], [4, 1, 2]);
  assert.deepEqual(w.view().publishUnconfirmed, []);
});

test('a refused media_publish (carousel saved) and a sent Facebook post are unconfirmed; a later failure of the other keeps the first note', async () => {
  const w = await world('ip-rec-started');
  graph.script = { fbPost: { error: { message: 'server', code: 1 }, status: 500 }, igItem: { error: { message: 'Invalid parameter', code: 100 } } };
  assert.equal(await w.run('facebook'), 'failed');
  const fbNote = w.view().lastError;
  assert.deepEqual(w.view().publishUnconfirmed, ['facebook']);
  assert.equal(await w.run('instagram'), 'failed');
  assert.equal(w.view().lastError, fbNote);
  assert.match(w.view().publishNotes.instagram, /picture 1 failed/);
  assert.deepEqual(w.view().publishUnconfirmed, ['facebook']);
});

test('a paused publish is parked as before and counts as not sent', async () => {
  const w = await world('ip-rec-paused');
  updateOps(w.db, { paused: { publishing: true } }, 'test');
  assert.equal(await w.run('instagram'), 'paused');
  assert.equal(w.view().publishNotes.instagram, 'Not sent to Instagram: Publishing is paused');
  assert.equal(w.get().state, 'approved');
});

test('the record locks nothing: the post can still be edited (the edit drops it); a platform already live records nothing', async () => {
  const w = await world('ip-rec-edit');
  w.tokens.instagram_tokens.expires_at = 1;
  await w.run('instagram');
  assert.deepEqual(Object.keys(w.get().igState), ['failure']);
  updateCaption(w.db, w.id, { caption: `${CAPTION} Batao.`, hashtags: ['#AI'] });
  assert.equal(w.get().igState, null);

  const done = await world('ip-rec-live');
  markPosted(done.db, done.id, { platform: 'instagram' });
  settingsFor(done.db, { publishing: { mode: 'export_only' } });
  assert.equal(await done.run('instagram'), 'failed');
  assert.deepEqual([done.get().igState, done.get().lastError], [null, null]);
});

test('the list and the post page do not call a platform unconfirmed while its publish job is queued or running', async () => {
  const w = await world('ip-rec-running');
  graph.script = { igPublish: 'drop' };
  await w.run('instagram');
  const { registerImagePosts } = await import('../src/web/api-imageposts.js');
  const routes = {};
  const router = { get: (p, h) => { routes[p] = h; }, post() {}, put() {}, delete() {} };
  registerImagePosts(router, { db: w.db, getSettings: () => settingsFor(w.db), quickTunnel: tunnel });
  const read = async (path, params = {}) => {
    let out = '';
    await routes[path]({}, { writeHead() {}, end: (b) => { out = b; } }, params, new URL('http://x/api/image-posts'));
    return JSON.parse(out).data;
  };
  assert.deepEqual((await read('/api/image-posts'))[0].publishUnconfirmed, ['instagram']);
  assert.deepEqual((await read('/api/image-posts/:id', { id: w.id })).publishUnconfirmed, ['instagram']);
  w.queue('instagram');
  assert.deepEqual((await read('/api/image-posts'))[0].publishUnconfirmed, []);
  assert.deepEqual((await read('/api/image-posts/:id', { id: w.id })).publishUnconfirmed, []);
});
