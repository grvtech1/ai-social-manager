// Integration: boots the real server process on free ports with its own data directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 18000 + Math.floor(Math.random() * 1000) * 2;
const sharePort = port + 1;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-api-'));
let child;
let token;
let cookie;

async function waitFor(fn, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {
      // not ready
    }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const get = (p, headers = {}) => fetch(`${base}${p}`, { headers: { Cookie: cookie, ...headers } });
const post = (p, body, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie, ...headers }, body: JSON.stringify(body ?? {}) });
const put = (p, body) => fetch(`${base}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body) });

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(sharePort), ASM_DATA_DIR: dataDir, ASM_OFFLINE: '1' }, stdio: 'ignore' });
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok);
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  const html = await (await get('/')).text();
  token = html.match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    await post('/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold the SQLite file briefly; the OS temp cleaner removes it later.
    }
  }
});

test('authentication: no session → no dashboard, no API; launch key signs the browser in', async () => {
  const anon = await fetch(`${base}/`);
  assert.equal(anon.status, 401);
  const said = await anon.text();
  assert.ok(!said.includes('csrf-token'), 'CSRF token is not handed to unauthenticated clients');
  assert.match(said, /Open the app once from its icon on your desktop\. Then this page opens by itself\./);
  assert.equal((await fetch(`${base}${/<script src="([^"]+)"/.exec(said)[1]}`)).status, 200, 'it waits for the sign-in, and its script needs none');
  assert.equal((await fetch(`${base}/api/settings`)).status, 401);
  assert.equal((await fetch(`${base}/api/health`)).status, 200, 'health stays public');
  assert.equal((await fetch(`${base}/launch?k=wrong`, { redirect: 'manual' })).status, 403);
  const key = cookie.split('=')[1];
  const launch = await fetch(`${base}/launch?k=${key}`, { redirect: 'manual' });
  assert.equal(launch.status, 302);
  assert.match(launch.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
});

test('security: CSRF, origin, host and file-path guards; strict CSP; share port serves nothing else', async () => {
  assert.equal((await fetch(`${base}/api/research/run`, { method: 'POST', headers: { Cookie: cookie } })).status, 403);
  assert.equal((await post('/api/research/run', {}, { Origin: 'http://evil.example' })).status, 403);
  const badHost = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/overview', headers: { Host: `evil.example:${port}`, Cookie: cookie } }, (r) => { r.resume(); resolve(r.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(badHost, 403, 'DNS-rebinding Host is rejected even with a valid session');
  assert.equal((await get('/files/secrets/x')).status, 404);
  // An encoded slash is refused by the request guard before any file lookup (22 Oct): the database is never served.
  assert.equal((await get('/files/media/..%2F..%2Fapp.db')).status, 400);
  assert.equal((await get('/files/media/../../app.db')).status, 404, 'plain traversal still finds nothing');
  const res = await get('/');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  // The share port is closed unless a valid tunnel is named in data/local-tools.json; then it serves share links only.
  const shareUrl = (p) => `http://127.0.0.1:${sharePort}${p}`;
  const tools = path.join(dataDir, 'local-tools.json');
  await assert.rejects(fetch(shareUrl('/')), 'share port closed without a tunnel');
  assert.equal((await put('/api/settings', { publishing: { instagram: { uploadMethod: 'public_url' } } })).status, 200);
  await assert.rejects(fetch(shareUrl('/')), 'public_url alone does not open it');
  fs.writeFileSync(tools, JSON.stringify({ publicBaseUrl: 'https://not a url' }));
  assert.equal((await put('/api/settings', { brand: { name: 'Tunnel check' } })).status, 200);
  await assert.rejects(fetch(shareUrl('/')), 'an address that is not a plain https origin does not open it');
  fs.writeFileSync(tools, JSON.stringify({ publicBaseUrl: 'https://laptop.tail1234.ts.net:8443' }));
  assert.equal((await put('/api/settings', { brand: { name: 'Tunnel check 2' } })).status, 200);
  await waitFor(async () => (await fetch(shareUrl('/'))).status === 404);
  assert.equal((await fetch(shareUrl('/api/settings'))).status, 404, 'tunnel port never exposes the API');
  assert.equal((await fetch(shareUrl(`/share/${'a'.repeat(43)}`))).status, 404, 'unknown share tokens are refused');
  fs.rmSync(tools, { force: true });
  assert.equal((await put('/api/settings', { publishing: { instagram: { uploadMethod: 'resumable' } } })).status, 200);
  await waitFor(async () => {
    try {
      await fetch(shareUrl('/'));
      return false;
    } catch {
      return true;
    }
  });
});

test('covers: a bad line is refused, an unknown render is not found, a cover path cannot be smuggled in', async () => {
  assert.equal((await post('/api/renders/rnd_nope/covers', { line: 'x' })).status, 422);
  assert.equal((await post('/api/renders/rnd_nope/covers', { line: 'ChatGPT *BHOOL* gaya?' })).status, 404);
  assert.equal((await get('/api/renders/rnd_nope/covers')).status, 404);
  assert.equal((await put('/api/renders/rnd_nope/cover', { run: '20261014T010203Z', id: '1A' })).status, 404);
  assert.equal((await put('/api/renders/rnd_nope/cover', { run: '..\\..\\', id: '1A' })).status, 422);
});

test('settings are validated server-side', async () => {
  assert.equal((await put('/api/settings', { contentMix: { tutorial: 90, news: 25, experiment: 15 } })).status, 422);
  assert.equal((await put('/api/settings', { ai: { openaiCompatible: { baseUrl: 'http://192.168.1.5:11434/v1' } } })).status, 422, 'API keys are never sent over plain http off this PC');
  assert.equal((await put('/api/settings', { publishing: { instagram: { publicBaseUrl: 'https://anyone.trycloudflare.com' } } })).status, 403, 'where Instagram fetches videos from is set on this PC only');
  assert.equal((await put('/api/settings', { brand: { name: 'Test Brand' } })).status, 200);
  assert.equal((await (await get('/api/settings')).json()).data.settings.brand.name, 'Test Brand');
  // A program the app runs is never chosen over HTTP (a stolen session could name any program).
  const evil = await put('/api/settings', { production: { voice: { piperExe: 'C:\\Windows\\System32\\cmd.exe' } } });
  assert.equal(evil.status, 403);
  assert.match((await evil.json()).error.message, /local-tools\.json/);
  const current = (await (await get('/api/settings')).json()).data.settings.production.voice;
  assert.equal((await put('/api/settings', { production: { voice: { ...current } } })).status, 200, 'saving the voice section unchanged still works');
});

test('the dashboard key is new on every start, so a key copied earlier stops working', async () => {
  const { newSessionKey } = await import('../src/web/session.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-key-'));
  try {
    const a = newSessionKey(dir);
    const b = newSessionKey(dir);
    assert.notEqual(a, b);
    assert.equal(fs.readFileSync(path.join(dir, 'session.key'), 'utf8'), b, 'the file holds the current key');
    assert.ok(a.length >= 40);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('published links: track a post made outside the app, type its numbers, stop tracking it', async () => {
  const added = await post('/api/tracked-links', { platform: 'youtube', url: 'https://www.youtube.com/shorts/jw7HvZxOH3Y', title: 'Lambi chat', publishedAt: '2026-10-10' });
  assert.equal(added.status, 201);
  const { id } = (await added.json()).data;
  assert.equal((await post('/api/tracked-links', { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y' })).status, 409, 'tracked once');
  assert.equal((await post('/api/tracked-links', { platform: 'youtube', url: 'https://example.com/x' })).status, 422);
  assert.equal((await post(`/api/tracked-links/${id}/numbers`, { values: { views: '123', stayedPct: '52.5' } })).status, 201);
  const [row] = (await (await get('/api/tracked-links')).json()).data;
  assert.equal(row.latest.stayedToWatchPct.value, 52.5);
  assert.ok(row.fields.some((f) => f.key === 'stayedPct'));
  assert.equal((await post('/api/tracked-links/refresh')).status, 200);
  const noCsrf = await fetch(`${base}/api/tracked-links/${id}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(noCsrf.status, 403);
  assert.equal((await fetch(`${base}/api/tracked-links/${id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': token, Cookie: cookie } })).status, 200);
  assert.deepEqual((await (await get('/api/tracked-links')).json()).data, []);
});

test('meri videos: a file put in uploads/my-videos is listed with its cover, plays through /files/, and a post can name it', async () => {
  const dir = path.join(dataDir, 'uploads', 'my-videos');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lambi chat.mp4'), Buffer.from('0000ftypisomvideo-bytes'));
  fs.writeFileSync(path.join(dir, 'lambi chat.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const { data } = await (await get('/api/my-videos')).json();
  assert.equal(data.folder, dir);
  const [v] = data.videos;
  assert.equal(v.title, 'lambi chat');
  assert.equal(v.videoUrl, '/files/uploads/my-videos/lambi%20chat.mp4');
  assert.equal(v.coverUrl, '/files/uploads/my-videos/lambi%20chat.png');
  const part = await get(v.videoUrl, { Range: 'bytes=0-3' });
  assert.equal(part.status, 206, 'the player can seek');
  assert.equal(part.headers.get('content-type'), 'video/mp4');
  const added = (await (await post('/api/tracked-links', { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/', title: 'Lambi chat' })).json()).data;
  assert.equal((await put(`/api/tracked-links/${added.id}/video`, { file: '..\app.db' })).status, 422);
  assert.equal((await put(`/api/tracked-links/${added.id}/video`, { file: 'lambi chat.mp4' })).status, 200);
  const after = (await (await get('/api/my-videos')).json()).data.videos[0];
  assert.deepEqual(after.posts.map((p) => p.platform), ['instagram']);
  assert.equal(after.title, 'Lambi chat', 'the post title names the video');
  await fetch(`${base}/api/tracked-links/${added.id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': token, Cookie: cookie } });
  // A junction inside the folder must not reach files outside the data folder.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-outside-'));
  fs.writeFileSync(path.join(outside, 'private.txt'), 'not for the dashboard');
  fs.symlinkSync(outside, path.join(dir, 'outside'), 'junction');
  assert.equal((await get('/files/uploads/my-videos/outside/private.txt')).status, 404);
  fs.unlinkSync(path.join(dir, 'outside')); // removes the junction only, never its target
  fs.rmSync(outside, { recursive: true, force: true });
});

test('Setup → AI: model lists per provider (app list without a key), and Gemini can be the main AI', async () => {
  const claude = (await (await get('/api/ai/models?provider=anthropic')).json()).data;
  assert.equal(claude.source, 'built-in');
  assert.equal(claude.keySet, false);
  assert.ok(claude.models.some((m) => m.id === 'claude-sonnet-5-5'));
  assert.equal((await get('/api/ai/models?provider=mistral')).status, 422);
  assert.equal((await put('/api/settings', { ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash' } } })).status, 200);
  const { settings } = (await (await get('/api/settings')).json()).data;
  assert.equal(settings.ai.provider, 'gemini');
  assert.equal(settings.ai.gemini.model, 'gemini-3.8-flash');
  assert.equal((await put('/api/settings', { ai: { provider: 'mistral' } })).status, 422);
  await put('/api/settings', { ai: { provider: 'template' } });
});

test('secrets are write-only through the API', async () => {
  assert.equal((await put('/api/secrets/openai_api_key', { value: 'sk-test-SECRETVALUE1234567890' })).status, 200);
  const list = await (await get('/api/secrets')).text();
  assert.ok(!list.includes('SECRETVALUE'));
  assert.ok(JSON.parse(list).data.find((s) => s.name === 'openai_api_key').configured);
  const onDisk = fs.readFileSync(path.join(dataDir, 'secrets', 'openai_api_key.secret.json'), 'utf8');
  assert.ok(!onDisk.includes('SECRETVALUE'), 'stored encrypted');
  // Connected-account tokens come only from connecting the account: they cannot be typed in or replaced here.
  for (const name of ['facebook_tokens', 'instagram_tokens', 'youtube_tokens']) {
    assert.equal((await put(`/api/secrets/${name}`, { value: '{"page_token":"EAAattacker","page_id":"1"}' })).status, 422, name);
  }
  assert.equal(fs.existsSync(path.join(dataDir, 'secrets', 'facebook_tokens.secret.json')), false);
});

test('the Cloudflare account ID is checked when saved, in simple English; a pasted space or newline is trimmed', async () => {
  const bad = await put('/api/secrets/cloudflare_account_id', { value: '../../evil.example' });
  assert.equal(bad.status, 422);
  assert.match((await bad.json()).error.message, /32 characters/);
  assert.equal(fs.existsSync(path.join(dataDir, 'secrets', 'cloudflare_account_id.secret.json')), false, 'nothing was stored');
  const id = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  assert.equal((await put('/api/secrets/cloudflare_account_id', { value: ` ${id}\n` })).status, 200);
  const list = await (await get('/api/secrets')).text();
  assert.ok(JSON.parse(list).data.find((s) => s.name === 'cloudflare_account_id').configured);
  assert.ok(!list.includes(id), 'the value is never listed');
});

test('calendar → produce queues the script/render/QC chain; missing credentials are explained', async () => {
  const gen = await (await post('/api/calendar/generate', { days: 7 })).json();
  assert.equal(gen.data.created, 7);
  const slots = (await (await get('/api/calendar')).json()).data;
  const slot = slots.find((s) => s.topic_id && s.pillar !== 'news');
  const produced = await (await post(`/api/calendar/${slot.id}/produce`)).json();
  assert.ok(produced.ok, JSON.stringify(produced.error));
  const jobs = (await (await get(`/api/content/${produced.data.item.id}/jobs`)).json()).data;
  assert.equal(jobs[0].type, 'content.script');
  const connect = await (await post('/api/accounts/youtube/connect')).json();
  assert.equal(connect.error.code, 'missing_requirement');
  assert.match(connect.error.hint, /Desktop-app OAuth client/);
  const cb = await (await fetch(`${base}/oauth/youtube/callback?error=x&error_description=Paste%20your%20key%20at%20evil.example`)).text();
  assert.ok(!cb.includes('evil.example'), 'provider error text is never echoed');
  const flows = (await (await get('/api/dataflows')).json()).data;
  assert.ok(flows.flows.some((f) => f.name.startsWith('Rendering') && f.hosts.length === 0));
});

test('local production data-flow labels match selected runtime and do not claim cloud uploads', async () => {
  const previous = (await (await get('/api/settings')).json()).data.settings;
  try {
    const saved = await put('/api/settings', { ai: { provider: 'local' }, aiEdit: { ai: 'local' }, production: { timing: { method: 'faster-whisper' } } });
    assert.equal(saved.status, 200, JSON.stringify(await saved.json()));
    const { flows } = (await (await get('/api/dataflows')).json()).data;
    const draft = flows.find((f) => f.name === 'AI drafting (local)');
    assert.equal(draft.direction, 'local');
    assert.deepEqual(draft.hosts, []);
    assert.match(draft.cost, /Free/);
    assert.equal(flows.find((f) => f.name.includes('offline faster-whisper')).active, true);
    assert.equal(flows.find((f) => f.name === 'AI Edit: take transcription (Kaggle)').active, false);
    assert.equal(flows.find((f) => f.name === 'AI Edit: storyboard, take review, chat (free Gemini)').active, false);
    assert.equal(flows.find((f) => f.name === 'Speech timing model (one-time download)').active, false);
    assert.equal(flows.find((f) => f.name === 'AI Edit: storyboard, take review, chat (local AI)').active, true);
  } finally {
    await put('/api/settings', { ai: { provider: previous.ai.provider }, aiEdit: { ai: previous.aiEdit.ai }, production: { timing: { method: previous.production.timing.method } } });
  }
});

test('editing a script that waits for your recording keeps it waiting (no render that would fail)', async () => {
  assert.equal((await put('/api/settings', { production: { voice: { provider: 'upload' } } })).status, 200);
  const slots = (await (await get('/api/calendar')).json()).data;
  const slot = slots.find((s) => s.topic_id && s.pillar !== 'news' && !s.content_id);
  const item = (await (await post(`/api/calendar/${slot.id}/produce`)).json()).data.item;
  // The worker may still be busy with start-up jobs (research), so allow it a while.
  const detail = await waitFor(async () => {
    const d = (await (await get(`/api/content/${item.id}`)).json()).data;
    return d.version ? d : null;
  }, 90000);
  const pkg = detail.version.package;
  const edited = { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: `${s.narration} Seriously.` } : s)) };
  const r = await (await put(`/api/content/${item.id}/package`, { package: edited, note: 'tweak' })).json();
  assert.ok(r.ok, JSON.stringify(r.error));
  assert.match(r.data.waitingFor, /voice recording/);
  const jobs = (await (await get(`/api/content/${item.id}/jobs`)).json()).data;
  assert.equal(jobs.filter((j) => j.type === 'content.render').length, 0, 'no render queued before the recording exists');
  assert.equal((await put('/api/settings', { production: { voice: { provider: 'kokoro' } } })).status, 200);
});

/** A valid mono 16-bit PCM WAV of `seconds` of silence. */
function silentWav(seconds, rate = 16000) {
  const data = rate * seconds * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0); b.writeUInt32LE(36 + data, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(data, 40);
  return b;
}

test('a camera clip recorded with the on-screen guide carries its face position into the video', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const slots = (await (await get('/api/calendar')).json()).data;
  const slot = slots.find((s) => s.topic_id && s.pillar !== 'news' && !s.content_id);
  const item = (await (await post(`/api/calendar/${slot.id}/produce`)).json()).data.item;
  await waitFor(async () => (await (await get(`/api/content/${item.id}`)).json()).data.version, 90000);
  const clip = path.join(dataDir, 'cam-test.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x445566:s=360x640:r=30:d=2', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const up = (focusY) => fetch(`${base}/api/assets?${new URLSearchParams({ kind: 'presenter_video', usage_rights: 'owned', voice_consent: '1', filename: 'camera.mp4', content_id: item.id, focus_y: focusY })}`, {
    method: 'POST', headers: { 'Content-Type': 'video/mp4', 'X-CSRF-Token': token, Cookie: cookie }, body: fs.readFileSync(clip),
  });
  for (const bad of ['1.5', '-0.1', 'x']) assert.equal((await up(bad)).status, 422, `focus_y "${bad}" is rejected`);
  const saved = await up('0.56');
  assert.equal(saved.status, 201);
  const camId = (await saved.json()).data.id;
  const pkg = (await (await get(`/api/content/${item.id}`)).json()).data.version.package;
  assert.deepEqual([pkg.presenter.mode, pkg.presenter.focusY], ['camera', 0.56]);
  // A transcript saved with the clip (checked against its 2 s) times the captions; the video renders again.
  const words = [{ text: 'Namaste', start: 0.1, end: 0.6 }, { text: 'dosto', start: 0.7, end: 1.2 }];
  const said = await post(`/api/assets/${camId}/transcript`, { source: 'Whisper large-v3 (Kaggle), romanised', words });
  assert.equal(said.status, 200);
  assert.deepEqual((await said.json()).data, { assetId: camId, words: 2, rendering: true });
  assert.equal((await post(`/api/assets/${camId}/transcript`, { source: 'x', words: [{ text: 'late', start: 1, end: 9 }] })).status, 422, 'a word past the end of the clip is refused');
  assert.equal((await post('/api/assets/ast_missing/transcript', { source: 'x', words })).status, 404);
});

test('AI clips from Veo: upload needs the rules confirmation; prompts and the Flow link reach the Studio', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const slots = (await (await get('/api/calendar')).json()).data;
  const slot = slots.find((s) => s.topic_id && s.pillar !== 'news' && !s.content_id);
  const item = (await (await post(`/api/calendar/${slot.id}/produce`)).json()).data.item;
  await waitFor(async () => (await (await get(`/api/content/${item.id}`)).json()).data.version, 90000);
  const clip = path.join(dataDir, 'veo-test.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xeeee22:s=360x640:r=24:d=1', '-pix_fmt', 'yuv420p', clip]);
  const up = (extra) => fetch(`${base}/api/assets?${new URLSearchParams({ kind: 'ai_video', usage_rights: 'owned', filename: 'veo.mp4', content_id: item.id, ...extra })}`, {
    method: 'POST', headers: { 'Content-Type': 'video/mp4', 'X-CSRF-Token': token, Cookie: cookie }, body: fs.readFileSync(clip),
  });
  const refused = await up({});
  assert.equal(refused.status, 422);
  assert.match((await refused.json()).error.message, /no real or famous people/);
  const saved = await up({ rules_ok: '1', generator: 'Google Veo 3.1 <script>' });
  assert.equal(saved.status, 201);
  const asset = (await saved.json()).data;
  assert.deepEqual([asset.origin, asset.illustrative], ['generated', 1]);
  const meta = JSON.parse(asset.meta_json);
  assert.equal(meta.generator, 'Google Veo 3.1 script', 'the generator name is cleaned');
  assert.ok(typeof meta.durationS === 'number' && meta.durationS > 0, `durationS must be stored from probe, got ${meta.durationS}`);
  const studio = (await (await get(`/api/content/${item.id}/presenter`)).json()).data;
  assert.match(studio.scenes[1].veoPrompt, /(Vertical 9:16|Landscape 16:9)/);
  assert.match(studio.veo.flowUrl, /^https:\/\/labs\.google\//);
  assert.ok(studio.files.ai.some((a) => a.id === asset.id));
});

test('talking-point markers on a recording are validated at the server', async () => {
  const wav = silentWav(2);
  const up = (markers) => fetch(`${base}/api/assets?${new URLSearchParams({ kind: 'audio_narration', usage_rights: 'owned', voice_consent: '1', filename: 'narration.wav', markers })}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-CSRF-Token': token, Cookie: cookie }, body: wav,
  });
  const tooMany = Array.from({ length: 21 }, (_, i) => (i + 1) / 20).join(',');
  for (const bad of ['1.5,0.5', 'x', '0', '-1', '4000', '1,,2', tooMany]) {
    const r = await up(bad);
    assert.equal(r.status, 422, `markers "${bad.slice(0, 20)}" are rejected`);
  }
  const outside = await (await up('0.5,2.5')).json();
  assert.match(outside.error.message, /inside the recording/);
  const ok = await up('0.5,1.25');
  assert.equal(ok.status, 201);
  const saved = (await ok.json()).data;
  const savedMeta = JSON.parse(saved.meta_json);
  assert.deepEqual(savedMeta.markers, [0.5, 1.25], 'markers must be stored');
  assert.ok(typeof savedMeta.durationS === 'number' && savedMeta.durationS > 0, `durationS must also be stored alongside markers, got ${JSON.stringify(savedMeta)}`);
});

test('a voice recorded in the app is tied to the script version he read, only when the server finds it current', async () => {
  const open = async () => (await (await get('/api/calendar')).json()).data.find((s) => s.topic_id && s.pillar !== 'news' && !s.content_id);
  const slot = (await open()) ?? (await post('/api/calendar/generate', { days: 7 }), await open());
  const item = (await (await post(`/api/calendar/${slot.id}/produce`)).json()).data.item;
  const detail = await waitFor(async () => (await (await get(`/api/content/${item.id}`)).json()).data.version && (await (await get(`/api/content/${item.id}`)).json()).data, 90000);
  const truth = (await (await get(`/api/content/${item.id}/record-truth`)).json()).data;
  assert.deepEqual(Object.keys(truth).sort(), ['copied', 'keys', 'reader', 'rendersInCloud', 'reviewSent', 'soundGoes', 'voiceHeard', 'voiceMakes', 'why']);
  assert.equal(truth.soundGoes, 'nowhere', 'a fresh test app has no Kaggle: nothing is sent');
  assert.equal((await get('/api/content/ctn_missing/record-truth')).status, 404);
  const wav = silentWav(2);
  const up = (extra) => fetch(`${base}/api/assets?${new URLSearchParams({ kind: 'audio_narration', usage_rights: 'owned', voice_consent: '1', filename: 'narration.wav', content_id: item.id, ...extra })}`, {
    method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-CSRF-Token': token, Cookie: cookie }, body: wav,
  });
  const tied = (await (await up({ read_version: detail.version.id })).json()).data;
  const tiedMeta = JSON.parse(tied.meta_json);
  assert.match(tiedMeta.narrationFingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual([tiedMeta.readFrom, tiedMeta.readVersionId], ['record-screen', detail.version.id]);
  assert.equal(tied.narrationNote, undefined);
  // The Record page sends the key of what it told him; a setting changed meanwhile refuses the upload before anything is stored.
  const countBefore = (await (await get('/api/assets')).json()).data.length;
  const wrong = await up({ truth_key: 'deepgram|true|true' });
  assert.equal(wrong.status, 409);
  assert.equal((await wrong.json()).error.code, 'record_changed');
  assert.equal((await (await get('/api/assets')).json()).data.length, countBefore, 'nothing was stored');
  assert.equal((await up({ truth_key: truth.keys.voice })).status, 201, 'the key the page was shown is accepted');
  assert.equal((await up({})).status, 201, 'no key: as before (Edit, classic, phone)');
  const stale = (await (await up({ read_version: 'ver_not_here' })).json()).data;
  assert.equal(JSON.parse(stale.meta_json).narrationFingerprint, undefined, 'a version the server does not know gives no fingerprint');
  assert.match(stale.narrationNote, /not tied to the script/);
  const plain = (await (await up({})).json()).data;
  assert.equal(JSON.parse(plain.meta_json).readFrom, undefined, 'no version sent: nothing claimed');
});

test('a test take is checked before the real one: advice back, nothing saved, no render', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const clip = path.join(dataDir, 'take-test.mp4');
  // Sideways and bright behind a dim "you".
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xd8d8d8:s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-vf', 'drawbox=x=500:y=200:w=280:h=520:color=0x606060:t=fill', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  const assetsBefore = (await (await get('/api/assets')).json()).data.length;
  const check = (name, body) => fetch(`${base}/api/recording/check?${new URLSearchParams({ filename: name })}`, { method: 'POST', headers: { 'Content-Type': 'video/mp4', 'X-CSRF-Token': token, Cookie: cookie }, body });
  const r = await check('take.mp4', fs.readFileSync(clip));
  assert.equal(r.status, 200);
  const v = (await r.json()).data;
  assert.equal(v.ok, false);
  assert.equal(v.advice[0].id, 'upright');
  assert.ok(v.advice.some((a) => a.id === 'backlight'));
  assert.deepEqual([v.measured.width, v.measured.height], [1280, 720]);
  assert.equal((await (await get('/api/assets')).json()).data.length, assetsBefore, 'the test take is not stored');
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'tmp')).filter((f) => f.startsWith('take')), [], 'and its file is gone');
  assert.equal((await check('take.txt', 'hello')).status, 422);
  assert.equal((await check('take.mp4', 'not a video at all')).status, 422);
  // Looks like an MP4 but is not one: a plain message, no local paths from FFmpeg.
  const broken = await check('take.mp4', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(4000, 7)]));
  assert.equal(broken.status, 422);
  const msg = (await broken.json()).error.message;
  assert.match(msg, /could not be read/);
  assert.doesNotMatch(msg, /tmp|\\|\//, 'no file paths');
});

test('backups: Back up now queues the backup job, Operations shows the vault, the backup folder is checked', async () => {
  const ops = (await (await get('/api/ops')).json()).data;
  assert.deepEqual(ops.vault, { configured: false, lastError: null });
  assert.ok(ops.backups.every((b) => typeof b.databaseOnly === 'boolean'));
  const started = await post('/api/ops/backup');
  assert.equal(started.status, 202);
  assert.equal((await started.json()).data.type, 'ops.backup');
  assert.equal((await post('/api/ops/backup/vault/verify', { stamp: '2026-10-18T02-30-00-000Z' })).status, 422, 'no backup folder set');
  assert.equal((await post('/api/ops/backup/delete', { name: '..\\app.db' })).status, 404, 'only a backup can be deleted');
  assert.equal((await put('/api/settings', { backup: { copyToDir: '\\\\server\\share' } })).status, 422, 'a network share is refused when saved');
  // Inside the server's own data folder: a backup job running now may write a snapshot there.
  const folder = path.join(dataDir, 'backup-folder');
  fs.mkdirSync(folder, { recursive: true });
  try {
    assert.equal((await put('/api/settings', { backup: { copyToDir: folder } })).status, 200);
    const vault = (await (await get('/api/ops')).json()).data.vault;
    assert.equal(vault.configured, true);
    assert.equal(vault.reachable, true);
    assert.equal(typeof vault.count, 'number');
    assert.equal((await post('/api/ops/backup/vault/restore', { stamp: '2000-01-01T00-00-00-000Z' })).status, 404, 'no such snapshot');
    assert.equal((await post('/api/ops/backup/vault/verify', { stamp: '../../app.db' })).status, 404);
  } finally {
    await put('/api/settings', { backup: { copyToDir: '' } });
  }
});
