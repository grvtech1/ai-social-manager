// Shared by the Picture posts browser tests (test/v5-pictures-browser.test.js, v5-pictures-edit-browser.test.js): the seeded posts drawn by the app's own renderer,
// and the network layer that answers every /api/image-posts request. Not a test file. Synthetic samples only; nothing reaches a real platform.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { validateImagePost } from '../src/imageposts/spec.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { renderImagePost } from '../src/imageposts/render.js';
import { createImagePost, setRender } from '../src/imageposts/store.js';
import { settingsFor } from './helpers.js';

export const PLAN = Object.freeze([['review', 'breaking'], ['approved', 'chat'], ['drawing', 'quiz'], ['posted', 'mistake'], ['failed', 'top3'], ['rejected', 'newsroom']]);
const iso = () => new Date().toISOString();

/** One sample post drawn by the app's own renderer, stored as a post in review. */
async function drawn(db, settings, template) {
  const checked = validateImagePost(structuredClone(TEMPLATE_SAMPLES[template]));
  assert.ok(checked.ok, checked.issues?.join('; '));
  const post = createImagePost(db, { kind: checked.value.kind, title: checked.value.title, template });
  const dir = path.join(paths.media, 'image-posts', post.id, 'r1');
  const { files, issues } = await renderImagePost({ post: checked.value, settings, dir });
  await setRender(db, post.id, { spec: checked.value, files, issues, renderDir: dir });
  return post.id;
}

/** The states, set in the scratch database the way the app leaves them. */
export async function seedPosts(db) {
  const settings = settingsFor(db);
  const ids = {};
  for (const [name, template] of PLAN) ids[name] = await drawn(db, settings, template);
  const now = iso();
  db.run("UPDATE image_posts SET state = 'generating' WHERE id = ?", ids.drawing);
  db.run("UPDATE image_posts SET state = 'approved', approved_hash = 'synthetic', approved_at = ? WHERE id = ?", now, ids.approved);
  db.run("UPDATE image_posts SET state = 'published', approved_hash = 'synthetic', ig_posted_at = ?, ig_url = 'https://www.instagram.com/p/synthetic1/', fb_posted_at = ?, fb_url = 'https://www.facebook.com/synthetic/posts/1' WHERE id = ?", now, now, ids.posted);
  db.run("UPDATE image_posts SET state = 'failed', last_error = 'The AI did not answer in time' WHERE id = ?", ids.failed);
  db.run("UPDATE image_posts SET state = 'rejected', last_error = 'Too many words on slide 3' WHERE id = ?", ids.rejected);
  return { posts: ids };
}

export const readJson = async (server, p) => (await (await fetch(server.base + p, { headers: { cookie: `${SESSION_COOKIE}=${server.key}` } })).json()).data;
export const READY = { ready: true, missing: [], mode: 'publish_approved', via: 'synthetic' };

/** Answers every /api/image-posts request at the network layer. GET: the copies in `model`. Anything else: recorded, then answered by `fake.handle` ('lost' drops the reply); never sent on. */
export async function fakeServer(page, model, first) {
  const writes = [];
  const fake = { writes, handle: first, pass: () => false, async off() { await page.send('Fetch.disable').catch(() => {}); } };
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/image-posts*', requestStage: 'Request' }] });
  page.on('Fetch.requestPaused', async (p) => {
    const { method, url, postData } = p.request;
    const route = new URL(url).pathname;
    const say = (verdict) => page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: verdict.status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(verdict.json)).toString('base64') }).catch(() => {});
    if (method === 'GET') {
      if (fake.pass(route)) { await page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}); return; } // a read the test wants from the throw-away server itself
      const id = route.split('/')[3];
      if (!id) { await say({ status: 200, json: { ok: true, data: structuredClone(model.list), error: null } }); return; }
      const detail = model.detail[id];
      await say(detail ? { status: 200, json: { ok: true, data: structuredClone(detail), error: null } } : { status: 404, json: { ok: false, data: null, error: { code: 'not_found', message: 'No such post' } } });
      return;
    }
    const write = { method, route, body: postData ? JSON.parse(postData) : null };
    writes.push(write);
    const verdict = await fake.handle(write); // a handler may answer later (a Promise): that holds the answer
    if (verdict === 'lost') await page.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionRefused' }).catch(() => {});
    else await say(verdict);
  });
  return fake;
}

/** windowShot(page)('arrange-drag-390') saves the window as he sees it. A picture of the whole page moves a phone's page to its end, and what stays in the window (a question, a bar) then lies at the wrong place. */
export const windowShot = (page) => async (name) => {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  const image = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
};

export const okJson = (data) => ({ status: 200, json: { ok: true, data, error: null } });
export const refuse = (status, code, message, hint = '') => ({ status, json: { ok: false, data: null, error: { code, message, hint } } });
