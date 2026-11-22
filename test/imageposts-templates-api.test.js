// Post templates through the API on a real app process (the AI is a FAKE OpenAI-compatible server on this PC that
// answers in the template it is asked for): the picker's list and preview pictures, a post made in a template, Auto,
// a template that does not suit the kind, a rewrite in another template, and a real photo slide with its credit.
// Nothing reaches the internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { svgToPng } from '../src/media/slides.js';
import { pauseFixtureScheduler } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 21000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-tpl-api-'));
let child;
let token;
let cookie;
let ai;
let aiPort;

const NAMES = { breaking: 'Breaking News', chat: 'Chat Screenshot', quiz: 'Guess Karo', mistake: 'Galti vs Sahi', top3: 'Top 3 Countdown' };
/** The fake AI answers in the template its instructions name (the sample's words), else a classic post. */
function answerFor(system) {
  const id = Object.keys(NAMES).find((k) => system.includes(`TEMPLATE: ${NAMES[k]}`));
  if (id) {
    const { title, slides, caption, hashtags } = JSON.parse(JSON.stringify(TEMPLATE_SAMPLES[id]));
    return { title, slides: slides.map((s) => ({ ...s, sourceIds: [] })), caption, hashtags };
  }
  return {
    title: 'Excel formula', caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula use karte ho?', hashtags: ['#AI'],
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: null },
      { type: 'steps', heading: 'Kaise karein', steps: ['Columns ke naam batao', 'Formula paste karo'] },
      { type: 'prompt', label: 'Copy karo', prompt: 'Har naam ka total nikalne ka Excel formula do: [columns].', note: null },
      { type: 'cta', headline: 'Save karo', sub: null },
    ],
  };
}

async function waitFor(fn, ms, description) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`${description} did not finish within ${ms / 1000}s`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const send = (method, p, body) => fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body ?? {}) });
const json = async (r) => (await r.json()).data;
const ready = (id) => waitFor(async () => {
  const response = await get(`/api/image-posts/${id}`);
  assert.equal(response.status, 200);
  const d = await json(response);
  assert.notEqual(d.state, 'failed', d.lastError || `Image post ${id} failed`);
  return d.state === 'review' ? d : null;
}, 150_000, `Image post ${id} render`);

test.before(async () => {
  pauseFixtureScheduler(dataDir);
  ai = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const system = JSON.parse(body).messages?.find((m) => m.role === 'system')?.content ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'fake-ai', choices: [{ message: { content: JSON.stringify(answerFor(system)) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
    });
  });
  await new Promise((r) => ai.listen(0, '127.0.0.1', r));
  aiPort = ai.address().port;
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir }, stdio: 'ignore' });
  await waitFor(() => fetch(`${base}/api/health`).then((response) => response.ok, () => false), 90_000, 'Test server startup');
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  const html = await (await get('/')).text();
  token = html.match(/name="csrf-token" content="([^"]+)"/)[1];
  const s = await send('PUT', '/api/settings', { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'fake', baseUrl: `http://127.0.0.1:${aiPort}/v1`, model: 'fake-ai', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false }, imagePosts: { ai: 'main' } });
  assert.equal(s.status, 200);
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

test('the picker lists every template with a real preview picture of its cover', async () => {
  const opts = await json(await get('/api/image-posts/options'));
  assert.equal(opts.template, 'auto');
  assert.deepEqual(opts.templates.map((t) => t.id), ['newsroom', 'breaking', 'chat', 'quiz', 'mistake', 'top3', 'classic']);
  for (const t of opts.templates) {
    assert.ok(t.name && t.help && t.kinds.length, t.id);
    const pic = await get(t.preview);
    assert.equal(pic.status, 200, `${t.id} preview`);
    assert.match(pic.headers.get('content-type') ?? '', /image\/jpeg/);
    assert.ok((await pic.arrayBuffer()).byteLength > 10_000, `${t.id} preview is a picture`);
  }
  assert.equal((await get('/api/image-posts/templates/magazine/preview')).status, 404);
});

test('a post made in a template is written and drawn in it; one that does not suit the kind is refused', async () => {
  assert.equal((await send('POST', '/api/image-posts', { kind: 'work', theme: 'email ka professional reply', template: 'breaking' })).status, 422);
  assert.equal((await send('POST', '/api/image-posts', { kind: 'work', theme: 'email ka professional reply', template: 'magazine' })).status, 422);
  const made = await send('POST', '/api/image-posts', { kind: 'work', theme: 'email ka professional reply', template: 'mistake' });
  assert.equal(made.status, 202);
  const { post } = await json(made);
  assert.equal(post.template, 'mistake');
  const d = await ready(post.id);
  assert.equal(d.template, 'mistake');
  assert.equal(d.spec.template, 'mistake');
  assert.equal(d.slideFiles.length, d.spec.slides.length - 1, 'the call to action is a bar on the last slide');
  assert.deepEqual(d.renderIssues, []);
  const list = await json(await get('/api/image-posts'));
  assert.equal(list.find((p) => p.id === post.id).template, 'mistake');
});

test('Auto picks a template that suits the post; a rewrite keeps it or switches when asked', async () => {
  const { post } = await json(await send('POST', '/api/image-posts', { kind: 'daily', theme: 'WhatsApp ya family message likhwana', template: 'auto' }));
  assert.ok(['chat', 'quiz', 'top3'].includes(post.template), post.template);
  await ready(post.id);
  const again = await json(await send('POST', `/api/image-posts/${post.id}/rewrite`, {}));
  assert.equal(again.post.template, post.template);
  await ready(again.post.id);
  const quiz = await json(await send('POST', `/api/image-posts/${again.post.id}/rewrite`, { template: 'quiz' }));
  assert.equal(quiz.post.template, 'quiz');
  const d = await ready(quiz.post.id);
  assert.deepEqual(d.spec.slides[0].options, ['HAAN', 'NAHI']);
});

test('a real photo goes in as a slide with its credit, and needs no privacy tick to approve', async () => {
  const { post } = await json(await send('POST', '/api/image-posts', { kind: 'work', theme: 'meeting notes ka summary', template: 'mistake' }));
  await ready(post.id);
  const png = svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#3B6EA5"/></svg>');
  const q = new URLSearchParams({ kind: 'image', usage_rights: 'cc', filename: 'office.png', license: 'CC BY 2.0', attribution: 'Photo: Jane Doe, CC BY 2.0' });
  const up = await fetch(`${base}/api/assets?${q}`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-CSRF-Token': token, Cookie: cookie }, body: png });
  assert.equal(up.status, 201);
  const asset = await json(up);
  const noCredit = await send('POST', `/api/image-posts/${post.id}/shots`, { assetId: asset.id, heading: 'Office', caption: null, after: 1 });
  assert.equal(noCredit.status, 422, 'a photo needs its credit line');
  const added = await send('POST', `/api/image-posts/${post.id}/shots`, { assetId: asset.id, heading: 'Office', caption: 'Aisa dikhta hai *asli* office', credit: 'Photo: Jane Doe, CC BY 2.0', after: 1 });
  assert.equal(added.status, 202);
  const d = await ready(post.id);
  const shot = d.spec.slides.find((s) => s.type === 'shot');
  assert.equal(shot.credit, 'Photo: Jane Doe, CC BY 2.0');
  assert.deepEqual(d.renderIssues, []);
  assert.equal((await send('POST', `/api/image-posts/${post.id}/approve`)).status, 200);
});
