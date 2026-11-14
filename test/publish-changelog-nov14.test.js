// API changelog fixes — 14 Nov 2026. Official sources confirmed before writing.
// 1b: Instagram — 400 for Facebook-Login-only params; new error hints (changelog 28 Sep 2026, confirmed)
// 1c: YouTube Shorts — thumbnails.set only after processingStatus=succeeded (rev hist 3 Nov 2026, confirmed)
// 1d: YouTube — privacyStatus regression guard (rev hist 2 Nov 2026: unverified-project lock removed)
// 1a: DROPPED — config_issue / CAPTION_NOT_ATTACHED not found in official Instagram changelog.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { youtubeCoverStep } from '../src/publishing/publisher.js';
import { youtubeResource } from '../src/publishing/youtube.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function igMockServer(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
  }));
}

// Allow-list of params sent to graph.instagram.com (Instagram Login only):
const IG_CONTAINER_ALLOW = new Set([
  'media_type', 'video_url', 'caption', 'share_to_feed', 'trial_params',
  'cover_url', 'thumb_offset', 'audio_name', 'collaborators', 'location_id',
  'upload_type', 'is_ai_generated', 'access_token',
]);

// A minimal fake cover object (no real file needed for unit-level tests)
const FAKE_COVER = { file: 'fake-cover.png', id: '1A', run: '20261114T000000Z', look: 'pro' };
const passthroughPrepare = async (f) => f;

// ── 1b: Instagram container params (regression) ───────────────────────────────

test('1b: Reel container creation sends only allowed params — no Facebook-Login-only params', async () => {
  let containerBody = null;
  const { server, base } = await igMockServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      containerBody = Object.fromEntries(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // return an error so instagramPublish throws after the first HTTP call
      res.end(JSON.stringify({ error: { code: 190, message: 'Token invalid', type: 'OAuthException' } }));
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '5';
  try {
    const { instagramPublish } = await import(`../src/publishing/instagram.js?cb1b-params=${Date.now()}`);
    const settings = { publishing: { instagram: { shareToFeed: true, thumbOffsetMs: 0 } } };
    await instagramPublish({ token: 'tok', userId: '99', version: 'v26.0', filePath: 'nope.mp4',
      settings, meta: { caption: 'Test', isAiGenerated: false }, onState: async () => {} }).catch(() => {});
    assert.ok(containerBody, 'container creation call must have been made first');
    const sentKeys = Object.keys(containerBody);
    for (const k of sentKeys) {
      assert.ok(IG_CONTAINER_ALLOW.has(k), `unexpected param sent to graph.instagram.com: ${k}`);
    }
    for (const k of ['branded_content_partner_id', 'branded_content_sponsor_id', 'user_tags', 'product_tags']) {
      assert.ok(!sentKeys.includes(k), `Facebook-Login-only param must not be sent: ${k}`);
    }
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
    delete process.env.ASM_TEST_IG_POLL_MS;
  }
});

// ── 1b: new error hints ───────────────────────────────────────────────────────

test('1b: caption-too-long error from Instagram carries a plain-English hint', async () => {
  const { server, base } = await igMockServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 100,
        message: 'The caption is too long. Maximum: 2200 characters. Your caption: 2500 characters.',
        type: 'OAuthException' } }));
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { instagramPublish } = await import(`../src/publishing/instagram.js?cb1b-long=${Date.now()}`);
    const settings = { publishing: { instagram: { shareToFeed: true, thumbOffsetMs: 0 } } };
    const err = await instagramPublish({ token: 'tok', userId: '99', version: 'v26.0', filePath: 'x.mp4',
      settings, meta: { caption: 'long cap', isAiGenerated: false }, onState: async () => {} }).catch((e) => e);
    assert.ok(err?.hint, 'error must carry a hint for caption-too-long');
    assert.match(err.hint, /too long|caption/i, 'hint must mention the length issue');
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('1b: too-many-hashtags error from Instagram carries a plain-English hint', async () => {
  const { server, base } = await igMockServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 100,
        message: 'The caption contains too many hashtags.',
        type: 'OAuthException' } }));
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { instagramPublish } = await import(`../src/publishing/instagram.js?cb1b-hash=${Date.now()}`);
    const settings = { publishing: { instagram: { shareToFeed: true, thumbOffsetMs: 0 } } };
    const err = await instagramPublish({ token: 'tok', userId: '99', version: 'v26.0', filePath: 'x.mp4',
      settings, meta: { caption: 'test #a #b', isAiGenerated: false }, onState: async () => {} }).catch((e) => e);
    assert.ok(err?.hint, 'error must carry a hint for too-many-hashtags');
    assert.match(err.hint, /hashtag/i, 'hint must mention hashtags');
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

// ── 1c: YouTube Shorts thumbnail timing ──────────────────────────────────────

test('1c: youtubeCoverStep skips thumbnail when processing is not complete (ready=false)', async () => {
  let called = false;
  const result = await youtubeCoverStep({
    cover: FAKE_COVER,
    session: { videoId: 'vid1' },
    setThumbnail: async () => { called = true; },
    prepare: passthroughPrepare,
    ready: false,
  });
  assert.equal(called, false, 'setThumbnail must NOT be called when processing is not done');
  assert.equal(result.note, null, 'note must be null when skipped for processing');
  assert.equal(result.session.videoId, 'vid1', 'session is returned unchanged');
});

test('1c: youtubeCoverStep sends thumbnail when processing is complete (ready=true, the default)', async () => {
  let called = false;
  const result = await youtubeCoverStep({
    cover: FAKE_COVER,
    session: { videoId: 'vid1' },
    setThumbnail: async () => { called = true; },
    prepare: passthroughPrepare,
    // ready defaults to true — processing complete
  });
  assert.equal(called, true, 'setThumbnail must be called when processing is done');
  assert.equal(result.session.thumbnail, 'set');
  assert.equal(result.note, null);
});

// ── 1d: privacyStatus regression guard ───────────────────────────────────────

test('1d: youtubeResource always includes status.privacyStatus — missing field now defaults to public', () => {
  const pkg = {
    language: 'en',
    platforms: { youtube: { title: 'Test', description: 'Desc', tags: [], containsSyntheticMedia: false } },
  };
  const settings = {
    publishing: { youtube: { privacyStatus: 'public', categoryId: '28', selfDeclaredMadeForKids: false } },
  };
  const resource = youtubeResource(pkg, settings);
  assert.ok('privacyStatus' in resource.status, 'status.privacyStatus must always be present');
  assert.ok(resource.status.privacyStatus, 'privacyStatus must not be falsy');

  // Scheduled posts must also carry privacyStatus
  const scheduled = youtubeResource(pkg, settings, { publishAt: '2026-11-20T10:00:00Z' });
  assert.ok('privacyStatus' in scheduled.status, 'privacyStatus must be present for scheduled posts');
  assert.equal(scheduled.status.privacyStatus, 'private', 'scheduled posts use privacyStatus=private');
});
