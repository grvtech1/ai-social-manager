// A rate-limit refusal from Instagram in Hindi: the stored message has no Meta words (they go to the log copy only).
// The Graph API is SIMULATED by a local server: nothing reaches Instagram.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { toErrorPayload } from '../src/core/errors.js';

test('a Hindi rate-limit refusal from Instagram is stored without Meta\'s words; they stay in the log copy only', async () => {
  const hindi = 'अनुरोधों की संख्या सीमा से अधिक हो गई है, कृपया बाद में पुनः प्रयास करें';
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: hindi, code: 4 } })); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.ASM_TEST_IG_GRAPH = `http://127.0.0.1:${server.address().port}`;
  process.env.ASM_TEST_IG_POLL_MS = '5';
  try {
    const { instagramPublishCarousel } = await import(`../src/publishing/instagram.js?hindi=${Date.now()}-${Math.random()}`);
    await assert.rejects(instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: ['https://laptop.ts.net/share/a', 'https://laptop.ts.net/share/b'], caption: 'x', onState: async () => {} }), (e) => {
      assert.match(e.message, /Instagram asked to wait \(rate limit, code 4/);
      assert.doesNotMatch(e.message, /[ऀ-ॿ]/);
      assert.equal(e.metaRaw, hindi);
      const payload = JSON.stringify(toErrorPayload(e));
      assert.ok(!payload.includes('metaRaw'));
      assert.doesNotMatch(payload, /[ऀ-ॿ]/);
      return true;
    });
  } finally {
    server.close();
  }
});
