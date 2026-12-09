// Instagram carousel: a picture Instagram could not download in time (Graph code -2 / subcode 2207003, Meta's
// "It takes too long to download the media") is tried again for that picture only. The Graph API is SIMULATED by a
// local mock server: nothing reaches Instagram. Whatever happens, media_publish is called at most once.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { toErrorPayload } from '../src/core/errors.js';

const TIMEOUT_ERR = { message: 'टाइमआउट: मीडिया डाउनलोड करने में बहुत अधिक समय लगता है.', code: -2, error_subcode: 2207003 };

// failures: map of "item attempt number for picture N" -> error object (key `${pictureIndex}:${attempt}`); also kinds 'carousel' and 'publish'.
async function mockGraph({ fail = {} } = {}) {
  const calls = [];
  let n = 0;
  const attempts = new Map();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      const url = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: url.pathname, body: Object.fromEntries(body) });
      const send = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media')) {
        const isCarousel = body.get('media_type') === 'CAROUSEL';
        const key = isCarousel ? 'carousel' : body.get('image_url');
        const attempt = (attempts.get(key) ?? 0) + 1;
        attempts.set(key, attempt);
        const err = fail[`${key}:${attempt}`];
        if (err) return send({ error: err }, 400);
        n += 1;
        return send({ id: isCarousel ? `car${n}` : `item${n}` });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/17840000/media_publish')) {
        if (fail.publish) return send({ error: fail.publish }, 400);
        return send({ id: 'media900' });
      }
      if (url.pathname.endsWith('/content_publishing_limit')) return send({ data: [{ quota_usage: 1, config: { quota_total: 50 } }] });
      if (url.pathname.endsWith('/media900')) return send({ id: 'media900', permalink: 'https://www.instagram.com/p/ABC123/', timestamp: '2026-10-14T10:00:00+0000' });
      return send({ status_code: 'FINISHED' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, calls, base: `http://127.0.0.1:${server.address().port}` };
}

async function load(base) {
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '5';
  return import(`../src/publishing/instagram.js?retry=${Date.now()}`);
}

const urls = ['https://laptop.ts.net/share/a', 'https://laptop.ts.net/share/b', 'https://laptop.ts.net/share/c'];
const run = (publish, extra = {}) => publish({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: urls, caption: 'c', onState: async () => {}, ...extra });
const count = (calls, tail) => calls.filter((c) => c.method === 'POST' && c.path.endsWith(tail)).length;

test('picture 2 times out twice, then goes through: one item per picture, waits 15 s then 30 s, one publish', async () => {
  const { server, calls, base } = await mockGraph({ fail: { [`${urls[1]}:1`]: TIMEOUT_ERR, [`${urls[1]}:2`]: TIMEOUT_ERR } });
  try {
    const { instagramPublishCarousel } = await load(base);
    const saved = [];
    const waits = [];
    const res = await run(instagramPublishCarousel, { onState: async (s) => saved.push(s), wait: async (ms) => { waits.push(ms); } });
    assert.deepEqual(waits, [15_000, 30_000]);
    assert.equal(count(calls, '/17840000/media') - 1, 5);                       // 3 pictures + 2 repeated tries (minus the carousel call)
    assert.deepEqual(saved.at(-1).items, ['item1', 'item2', 'item3']);          // no duplicate item
    assert.equal(new Set(saved.at(-1).items).size, 3);
    assert.equal(count(calls, '/media_publish'), 1);
    assert.equal(res.permalink, 'https://www.instagram.com/p/ABC123/');
  } finally {
    server.close();
  }
});

test('three timeouts in a row: plain message, earlier good items stay saved, a later press resumes with one publish in total', async () => {
  const { server, calls, base } = await mockGraph({ fail: { [`${urls[1]}:1`]: TIMEOUT_ERR, [`${urls[1]}:2`]: TIMEOUT_ERR, [`${urls[1]}:3`]: TIMEOUT_ERR } });
  try {
    const { instagramPublishCarousel } = await load(base);
    let saved = {};
    const waits = [];
    const wait = async (ms) => { waits.push(ms); };
    await assert.rejects(run(instagramPublishCarousel, { wait, onState: async (s) => { saved = s; } }), (err) => {
      assert.match(err.message, /Instagram could not download picture 2 in time, even after 3 tries/);
      assert.doesNotMatch(err.message, /[^\x00-\x7F]/);                          // plain English, not Meta's localized text
      assert.equal(err.retryable, true);
      return true;
    });
    assert.deepEqual(waits, [15_000, 30_000]);
    assert.deepEqual(saved.items, ['item1']);
    assert.equal(count(calls, '/media_publish'), 0);
    // A later manual press resumes from the saved state (picture 2 now goes through on its 4th request).
    const resumed = await run(instagramPublishCarousel, { wait, state: saved, onState: async (s) => { saved = s; } });
    assert.deepEqual(saved.items, ['item1', 'item2', 'item3']);
    assert.equal(count(calls, '/media_publish'), 1);
    assert.equal(resumed.mediaId, 'media900');
  } finally {
    server.close();
  }
});

test('any other Graph error on a picture is NOT tried again', async () => {
  for (const err of [
    { message: 'The media could not be fetched from this uri', code: 9004, error_subcode: 2207052 },
    { message: 'Invalid parameter', code: 100 },
    { message: 'timeout code but another subcode', code: -2, error_subcode: 2207001 },
    { message: 'right subcode, unrelated code', code: 100, error_subcode: 2207003 },
    { message: 'no code at all' },
  ]) {
    const { server, calls, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: err } });
    try {
      const { instagramPublishCarousel } = await load(base);
      const waits = [];
      await assert.rejects(run(instagramPublishCarousel, { wait: async (ms) => { waits.push(ms); } }), /Instagram carousel picture 1 failed/, err.message);
      assert.deepEqual(waits, []);
      assert.equal(count(calls, '/17840000/media'), 1);
      assert.equal(count(calls, '/media_publish'), 0);
    } finally {
      server.close();
    }
  }
});

test('shouldAbort stops the retrying: no wait is spent and no further request is made', async () => {
  const { server, calls, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: TIMEOUT_ERR } });
  try {
    const { instagramPublishCarousel } = await load(base);
    let asked = 0;
    const waits = [];
    await assert.rejects(run(instagramPublishCarousel, { wait: async (ms) => { waits.push(ms); }, shouldAbort: () => { asked += 1; return asked > 1; } }), /stopped/);
    assert.deepEqual(waits, []);
    assert.equal(count(calls, '/17840000/media'), 1);
    assert.equal(count(calls, '/media_publish'), 0);
  } finally {
    server.close();
  }
});

test('a stop pressed during the wait: no second item request is sent', async () => {
  const { server, calls, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: TIMEOUT_ERR } });
  try {
    const { instagramPublishCarousel } = await load(base);
    let stop = false;
    const waits = [];
    await assert.rejects(run(instagramPublishCarousel, { wait: async (ms) => { waits.push(ms); stop = true; }, shouldAbort: () => stop }), /stopped/);
    assert.deepEqual(waits, [15_000]);
    assert.equal(count(calls, '/17840000/media'), 1);
    assert.equal(count(calls, '/media_publish'), 0);
  } finally {
    server.close();
  }
});

test('a refusal names the Meta code and subcode at the end, inside the 400 characters; a wait message is unchanged', async () => {
  for (const [err, tail] of [
    [{ message: 'The media could not be fetched from this uri', code: 9004, error_subcode: 2207052 }, ' (Meta code 9004/2207052)'],
    [{ message: 'Invalid parameter', code: 100 }, ' (Meta code 100)'],
    [{ message: 'x'.repeat(900), code: -2, error_subcode: 2207001 }, ' (Meta code -2/2207001)'],
    [{ message: 'no code at all' }, 'no code at all'],
  ]) {
    const { server, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: err } });
    try {
      const { instagramPublishCarousel } = await load(base);
      await assert.rejects(run(instagramPublishCarousel), (e) => {
        assert.ok(e.message.endsWith(tail), e.message);
        assert.ok(e.message.length <= 400);
        assert.match(e.message, /^Instagram carousel picture 1 failed: /);
        return true;
      });
    } finally {
      server.close();
    }
  }
  const { server, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: { message: 'slow down', code: 4 } } });
  try {
    const { instagramPublishCarousel } = await load(base);
    await assert.rejects(run(instagramPublishCarousel), (e) => !e.message.includes('Meta code'));
  } finally {
    server.close();
  }
});

// 9 Dec: "Instagram carousel picture 4 failed: मीडिया डाउनलोड नहीं हो पाया..." was stored as Meta sent it.
test('a Hindi refusal is stored in English with its Meta code; the Hindi words stay in err.metaRaw for the log, never in the API body', async () => {
  const hindi = 'मीडिया डाउनलोड नहीं हो पाया. मीडिया URI हमारी शर्तें पूरी नहीं करता.';
  const { server, base } = await mockGraph({ fail: { [`${urls[0]}:1`]: { message: hindi, code: 9004, error_subcode: 2207052 } } });
  try {
    const { instagramPublishCarousel } = await load(base);
    await assert.rejects(run(instagramPublishCarousel), (e) => {
      assert.match(e.message, /^Instagram carousel picture 1 failed: Instagram could not download/);
      assert.ok(e.message.endsWith(' (Meta code 9004/2207052)'), e.message);
      assert.doesNotMatch(e.message, /[ऀ-ॿ]/);
      assert.equal(e.metaRaw, hindi);
      const body = JSON.stringify(toErrorPayload(e));
      assert.ok(!body.includes('metaRaw') && !/[ऀ-ॿ]/.test(body), body);
      assert.match(e.hint, /Retry|again/);
      return true;
    });
  } finally {
    server.close();
  }
});

test('a timeout while making the carousel or at media_publish is never tried again', async () => {
  for (const [what, fail, publishes] of [['carousel', { carousel: TIMEOUT_ERR, 'carousel:1': TIMEOUT_ERR }, 0], ['publish', { publish: TIMEOUT_ERR }, 1]]) {
    const { server, calls, base } = await mockGraph({ fail });
    try {
      const { instagramPublishCarousel } = await load(base);
      const waits = [];
      await assert.rejects(run(instagramPublishCarousel, { wait: async (ms) => { waits.push(ms); } }), what === 'carousel' ? /carousel creation failed/ : /carousel publish failed/);
      assert.deepEqual(waits, []);
      assert.equal(count(calls, '/media_publish'), publishes);
      assert.equal(calls.filter((c) => c.body.media_type === 'CAROUSEL').length, what === 'carousel' ? 1 : 1);
    } finally {
      server.close();
    }
  }
});
