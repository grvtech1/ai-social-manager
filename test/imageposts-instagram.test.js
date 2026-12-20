// Instagram carousel publishing. The Graph API is SIMULATED by a local mock server: nothing reaches Instagram.
// Steps resume from saved state (no second item, carousel or publish after a crash).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

async function mockGraph() {
  const calls = [];
  let n = 0;
  const statusOf = new Map();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, body: Object.fromEntries(body), query: Object.fromEntries(url.searchParams) });
      const send = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media')) {
        n += 1;
        const id = body.get('media_type') === 'CAROUSEL' ? `car${n}` : `item${n}`;
        statusOf.set(id, 0);
        return send({ id });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media_publish')) return send({ id: 'media900' });
      if (url.pathname.endsWith('/content_publishing_limit')) return send({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
      if (url.pathname.endsWith('/media900')) return send({ id: 'media900', permalink: 'https://www.instagram.com/p/ABC123/', timestamp: '2026-10-14T10:00:00+0000' });
      const id = url.pathname.split('/').pop();
      if (statusOf.has(id)) {
        const k = statusOf.get(id);
        statusOf.set(id, k + 1);
        return send({ status_code: k === 0 ? 'IN_PROGRESS' : 'FINISHED' });
      }
      if (url.pathname.endsWith('/17840000/media')) return send({ data: [] });
      return send({ error: { message: `unexpected ${url.pathname}` } }, 404);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, calls, base: `http://127.0.0.1:${server.address().port}` };
}

async function load(base) {
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '5';
  return import(`../src/publishing/instagram.js?carousel=${Date.now()}`);
}

const urls = ['https://laptop.ts.net/share/a', 'https://laptop.ts.net/share/b', 'https://laptop.ts.net/share/c'];

test('a carousel: one item per picture (image_url, is_carousel_item), then CAROUSEL with children + caption, then publish', async () => {
  const { server, calls, base } = await mockGraph();
  try {
    const { instagramPublishCarousel } = await load(base);
    const saved = [];
    const res = await instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: urls, caption: 'Gemini ab reply likhega #AI', onState: async (s) => saved.push(s) });
    const posts = calls.filter((c) => c.method === 'POST');
    assert.deepEqual(posts.slice(0, 3).map((c) => [c.body.image_url, c.body.is_carousel_item]), urls.map((u) => [u, 'true']));
    const carousel = posts.find((c) => c.body.media_type === 'CAROUSEL');
    assert.equal(carousel.body.children, 'item1,item2,item3');
    assert.equal(carousel.body.caption, 'Gemini ab reply likhega #AI');
    assert.equal(posts.filter((c) => c.path.endsWith('/media_publish')).length, 1);
    assert.equal(posts.at(-1).body.creation_id, 'car4');
    assert.equal(res.permalink, 'https://www.instagram.com/p/ABC123/');
    assert.deepEqual(saved.at(-1).items, ['item1', 'item2', 'item3']);
    assert.equal(saved.at(-1).mediaId, 'media900');
  } finally {
    server.close();
  }
});

test('resuming from saved state never creates a second item, carousel or publish', async () => {
  const { server, calls, base } = await mockGraph();
  try {
    const { instagramPublishCarousel } = await load(base);
    const res = await instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: urls, caption: 'c', state: { items: ['old1', 'old2', 'old3'], carouselId: 'oldcar', mediaId: 'media900' }, onState: async () => {} });
    assert.equal(calls.filter((c) => c.method === 'POST').length, 0, 'nothing posted again');
    assert.equal(res.mediaId, 'media900');
  } finally {
    server.close();
  }
});

test('more than 10 pictures or none is refused before anything is sent', async () => {
  const { server, calls, base } = await mockGraph();
  try {
    const { instagramPublishCarousel } = await load(base);
    await assert.rejects(instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: Array(11).fill(urls[0]), caption: 'c', onState: async () => {} }), /2 to 10/);
    await assert.rejects(instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: [urls[0]], caption: 'c', onState: async () => {} }), /2 to 10/);
    assert.equal(calls.length, 0);
  } finally {
    server.close();
  }
});

// ---- Phase 09 step 3a (D3): an approved single picture never reaches Instagram ----

test('RED 3a: the Instagram handler refuses an approved single before any token fetch or call to Instagram', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { saveAccount } = await import('../src/publishing/oauth.js');
  const { publishImagePostInstagram } = await import('../src/imageposts/jobs.js');
  const { approvedSingle } = await import('./imageposts-single-helpers.js');
  const db = freshDb('ig-single');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' }, imagePosts: { designTools: true } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const { single } = await approvedSingle(db, { stamp: 'ig' });
  const calls = { token: 0, publish: 0 };
  await assert.rejects(
    publishImagePostInstagram({ db, secrets: { has: () => false, get: async () => null }, settings, postId: single.id, origin: 'https://laptop.ts.net', wait: async () => {},
      getToken: async () => { calls.token += 1; return { access_token: 't', user_id: '17840000' }; }, publish: async () => { calls.publish += 1; return {}; } }),
    (err) => err.status === 409 && err.message === 'A single picture is not a carousel',
  );
  assert.deepEqual(calls, { token: 0, publish: 0 });
  db.close();
});
