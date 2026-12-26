// Posts API end to end on a real app process: make a post (the AI is a FAKE OpenAI-compatible server on this PC),
// the worker writes and draws it, he edits the caption, approves, and marks it posted. Guards: bad input, no news,
// approve/publish out of order, Instagram not ready. Nothing reaches the internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pauseFixtureScheduler } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ip-api-'));
let child;
let token;
let cookie;
let ai;
let aiPort;
let aiCalls = 0;

const AI_POST = {
  title: 'Excel formula',
  slides: [
    { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
    { type: 'steps', heading: 'Kaise karein', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
    { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam aur B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
    { type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Follow karo' },
  ],
  caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?',
  hashtags: ['#AI', '#Excel'],
};

async function waitFor(fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await fn();
    if (result) return result;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 400));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const send = (method, p, body) => fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body ?? {}) });
const json = async (r) => (await r.json()).data;

test.before(async () => {
  pauseFixtureScheduler(dataDir);
  ai = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      aiCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'fake-ai', choices: [{ message: { content: JSON.stringify(AI_POST) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
    });
  });
  await new Promise((r) => ai.listen(0, '127.0.0.1', r));
  aiPort = ai.address().port;
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir }, stdio: 'ignore' });
  await waitFor(() => fetch(`${base}/api/health`).then((response) => response.ok, () => false));
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  const html = await (await get('/')).text();
  token = html.match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    await send('POST', '/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    ai.close();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold the SQLite file briefly.
    }
  }
});

test('bad input and "no news" come back as clear 4xx errors; options list the themes', async () => {
  assert.equal((await send('POST', '/api/image-posts', { kind: 'meme' })).status, 422);
  assert.equal((await send('POST', '/api/image-posts', { kind: 'work', extra: 1 })).status, 422);
  const noNews = await send('POST', '/api/image-posts', { kind: 'news' });
  assert.equal(noNews.status, 409);
  assert.match((await noNews.json()).error.message, /No fresh, trusted AI or tech news/, 'the channel covers AI and tech (research.scope)');
  const opts = await json(await get('/api/image-posts/options'));
  assert.deepEqual(opts.news, []);
  assert.ok(opts.themes.work.all.includes(opts.themes.work.next));
  assert.equal((await get('/api/image-posts/ip_nope')).status, 404);
});

test('make → review → caption edit → approve → posted by hand; publish is refused until Instagram is ready', async () => {
  const settingsRes = await send('PUT', '/api/settings', { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'fake', baseUrl: `http://127.0.0.1:${aiPort}/v1`, model: 'fake-ai', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false }, imagePosts: { ai: 'main' } });
  assert.equal(settingsRes.status, 200);
  // the classic look (the fake AI writes classic slides; templates are covered in imageposts-templates-api)
  const made = await send('POST', '/api/image-posts', { kind: 'work', theme: 'Excel formula likhwana', template: 'classic' });
  assert.equal(made.status, 202);
  const { post } = await json(made);
  assert.equal(post.state, 'generating');
  const ready = await waitFor(async () => {
    const d = await json(await get(`/api/image-posts/${post.id}`));
    if (d.state === 'failed') throw new Error(d.lastError);
    return d.state === 'review' ? d : null;
  }, 90000);
  assert.ok(aiCalls >= 1);
  assert.equal(ready.slideFiles.length, 4);
  const img = await get(ready.slideFiles[0].png);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /image\/png/);
  assert.match(ready.caption, /#AI #Excel$/);
  assert.equal(ready.instagram.ready, false);

  assert.equal((await send('POST', `/api/image-posts/${post.id}/publish`)).status, 409, 'not approved');
  const cap = await send('PUT', `/api/image-posts/${post.id}/caption`, { caption: 'Naya caption: Excel formula ab ek line mein. Aapka favourite formula kaunsa hai?', hashtags: ['#AI', '#Excel', '#Office'] });
  assert.equal(cap.status, 200);
  const approved = await send('POST', `/api/image-posts/${post.id}/approve`);
  assert.equal(approved.status, 200);
  assert.equal((await json(approved)).state, 'approved');
  // the "AI info" tick: off for a post with no AI picture, his to set, and not part of the approval
  assert.equal((await json(await get(`/api/image-posts/${post.id}`))).aiLabel, false);
  assert.equal((await send('PUT', `/api/image-posts/${post.id}/ai-label`, { on: 'yes' })).status, 422);
  assert.equal((await json(await send('PUT', `/api/image-posts/${post.id}/ai-label`, { on: true }))).aiLabel, true);
  const ticked = await json(await get(`/api/image-posts/${post.id}`));
  assert.deepEqual([ticked.aiLabel, ticked.state], [true, 'approved']);
  const blocked = await send('POST', `/api/image-posts/${post.id}/publish`);
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).error.message, /Posting from the app is off/);
  // Publish everywhere takes no schedule (image posts cannot be scheduled): any date, time or other field is refused, never read as "publish now".
  for (const bad of [{ date: '2099-01-01' }, { time: '08:30' }, { date: '2099-01-01', time: '08:30' }, { date: 5, time: 6 }, { when: 'now' }]) {
    assert.equal((await send('POST', `/api/image-posts/${post.id}/publish-all`, bad)).status, 422, `publish-all ${JSON.stringify(bad)}`);
  }
  assert.equal((await send('POST', `/api/image-posts/${post.id}/publish-all`, {})).status, 412, 'nothing ready: refused (missing requirement), nothing queued');
  assert.equal((await send('POST', `/api/image-posts/${post.id}/posted`, { platform: 'youtube', url: 'javascript:alert(1)' })).status, 422);
  const posted = await send('POST', `/api/image-posts/${post.id}/posted`, { platform: 'youtube', url: 'https://www.youtube.com/post/Ugkxabc' });
  assert.equal(posted.status, 200);
  assert.equal((await json(posted)).state, 'published');
  const list = await json(await get('/api/image-posts'));
  const mine = list.find((p) => p.id === post.id);   // the daily draft may have made another post meanwhile
  assert.equal(mine.state, 'published');
  assert.deepEqual([mine.publishStatus, mine.publishLive, mine.publishMissing], ['live', ['youtube'], []], 'YouTube by hand is live and never missing');
  assert.ok(mine.cover.startsWith('/files/media/image-posts/'));
  // every slide, first to last, for the swipeable preview in the list
  assert.equal(mine.slideImages.length, mine.slides);
  assert.ok(mine.slideImages.every((u, i) => u.endsWith(`/${String(i + 1).padStart(2, '0')}.jpg`)));
});

const upload = (q, bytes) => fetch(`${base}/api/assets?${new URLSearchParams(q)}`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-CSRF-Token': token, Cookie: cookie }, body: bytes });

test('his cut-out needs his "this is me" and a face position; a checked screenshot becomes a slide and the post is drawn again', async () => {
  const { svgToPng } = await import('../src/media/slides.js');
  const cut = svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><circle cx="150" cy="160" r="70" fill="#C68642"/></svg>');
  const me = { kind: 'creator_cutout', usage_rights: 'owned', filename: 'me.png' };
  assert.equal((await upload({ ...me, voice_consent: '1' }, cut)).status, 422, 'no face position');
  assert.equal((await upload({ ...me, face: '150,160,140' }, cut)).status, 422, 'not confirmed as him');
  const saved = await upload({ ...me, voice_consent: '1', face: '150,160,140' }, cut);
  assert.equal(saved.status, 201);
  const photo = await json(saved);
  assert.deepEqual(JSON.parse(photo.meta_json).face, { cx: 150, cy: 160, h: 140 });
  assert.equal(JSON.parse(photo.meta_json).aiMade, false);
  const aiPhoto = await json(await upload({ ...me, voice_consent: '1', face: '150,160,140', ai_made: '1' }, cut));
  assert.equal(JSON.parse(aiPhoto.meta_json).aiMade, true);
  assert.equal(aiPhoto.origin, 'generated');
  assert.equal((await send('PUT', '/api/settings', { imagePosts: { creator: { assetId: photo.id, onCover: true } } })).status, 200);
  assert.equal((await json(await get('/api/image-posts/options'))).creator.set, true);

  const made = await json(await send('POST', '/api/image-posts', { kind: 'work', theme: 'Excel formula likhwana', template: 'classic' }));
  const settled = async () => {
    const d = await json(await get(`/api/image-posts/${made.post.id}`));
    assert.notEqual(d.state, 'failed', d.lastError || 'Image post render failed');
    return d.state === 'review' && !d.job ? d : null;
  };
  const ready = await waitFor(settled);
  const shotPng = svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="860"><rect width="400" height="860" fill="#EEEEEE"/></svg>');
  const shot = await json(await upload({ kind: 'screenshot', usage_rights: 'owned', filename: 'screen.png' }, shotPng));
  const add = (body) => send('POST', `/api/image-posts/${made.post.id}/shots`, body);
  assert.equal((await add({ assetId: shot.id, after: 1 })).status, 409, 'not checked for personal details yet');
  assert.equal((await send('POST', `/api/assets/${shot.id}/privacy-checked`)).status, 200);
  assert.equal((await add({ assetId: shot.id, heading: 'Mere account mein', after: 1 })).status, 202);
  const redrawn = await waitFor(async () => {
    const d = await settled();
    return d && d.slides === ready.slides + 1 ? d : null;
  });
  assert.equal(redrawn.spec.slides[2].type, 'shot');
  assert.equal((await send('POST', `/api/image-posts/${made.post.id}/approve`)).status, 200);
});

test('Phase 09 D3 end to end: with the design tools on, one slide becomes a single picture that is approved and exported, and is never published', async () => {
  assert.equal((await send('PUT', '/api/settings', { imagePosts: { designTools: true } })).status, 200);
  const made = await json(await send('POST', '/api/image-posts', { kind: 'work', theme: 'Excel formula likhwana', template: 'classic' }));
  const settled = async (id) => {
    const d = await json(await get(`/api/image-posts/${id}`));
    assert.notEqual(d.state, 'failed', d.lastError || 'Image post render failed');
    return d.state === 'review' && !d.job ? d : null;
  };
  const parent = await waitFor(() => settled(made.post.id), 90000);
  const calls = aiCalls;
  const slideId = parent.spec.slides[0].id;
  assert.match(slideId, /^sl_/);
  const single = await send('POST', `/api/image-posts/${parent.id}/single`, { slideId });
  assert.equal(single.status, 202);
  const { post } = await json(single);
  const ready = await waitFor(() => settled(post.id), 90000);
  assert.equal(aiCalls, calls, 'making a single asks the AI nothing');
  assert.equal(ready.slideFiles.length, 1);
  assert.equal(ready.spec.format, 'single');
  assert.equal(ready.spec.altText, 'Excel formula ab AI likhega');
  assert.equal((await send('POST', `/api/image-posts/${post.id}/export-single`)).status, 409, 'not approved yet');
  assert.equal((await send('POST', `/api/image-posts/${post.id}/approve`)).status, 200);
  for (const route of ['publish', 'publish-facebook', 'publish-all']) {
    const refused = await send('POST', `/api/image-posts/${post.id}/${route}`);
    assert.equal(refused.status, 409, route);
    assert.equal((await refused.json()).error.message, 'A single picture is not a carousel', route);
  }
  const exported = await send('POST', `/api/image-posts/${post.id}/export-single`);
  assert.equal(exported.status, 200);
  const { dir } = await json(exported);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['alt.txt', 'caption.txt', 'image.jpg', 'manifest.json']);
  assert.equal((await send('PUT', '/api/settings', { imagePosts: { designTools: false } })).status, 200);
  const off = await send('POST', `/api/image-posts/${post.id}/export-single`);
  assert.equal(off.status, 404);
  assert.equal((await off.json()).error.message, 'Design tools for image posts are switched off.');
});
