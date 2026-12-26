// Instagram's "AI info" label on a picture post (Meta changelog, 16 Dec 2026): is_ai_generated goes on the carousel
// container only. The tick is on by itself when a picture drawn into the slides is known to be made by AI, and his own
// tick wins. No network: the Graph API is a fake fetch and the publisher is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';
import { svgToPng } from '../src/media/slides.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { instagramPublishCarousel } from '../src/publishing/instagram.js';
import { makeImagePost, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { getImagePost, setIgState } from '../src/imageposts/store.js';
import { mergeGeneration } from '../src/imageposts/document.js';
import { aiLabelFor, setAiLabel } from '../src/imageposts/ai-label.js';
import { addApprovedPost } from './fb-post-helpers.js';

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** Publish a two-picture carousel against a fake Graph API; returns the bodies of the container calls. */
async function containerBodies(t, extra) {
  const bodies = [];
  let n = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts = {}) => {
    const { pathname } = new URL(String(url));
    if (opts.method === 'POST' && pathname.endsWith('/media')) {
      bodies.push(Object.fromEntries(new URLSearchParams(String(opts.body))));
      n += 1;
      return json({ id: `c${n}` });
    }
    if (opts.method === 'POST') return json({ id: 'm1' });
    if (pathname.endsWith('/content_publishing_limit')) return json({ data: [] });
    return json({ id: 'm1', status_code: 'FINISHED', permalink: 'https://www.instagram.com/p/X/', timestamp: '2026-12-27T10:00:00+0000' });
  });
  await instagramPublishCarousel({ token: 't', userId: '17840000', version: 'v26.0', imageUrls: ['https://x.example/a', 'https://x.example/b'], caption: 'c', onState: async () => {}, wait: async () => {}, ...extra });
  return bodies;
}

test('the AI label is sent on the carousel container only', async (t) => {
  const bodies = await containerBodies(t, { aiLabel: true });
  assert.deepEqual(bodies.map((b) => [b.media_type ?? 'item', b.is_ai_generated ?? null]), [['item', null], ['item', null], ['CAROUSEL', 'true']]);
});

test('without the tick no AI label is sent at all', async (t) => {
  const bodies = await containerBodies(t, {});
  assert.ok(bodies.every((b) => !('is_ai_generated' in b)));
});

/** An approved post with his creator photo set in settings, made by AI or not. */
async function world(name, { aiMade }) {
  const db = freshDb(name);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${name}-me.png`);
  fs.writeFileSync(file, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><circle cx="150" cy="200" r="60" fill="#C68642"/></svg>'));
  const add = (id, made) => db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
    VALUES (?, 'creator_cutout', ?, 'me.png', 'x', 'user_upload', '', '', 'owned', '', '["instagram"]', 1, 0, 0, NULL, ?, ?)`, id, file, nowIso(), JSON.stringify({ face: { cx: 150, cy: 200, h: 140 }, aiMade: made }));
  add('ast_creator01', aiMade);
  add('ast_creator02', false);
  const settingsWith = (assetId) => settingsFor(db, { publishing: { mode: 'publish_approved' }, imagePosts: { creator: { assetId, onCover: true } } });
  const settings = settingsWith('ast_creator01');
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'AI PopUp', scopes: ['instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const post = await addApprovedPost(db);
  const sent = [];
  const publish = async (args) => { sent.push(args); return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/X/', configIssue: null }; };
  const secrets = { has: () => false, get: async () => null, getJson: async () => null, setJson: async () => {} };
  const run = () => publishImagePostInstagram({ db, secrets, settings, postId: post.id, getToken: async () => ({ access_token: 't', user_id: '17840000' }), origin: 'https://laptop.ts.net', publish });
  return { db, settings, settingsWith, post, sent, run, get: () => getImagePost(db, post.id) };
}

test('an AI creator photo ticks the post by itself and the publisher is told', async () => {
  const w = await world('ailabel-ai', { aiMade: true });
  assert.equal(aiLabelFor(w.db, w.settings, w.get()), true);
  await w.run();
  assert.equal(w.sent[0].aiLabel, true);
});

test('a real creator photo leaves the tick off', async () => {
  const w = await world('ailabel-real', { aiMade: false });
  await w.run();
  assert.equal(w.sent[0].aiLabel, false);
});

test('his own tick wins, both ways, and survives the AI writing the post again', async () => {
  const off = await world('ailabel-off', { aiMade: true });
  setAiLabel(off.db, off.post.id, false);
  assert.equal(off.get().state, 'approved', 'the label is not part of what he approved');
  await off.run();
  assert.equal(off.sent[0].aiLabel, false);
  assert.equal(mergeGeneration(off.get().generation, { model: 'x' }, { rewrite: true }).aiLabel, false);

  const on = await world('ailabel-on', { aiMade: false });
  setAiLabel(on.db, on.post.id, true);
  await on.run();
  assert.equal(on.sent[0].aiLabel, true);
});

test('drawing notes that an AI picture went in; changing the photo afterwards does not take the label off', async () => {
  const w = await world('ailabel-drawn', { aiMade: true });
  w.db.run(`UPDATE image_posts SET state = 'generating', approved_hash = NULL WHERE id = ?`, w.post.id);
  const render = async ({ dir }) => {
    fs.mkdirSync(dir, { recursive: true });
    const files = w.get().spec.slides.map((s, i) => ({ png: path.join(dir, `${i}.png`), jpg: path.join(dir, `${i}.jpg`), type: s.type }));
    for (const f of files) { fs.writeFileSync(f.png, 'png'); fs.writeFileSync(f.jpg, 'jpg'); }
    return { files, issues: [] };
  };
  await makeImagePost({ db: w.db, secrets: {}, settings: w.settings, postId: w.post.id, rewrite: false, render });
  assert.equal(aiLabelFor(w.db, w.settingsWith('ast_creator02'), w.get()), true);
});

test('once Instagram has the carousel the tick cannot be changed', async () => {
  const w = await world('ailabel-late', { aiMade: false });
  setIgState(w.db, w.post.id, { items: ['1', '2'], carouselId: 'c1' });
  assert.throws(() => setAiLabel(w.db, w.post.id, true), /can not be changed/);
});
