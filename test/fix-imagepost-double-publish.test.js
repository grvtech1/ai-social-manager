// An image post that crashed after Instagram accepted it (review 135): the saved state already holds the post's
// media id, so the next press only reads the post back and marks it posted; nothing is created or published twice.
// (A guard that answered "already" for that state was tried in wave D and dropped: on a post already live on
// Facebook it would have left Instagram never marked posted.)
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { instagramPublishCarousel } from '../src/publishing/instagram.js';

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('a carousel whose media id was saved before a crash is read back, never published again', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    calls.push(`${opts.method ?? 'GET'} ${String(url).split('?')[0]}`);
    return json({ id: 'm1', permalink: 'https://www.instagram.com/p/RESUMED/', timestamp: '2026-10-24T10:00:00+0000' });
  });
  const saved = [];
  const r = await instagramPublishCarousel({
    token: 'tok', userId: '17840000', version: 'v23.0',
    imageUrls: ['https://x.trycloudflare.com/a.jpg', 'https://x.trycloudflare.com/b.jpg'], caption: 'c',
    state: { items: ['i1', 'i2'], carouselId: 'c1', mediaId: 'm1' },
    onState: async (s) => { saved.push(s); },
  });
  assert.equal(r.mediaId, 'm1');
  assert.equal(r.permalink, 'https://www.instagram.com/p/RESUMED/');
  assert.deepEqual(calls.filter((c) => c.startsWith('POST')), [], 'no picture, carousel or publish call');
  assert.deepEqual(saved, [], 'the saved state is not rewritten');
});
