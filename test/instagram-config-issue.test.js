// 15 Nov 2026: Instagram's changelog (Sep 28 2026, "Non-blocking issues in the content publish response",
// developers.facebook.com/docs/instagram-platform/changelog): a publish can SUCCEED while part of it is dropped, most often the
// caption failing an integrity check; the media_publish response then carries config_issue = CAPTION_NOT_ATTACHED (or
// USER_TAGGING_FAILURE). A reel without its caption has no CTA keyword, so comment-to-DM silently sends nothing: he must be told.
// The Graph API is SIMULATED by a local server: nothing reaches Instagram.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

async function mockGraph({ issue = null } = {}) {
  const calls = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname });
      const send = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media')) { n += 1; return send({ id: `item${n}` }); }
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media_publish')) return send(issue ? { id: 'media900', config_issue: issue } : { id: 'media900' });
      if (url.pathname.endsWith('/content_publishing_limit')) return send({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
      if (url.pathname.endsWith('/media900')) return send({ id: 'media900', permalink: 'https://www.instagram.com/p/ABC123/', timestamp: '2026-11-15T10:00:00+0000' });
      if (/\/(item\d+|cont1)$/.test(url.pathname)) return send({ status_code: 'FINISHED' });
      return send({ error: { message: `unexpected ${url.pathname}` } }, 404);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, calls, base: `http://127.0.0.1:${server.address().port}` };
}

async function load(base) {
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '5';
  return import(`../src/publishing/instagram.js?issue=${Date.now()}-${Math.random()}`);
}

const urls = ['https://laptop.ts.net/share/a', 'https://laptop.ts.net/share/b'];

test('a carousel published WITHOUT its caption: the result and the saved state say CAPTION_NOT_ATTACHED', async () => {
  const { server, base } = await mockGraph({ issue: 'CAPTION_NOT_ATTACHED' });
  try {
    const { instagramPublishCarousel } = await load(base);
    const saved = [];
    const res = await instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: urls, caption: 'Comment GUIDE #AI', onState: async (s) => saved.push(s) });
    assert.equal(res.mediaId, 'media900', 'the publish itself succeeded');
    assert.equal(res.configIssue, 'CAPTION_NOT_ATTACHED');
    assert.equal(saved.at(-1).configIssue, 'CAPTION_NOT_ATTACHED', 'kept with the saved steps');
  } finally {
    server.close();
  }
});

test('a reel published WITHOUT its caption (resumed after the upload): the result says CAPTION_NOT_ATTACHED', async () => {
  const { server, calls, base } = await mockGraph({ issue: 'CAPTION_NOT_ATTACHED' });
  try {
    const { instagramPublish } = await load(base);
    const saved = [];
    const res = await instagramPublish({
      token: 't', userId: '17840000', version: 'v26.0', filePath: 'unused.mp4', meta: { caption: 'Comment GUIDE #AI' }, settings: {},
      state: { containerId: 'cont1', uploaded: true, createdAt: new Date().toISOString() }, onState: async (s) => saved.push(s),
    });
    assert.equal(calls.filter((c) => c.path.endsWith('/media_publish')).length, 1);
    assert.equal(res.configIssue, 'CAPTION_NOT_ATTACHED');
    assert.equal(saved.at(-1).configIssue, 'CAPTION_NOT_ATTACHED');
  } finally {
    server.close();
  }
});

test('a normal publish (no config_issue): configIssue is null and nothing extra is saved', async () => {
  const { server, base } = await mockGraph();
  try {
    const { instagramPublishCarousel } = await load(base);
    const saved = [];
    const res = await instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: urls, caption: 'x', onState: async (s) => saved.push(s) });
    assert.equal(res.configIssue, null);
    assert.equal('configIssue' in saved.at(-1), false);
  } finally {
    server.close();
  }
});

test('the note he reads: simple English, says what to do, never echoes odd text from Instagram', async () => {
  const { configIssueNote } = await import('../src/publishing/instagram.js');
  const caption = configIssueNote('CAPTION_NOT_ATTACHED');
  assert.match(caption, /without its caption/);
  assert.match(caption, /Instagram app/);
  assert.match(caption, /comment-to-DM/i);
  assert.match(configIssueNote('USER_TAGGING_FAILURE'), /without its user tags/);
  assert.match(configIssueNote('SOMETHING_NEW'), /SOMETHING_NEW/);
  assert.doesNotMatch(configIssueNote('<b>x</b> ALERT'), /[<>]/, 'only letters, digits and _ are shown');
  assert.equal(configIssueNote(null), null);
  assert.equal(configIssueNote(''), null);
});

test('the reel note: the caption warning comes first, the cover note after it; nothing to say gives null', async () => {
  const { instagramPublishNote } = await import('../src/publishing/publisher.js');
  const both = instagramPublishNote({ configIssue: 'CAPTION_NOT_ATTACHED', coverNote: 'Your chosen cover could not be prepared: set it in the Instagram app.' });
  assert.match(both, /^Instagram published this without its caption.*Your chosen cover could not be prepared/);
  assert.match(instagramPublishNote({ configIssue: 'CAPTION_NOT_ATTACHED' }), /without its caption/);
  assert.equal(instagramPublishNote({ coverNote: 'cover note' }), 'cover note');
  assert.equal(instagramPublishNote({}), null);
});
