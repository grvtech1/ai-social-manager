// Facebook Page: connect with a pasted token (a user token becomes a never-expiring Page token; the token never comes
// back), Reels and multi-photo posts published step by step and resumed without a second post, Reel numbers.
// The Graph API is SIMULATED by a local mock server: these tests never contact Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { getAccount } from '../src/publishing/oauth.js';
import { toErrorPayload } from '../src/core/errors.js';

const TOKEN_USER = `EAAuser${'u'.repeat(60)}`;
const TOKEN_LONG = `EAAlong${'l'.repeat(60)}`;
const TOKEN_PAGE_A = `EAApageA${'a'.repeat(60)}`;
const TOKEN_PAGE_B = `EAApageB${'b'.repeat(60)}`;

/**
 * A fake Graph API. `routes` answers by "METHOD /path" (query dropped) with a JSON body (status 200), or
 * { http, json } for another status; every request is remembered.
 */
async function graph(routes) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = Buffer.concat(chunks);
      const entry = { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body };
      seen.push(entry);
      const answer = routes[`${req.method} ${url.pathname}`];
      const out = typeof answer === 'function' ? answer(entry) : answer;
      res.writeHead(out?.http ?? (out ? 200 : 404), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out?.http ? out.json : out ?? { error: { message: `no route ${req.method} ${url.pathname}`, code: 100 } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.ASM_TEST_FB_GRAPH = base;
  process.env.ASM_TEST_FB_RUPLOAD = `${base}/rupload`;
  process.env.ASM_TEST_FB_POLL_MS = '5';
  const fb = await import(`../src/publishing/facebook.js?t=${Date.now()}-${Math.random()}`);
  return { fb, seen, close: () => server.close() };
}

function fakeSecrets(initial = {}) {
  const store = { facebook_app_id: '1796918601340863', facebook_app_secret: 's3cret', ...initial };
  return {
    store,
    has: (k) => store[k] !== undefined,
    get: async (k) => store[k] ?? null,
    getJson: async (k) => store[k] ?? null,
    setJson: async (k, v) => { store[k] = v; },
    remove: (k) => { delete store[k]; },
  };
}

const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'read_insights'];
const PAGES = { data: [{ id: '111', name: 'AI PopUp', access_token: TOKEN_PAGE_A, tasks: ['ANALYZE', 'ADVERTISE', 'MODERATE', 'CREATE_CONTENT', 'MANAGE'] }, { id: '222', name: 'Old page', access_token: TOKEN_PAGE_B, tasks: ['ANALYZE'] }] };

test('a pasted user token becomes the chosen Page\'s never-expiring token; the token is never returned', async () => {
  const { fb, seen, close } = await graph({
    'GET /debug_token': (r) => ({ data: r.query.get('input_token') === TOKEN_USER ? { is_valid: true, type: 'USER', scopes: SCOPES, expires_at: 1792010000 } : { is_valid: false } }),
    'GET /oauth/access_token': { access_token: TOKEN_LONG, token_type: 'bearer', expires_in: 5184000 },
    'GET /v26.0/me/accounts': PAGES,
    'GET /v26.0/111': { id: '111', name: 'AI PopUp', link: 'https://www.facebook.com/aipopup' },
  });
  const db = freshDb('fb-connect');
  const settings = settingsFor(db);
  const secrets = fakeSecrets();
  try {
    // Two Pages: he chooses (nothing is stored until he does, and the answer names the Pages, never their tokens).
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets, settings, token: TOKEN_USER }), (err) => {
      assert.equal(err.code, 'choose_page');
      assert.deepEqual(err.details.pages, [{ id: '111', name: 'AI PopUp', canPost: true }, { id: '222', name: 'Old page', canPost: false }]);
      assert.doesNotMatch(JSON.stringify(err.details), /EAA/);
      return true;
    });
    assert.equal(secrets.store.facebook_tokens, undefined);
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets, settings, token: TOKEN_USER, pageId: '222' }), /cannot post/i);
    const account = await fb.facebookConnectWithToken({ db, secrets, settings, token: TOKEN_USER, pageId: '111' });
    assert.equal(account.status, 'connected');
    assert.equal(account.account_id, '111');
    assert.equal(account.account_name, 'AI PopUp');
    assert.equal(account.token_expires_at, null, 'a Page token from a long-lived user token does not expire');
    assert.deepEqual(account.scopes, SCOPES);
    assert.doesNotMatch(JSON.stringify(account), /EAA/, 'no token in what the API returns');
    assert.equal(secrets.store.facebook_tokens.page_token, TOKEN_PAGE_A);
    assert.equal(secrets.store.facebook_tokens.page_id, '111');
    // The exchange used the app secret; the app secret only ever went to Facebook's token endpoints.
    const exchange = seen.find((r) => r.path === '/oauth/access_token');
    assert.equal(exchange.query.get('grant_type'), 'fb_exchange_token');
    assert.equal(exchange.query.get('fb_exchange_token'), TOKEN_USER);
    assert.equal(seen.find((r) => r.path === '/v26.0/me/accounts').query.get('access_token'), TOKEN_LONG, 'Pages are read with the long-lived token');
    assert.equal(getAccount(db, 'facebook').status, 'connected');
  } finally {
    close();
    db.close();
  }
});

test('connect refuses what would not work: no app ID/secret, an invalid token, missing permissions, a Page token that expires', async () => {
  let debug = { is_valid: true, type: 'USER', scopes: ['pages_show_list'], expires_at: 0 };
  const { fb, close } = await graph({
    'GET /debug_token': () => ({ data: debug }),
    'GET /v26.0/333': { id: '333', name: 'Direct page' },
  });
  const db = freshDb('fb-connect-refuse');
  const settings = settingsFor(db);
  try {
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets({ facebook_app_secret: undefined }), settings, token: TOKEN_USER }), (err) => err.code === 'missing_requirement' && /app secret/i.test(err.message));
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets(), settings, token: 'short' }), /does not look like/);
    // Publishing from the app: posting is needed. Export only: reading is enough (least privilege, like Instagram).
    const publishing = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets(), settings: publishing, token: TOKEN_USER }), (err) => /pages_manage_posts/.test(err.message) && /pages_read_engagement/.test(err.message));
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets(), settings: settingsFor(db, { publishing: { mode: 'export_only' } }), token: TOKEN_USER }), (err) => !/pages_manage_posts/.test(err.message) && /pages_read_engagement/.test(err.message));
    assert.deepEqual(fb.facebookScopes(publishing), ['pages_show_list', 'pages_read_engagement', 'pages_manage_engagement', 'read_insights', 'pages_manage_posts', 'pages_read_user_content', 'instagram_basic', 'instagram_content_publish']);
    assert.ok(!fb.facebookScopes(settingsFor(db, { publishing: { mode: 'export_only' } })).includes('pages_manage_posts'));
    debug = { is_valid: false };
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets(), settings, token: TOKEN_USER }), /not valid/);
    // A Page token pasted directly: fine when it never expires, refused (with the way out) when it does.
    debug = { is_valid: true, type: 'PAGE', profile_id: '333', scopes: SCOPES, expires_at: 1792010000 };
    await assert.rejects(fb.facebookConnectWithToken({ db, secrets: fakeSecrets(), settings, token: TOKEN_PAGE_A }), (err) => /expires/.test(err.message) && /user/i.test(err.hint));
    debug = { is_valid: true, type: 'PAGE', profile_id: '333', scopes: ['pages_show_list', 'pages_read_engagement', 'read_insights', 'pages_manage_engagement'], expires_at: 0 };
    const secrets = fakeSecrets();
    const account = await fb.facebookConnectWithToken({ db, secrets, settings: settingsFor(db, { publishing: { mode: 'export_only' } }), token: TOKEN_PAGE_A });
    assert.ok(!account.scopes.includes('pages_manage_posts'), 'a read-only Page token is enough in Export only');
    assert.equal(account.account_id, '333');
    assert.equal(secrets.store.facebook_tokens.page_token, TOKEN_PAGE_A);
    fb.facebookDisconnect({ db, secrets });
    assert.equal(secrets.store.facebook_tokens, undefined);
    assert.equal(getAccount(db, 'facebook').status, 'disconnected');
  } finally {
    close();
    db.close();
  }
});

function tinyFile(name, bytes = 2048) {
  const dir = path.join(paths.media, 'fb-test');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.alloc(bytes, 7));
  return file;
}

test('a Reel goes up in three steps (start, upload, finish) and is published once, even when resumed', async () => {
  const finishes = [];
  let polls = 0;
  const { fb, seen, close } = await graph({
    'POST /v26.0/111/video_reels': (r) => {
      const p = new URLSearchParams(r.body.toString());
      if (p.get('upload_phase') === 'start') return { video_id: '9101', upload_url: 'ignored' };
      finishes.push(p);
      return { success: true };
    },
    'POST /rupload/v26.0/9101': { success: true },
    'GET /v26.0/9101': () => {
      polls += 1;
      return polls < 2
        ? { status: { video_status: 'processing', publishing_phase: { status: 'not_started' } } }
        : { status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9101/' };
    },
  });
  const video = tinyFile('reel.mp4', 4096);
  try {
    const states = [];
    const res = await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: video, description: 'Kya tum bhi ChatGPT ko har baar intro dete ho? #AI', onState: async (s) => states.push(s) });
    assert.equal(res.videoId, '9101');
    assert.equal(res.permalink, 'https://www.facebook.com/reel/9101/');
    const upload = seen.find((r) => r.path === '/rupload/v26.0/9101');
    assert.equal(upload.headers.authorization, `OAuth ${TOKEN_PAGE_A}`);
    assert.equal(upload.headers.offset, '0');
    assert.equal(upload.headers.file_size, '4096');
    assert.equal(upload.body.length, 4096);
    assert.equal(finishes.length, 1);
    assert.equal(finishes[0].get('video_state'), 'PUBLISHED');
    assert.equal(finishes[0].get('video_id'), '9101');
    assert.equal(finishes[0].get('description'), 'Kya tum bhi ChatGPT ko har baar intro dete ho? #AI');
    assert.ok(!seen.some((r) => r.query.get('access_token') && r.path.includes('video_reels')), 'the token goes in the body, not the URL, when posting');
    assert.deepEqual(states.at(-1), { videoId: '9101', uploaded: true, finishSent: true, finished: true });

    // A crash after "finish" was sent: the video already says published, so it is not finished a second time.
    const again = await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: video, description: 'x', state: { videoId: '9101', uploaded: true, finishSent: true }, onState: async () => {} });
    assert.equal(again.videoId, '9101');
    assert.equal(finishes.length, 1, 'never a second publish');
  } finally {
    close();
  }
});

test('the Meta AI label: the finish step carries is_ai_generated=true when asked, and nothing otherwise', async () => {
  // Graph v26.0 Page video_reels: is_ai_generated = "a boolean flag for developers to self-claim whether the video
  // was created with AI". Since 2 Dec 2026 Meta keeps unlabelled realistic AI content (his cloned voice) out of
  // recommendations, so the Facebook copy needs the same label as the Instagram one.
  const finishes = [];
  const { fb, close } = await graph({
    'POST /v26.0/111/video_reels': (r) => {
      const p = new URLSearchParams(r.body.toString());
      if (p.get('upload_phase') === 'start') return { video_id: '9131' };
      finishes.push(p);
      return { success: true };
    },
    'POST /rupload/v26.0/9131': { success: true },
    'GET /v26.0/9131': { status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9131/' },
  });
  try {
    await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('ai.mp4'), description: 'x', isAiGenerated: true, onState: async () => {} });
    assert.equal(finishes.at(-1).get('is_ai_generated'), 'true');
    await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('plain.mp4'), description: 'x', onState: async () => {} });
    assert.equal(finishes.at(-1).get('is_ai_generated'), null, 'no label unless the package asks for it');
  } finally {
    close();
  }
});

test('the Meta AI label is also on a finish sent again after a crash (Facebook never got the first one)', async () => {
  const finishes = [];
  let polls = 0;
  const { fb, close } = await graph({
    'POST /v26.0/111/video_reels': (r) => { finishes.push(new URLSearchParams(r.body.toString())); return { success: true }; },
    'GET /v26.0/9141': () => {
      polls += 1;
      return polls < 2
        ? { status: { video_status: 'ready', publishing_phase: { status: 'not_started' } } }
        : { status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9141/' };
    },
  });
  try {
    await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('resume.mp4'), description: 'x', isAiGenerated: true, state: { videoId: '9141', uploaded: true, finishSent: true }, onState: async () => {} });
    assert.equal(finishes.length, 1, 'the finish is sent again once');
    assert.equal(finishes[0].get('upload_phase'), 'finish');
    assert.equal(finishes[0].get('is_ai_generated'), 'true');
  } finally {
    close();
  }
});

test('a Reel longer than 90 s, or one Facebook refuses, fails with the reason', async () => {
  const { fb, close } = await graph({
    'POST /v26.0/111/video_reels': (r) => (new URLSearchParams(r.body.toString()).get('upload_phase') === 'start' ? { video_id: '9109' } : { success: true }),
    'POST /rupload/v26.0/9109': { success: true },
    'GET /v26.0/9109': { status: { video_status: 'error', processing_phase: { status: 'error', errors: [{ message: 'Video too short' }] } } },
  });
  try {
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('long.mp4'), description: 'x', durationSec: 95, onState: async () => {} }), /90 seconds/);
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('bad.mp4'), description: 'x', onState: async () => {} }), /Video too short/);
  } finally {
    close();
  }
});

test('an image post: each picture uploaded unpublished from the file itself, then one post with all of them, once', async () => {
  let posts = 0;
  const { fb, seen, close } = await graph({
    'POST /v26.0/111/photos': () => ({ id: String(800 + seen.filter((r) => r.path === '/v26.0/111/photos').length) }),
    'POST /v26.0/111/feed': () => { posts += 1; return { id: '111_900' }; },
    'GET /v26.0/111_900': { id: '111_900', permalink_url: 'https://www.facebook.com/aipopup/posts/900' },
    'GET /v26.0/111/posts': { data: [{ id: '111_900', message: 'Excel formula ab AI likhega #AI', created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/aipopup/posts/900' }] },
  });
  const files = [tinyFile('s1.jpg'), tinyFile('s2.jpg'), tinyFile('s3.jpg')];
  try {
    const res = await fb.facebookPublishPhotos({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', files, caption: 'Excel formula ab AI likhega #AI', onState: async () => {} });
    assert.equal(res.postId, '111_900');
    assert.equal(res.permalink, 'https://www.facebook.com/aipopup/posts/900');
    const uploads = seen.filter((r) => r.path === '/v26.0/111/photos');
    assert.equal(uploads.length, 3);
    for (const u of uploads) {
      assert.match(u.headers['content-type'], /^multipart\/form-data/);
      assert.match(u.body.toString('latin1'), /name="source"; filename="s\d\.jpg"/, 'the picture itself, no public link needed');
      assert.match(u.body.toString('latin1'), /name="published"\r\n\r\nfalse/);
    }
    const feed = new URLSearchParams(seen.find((r) => r.path === '/v26.0/111/feed').body.toString());
    assert.equal(feed.get('message'), 'Excel formula ab AI likhega #AI');
    assert.deepEqual([0, 1, 2].map((i) => JSON.parse(feed.get(`attached_media[${i}]`)).media_fbid), ['801', '802', '803']);
    assert.equal(posts, 1);

    // A crash after the post request went out: the post is found by its text, not made twice.
    const resumed = await fb.facebookPublishPhotos({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', files, caption: 'Excel formula ab AI likhega #AI', state: { photoIds: ['801', '802', '803'], postSent: true }, onState: async () => {} });
    assert.equal(resumed.postId, '111_900');
    assert.equal(posts, 1, 'never a second post');
    assert.equal(seen.filter((r) => r.path === '/v26.0/111/photos').length, 3, 'pictures already sent are not sent again');
  } finally {
    close();
  }
});

test('Reel numbers: plays, watch time, reactions, comments and shares, followers in ONE request; reach is not asked for', async () => {
  const asked = [];
  const { fb, close } = await graph({
    'GET /v26.0/9101/video_insights': (r) => { asked.push(r.query.get('metric')); return {
      data: [
        { name: 'fb_reels_total_plays', values: [{ value: 1520 }] },
        { name: 'blue_reels_play_count', values: [{ value: 1300 }] },
        { name: 'fb_reels_replay_count', values: [{ value: 220 }] },
        { name: 'post_impressions_unique', values: [{ value: 2400 }] },
        { name: 'post_video_avg_time_watched', values: [{ value: 7350 }] },
        { name: 'post_video_view_time', values: [{ value: 11172000 }] },
        { name: 'post_video_followers', values: [{ value: 6 }] },
        { name: 'post_video_likes_by_reaction_type', values: [{ value: { REACTION_LIKE: 40, REACTION_LOVE: 5 } }] },
        { name: 'post_video_social_actions', values: [{ value: { COMMENT: 9, SHARE: 4 } }] },
      ],
    }; },
  });
  try {
    const { values, unavailable } = await fb.facebookReelInsights({ token: TOKEN_PAGE_A, version: 'v26.0', videoId: '9101' });
    // Facebook refuses post_impressions_unique for Reels ("(#100) The value must be a valid insights metric", 37 Reels by
    // 2 Dec 2026): asking for it failed the whole batch and cost nine single requests per Reel.
    assert.equal(asked.length, 1, 'one batch request');
    assert.ok(!asked[0].split(',').includes('post_impressions_unique'));
    assert.deepEqual(values, { views: 1520, plays: 1300, replays: 220, fb_reels_avg_watch_time: 7350, fb_reels_view_total_time: 11172000, follows: 6, likes: 45, comments: 9, shares: 4 });
    assert.deepEqual(unavailable, { reach: fb.FB_REEL_REACH_UNAVAILABLE });
  } finally {
    close();
  }
});

test('a finish sent before a crash is sent again only if Facebook never got it; a refused repeat of one it got is fine', async () => {
  const run = async (statuses, finishAnswer = { success: true }) => {
    let finishes = 0;
    let i = 0;
    const { fb, close } = await graph({
      'POST /v26.0/111/video_reels': () => { finishes += 1; return finishAnswer; },
      'GET /v26.0/9201': () => statuses[Math.min(i++, statuses.length - 1)],
    });
    try {
      const res = await fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('r.mp4'), description: 'x', state: { videoId: '9201', uploaded: true, finishSent: true }, onState: async () => {} });
      return { finishes, res };
    } finally {
      close();
    }
  };
  const processing = { status: { video_status: 'processing', publishing_phase: { status: 'in_progress' } } };
  const notStarted = { status: { video_status: 'ready', publishing_phase: { status: 'not_started' } } };
  const live = { status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9201/' };
  // It arrived and Facebook is still publishing it: wait, never a second finish.
  const a = await run([processing, processing, live]);
  assert.equal(a.finishes, 0);
  assert.equal(a.res.permalink, 'https://www.facebook.com/reel/9201/');
  // It never arrived: sent once now.
  const b = await run([notStarted, live]);
  assert.equal(b.finishes, 1);
  // Sent again but refused, because the first one did arrive meanwhile: not a failure.
  const c = await run([notStarted, processing, live], { http: 400, json: { error: { message: 'The video is already being published', code: 100 } } });
  assert.equal(c.finishes, 1);
  assert.equal(c.res.videoId, '9201');
});

test('ids that are not Facebook ids are refused before they reach a URL', async () => {
  const { fb, close } = await graph({ 'POST /v26.0/111/video_reels': { video_id: '../../me/accounts' } });
  try {
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('x.mp4'), description: 'x', onState: async () => {} }), /unexpected video id/);
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111/feed', version: 'v26.0', filePath: tinyFile('x.mp4'), description: 'x', onState: async () => {} }), /unexpected Page id/);
    await assert.rejects(fb.facebookReelInsights({ token: TOKEN_PAGE_A, version: 'v26.0', videoId: '9101?fields=x' }), /unexpected video id/);
    await assert.rejects(fb.facebookToken({ secrets: fakeSecrets({ facebook_tokens: { page_token: 'EAAx', page_id: '../me' } }) }), /not valid/);
  } finally {
    close();
  }
});

test('the daily check: a refused token is expired, a removed permission is an error, a passing hiccup stays connected', async () => {
  let answer = { id: '111', name: 'AI PopUp' };
  const { fb, close } = await graph({ 'GET /v26.0/111': () => answer });
  const db = freshDb('fb-check');
  const settings = settingsFor(db);
  const secrets = fakeSecrets({ facebook_tokens: { page_token: TOKEN_PAGE_A, page_id: '111', page_name: 'AI PopUp' } });
  try {
    assert.equal(await fb.facebookCheck({ db, secrets, settings }), 'token ok');
    assert.equal(getAccount(db, 'facebook').status, 'connected');
    answer = { http: 400, json: { error: { message: 'Error validating access token', code: 190 } } };
    await fb.facebookCheck({ db, secrets, settings });
    assert.equal(getAccount(db, 'facebook').status, 'expired');
    answer = { http: 403, json: { error: { message: 'Requires pages_read_engagement', code: 10 } } };
    await fb.facebookCheck({ db, secrets, settings });
    assert.equal(getAccount(db, 'facebook').status, 'error');
    answer = { http: 503, json: { error: { message: 'Service temporarily unavailable', code: 2 } } };
    await fb.facebookCheck({ db, secrets, settings });
    const hiccup = getAccount(db, 'facebook');
    assert.equal(hiccup.status, 'connected');
    assert.match(hiccup.last_error, /temporarily unavailable/);
  } finally {
    close();
    db.close();
  }
});

test('Reel numbers: when some are refused, each missing one carries its own reason', async () => {
  const asked = [];
  const { fb, close } = await graph({
    'GET /v26.0/9101/video_insights': (r) => {
      const metric = r.query.get('metric');
      asked.push(...metric.split(','));
      if (metric.includes(',')) return { http: 400, json: { error: { message: 'Invalid metric in the list', code: 100 } } };
      if (metric === 'post_video_social_actions') return { http: 400, json: { error: { message: 'Social actions are not available for this Reel', code: 100 } } };
      return { data: [{ name: metric, values: [{ value: metric === 'post_video_likes_by_reaction_type' ? { REACTION_LIKE: 3 } : 10 }] }] };
    },
  });
  try {
    const { values, unavailable } = await fb.facebookReelInsights({ token: TOKEN_PAGE_A, version: 'v26.0', videoId: '9101' });
    assert.equal(values.views, 10);
    assert.equal(values.likes, 3);
    assert.equal(unavailable.reach, fb.FB_REEL_REACH_UNAVAILABLE);
    assert.equal(unavailable.comments, 'Social actions are not available for this Reel');
    assert.equal(unavailable.shares, 'Social actions are not available for this Reel');
    assert.ok(!('views' in unavailable));
    assert.ok(!asked.includes('post_impressions_unique'), 'the refused reach metric is not asked for in the fallback either');
  } finally {
    close();
  }
});

test('a Hindi refusal from Facebook is stored in English with its Meta code; the Hindi words are not in the message', async () => {
  const hindi = 'मीडिया डाउनलोड नहीं हो पाया. मीडिया URI हमारी शर्तें पूरी नहीं करता.';
  const { fb, close } = await graph({
    'POST /v26.0/111/video_reels': { http: 400, json: { error: { message: 'Invalid parameter', code: 100, error_subcode: 2207052, error_user_msg: hindi } } },
  });
  try {
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('hindi.mp4'), description: 'x', onState: async () => {} }), (e) => {
      assert.match(e.message, /^Facebook .* failed: Facebook could not download/);
      assert.doesNotMatch(e.message, /[ऀ-ॿ]/);
      assert.ok(e.message.length <= 400);
      assert.equal(e.metaRaw, hindi);
      assert.ok(!JSON.stringify(toErrorPayload(e)).includes('metaRaw'));
      return true;
    });
  } finally {
    close();
  }
});

test('a Hindi permission refusal from Facebook (code 200) is stored in English; the Hindi words stay in the log copy only', async () => {
  const hindi = 'अनुमति आवश्यक है: pages_manage_posts अनुमति के बिना यह पोस्ट नहीं हो सकती';
  const { fb, close } = await graph({
    'POST /v26.0/111/video_reels': { http: 403, json: { error: { message: hindi, code: 200 } } },
  });
  try {
    await assert.rejects(fb.facebookPublishReel({ token: TOKEN_PAGE_A, pageId: '111', version: 'v26.0', filePath: tinyFile('hindi-perm.mp4'), description: 'x', onState: async () => {} }), (e) => {
      assert.match(e.message, /^Facebook did not allow the /);
      assert.doesNotMatch(e.message, /[ऀ-ॿ]/);
      assert.equal(e.metaRaw, hindi);
      const payload = JSON.stringify(toErrorPayload(e));
      assert.ok(!payload.includes('metaRaw'));
      assert.doesNotMatch(payload, /[ऀ-ॿ]/);
      return true;
    });
  } finally {
    close();
  }
});
