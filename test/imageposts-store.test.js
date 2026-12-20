// Image post storage: he approves the exact pictures and caption; any change afterwards takes the approval back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import {
  createImagePost, getImagePost, listImagePosts, setRender, updateCaption, updateSpec, approveImagePost, rejectImagePost, markPosted, failImagePost,
} from '../src/imageposts/store.js';

const db = freshDb('imageposts-store');

const spec = {
  kind: 'work', language: 'hinglish', title: 'Meeting notes',
  slides: [
    { type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke *notes* 2 minute mein', sub: null },
    { type: 'steps', heading: 'Kaise', steps: ['Transcript copy karo', 'Prompt paste karo'] },
    { type: 'prompt', label: 'Copy karo', prompt: 'Is meeting ka 5 point summary banao, owner aur deadline ke saath.', note: null },
    { type: 'cta', headline: 'Save karo', sub: null },
  ],
  caption: 'Meeting notes ka sabse aasaan tareeka, prompt slide 3 par.',
  hashtags: ['#AI'], sources: [],
};

/** Fake slide files under data/media, like renderImagePost writes them. */
function writeSlides(id, stamp, n = 4) {
  const dir = path.join(paths.media, 'image-posts', id, stamp);
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const png = path.join(dir, `0${i + 1}.png`);
    const jpg = path.join(dir, `0${i + 1}.jpg`);
    fs.writeFileSync(png, `png ${id} ${stamp} ${i}`);
    fs.writeFileSync(jpg, `jpg ${id} ${stamp} ${i}`);
    return { png, jpg, type: 'x' };
  });
}

test('a new post starts generating; a render puts it in review with relative paths and hashes', async () => {
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', theme: 'meeting notes', origin: 'manual' });
  assert.equal(post.state, 'generating');
  const files = writeSlides(post.id, 'r1');
  const stored = await setRender(db, post.id, { spec, files, issues: ['slide 2: text'] });
  assert.equal(stored.state, 'review');
  assert.equal(stored.spec.title, 'Meeting notes');
  assert.equal(stored.slides.length, 4);
  assert.ok(!path.isAbsolute(stored.slides[0].jpg), 'paths are stored relative to data/media');
  assert.match(stored.slides[0].sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(stored.renderIssues, ['slide 2: text']);
  assert.ok(listImagePosts(db).some((p) => p.id === post.id));
  assert.ok(listImagePosts(db, { state: 'review' }).some((p) => p.id === post.id));
});

test('setRender refuses an invalid spec and files outside data/media', async () => {
  const post = createImagePost(db, { kind: 'work', title: 'x', origin: 'manual' });
  await assert.rejects(setRender(db, post.id, { spec: { ...spec, slides: spec.slides.slice(0, 2) }, files: writeSlides(post.id, 'r1') }), /slides/);
  await assert.rejects(setRender(db, post.id, { spec, files: [{ png: 'C:/Windows/win.ini', jpg: 'C:/Windows/win.ini' }] }), /media/);
});

test('approve binds the exact pictures; a changed file, caption or spec takes the approval back', async () => {
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', origin: 'manual' });
  const files = writeSlides(post.id, 'r1');
  await setRender(db, post.id, { spec, files });
  const ok = await approveImagePost(db, post.id);
  assert.equal(ok.state, 'approved');
  assert.match(ok.approvedHash, /^[0-9a-f]{64}$/);

  // a slide file changed on disk after the render: approval refused
  const p2 = createImagePost(db, { kind: 'work', title: 'b', origin: 'manual' });
  const f2 = writeSlides(p2.id, 'r1');
  await setRender(db, p2.id, { spec, files: f2 });
  fs.writeFileSync(f2[1].jpg, 'tampered');
  await assert.rejects(approveImagePost(db, p2.id), /changed/);

  const edited = updateCaption(db, post.id, { caption: 'Naya caption jo kaafi lamba hai, bas.', hashtags: ['#AI', 'Office'] });
  assert.equal(edited.state, 'review');
  assert.equal(edited.approvedHash, null);
  assert.deepEqual(edited.spec.hashtags, ['#AI', '#Office']);
  assert.throws(() => updateCaption(db, post.id, { caption: 'short', hashtags: [] }), /caption/);

  const respec = updateSpec(db, post.id, { ...spec, title: 'Meeting notes v2' });
  assert.equal(respec.state, 'generating', 'new slide text needs a new render');
  assert.deepEqual(respec.slides, []);
  await assert.rejects(approveImagePost(db, post.id), /review/);
});

test('reject, fail and manual "posted" marks', async () => {
  const post = createImagePost(db, { kind: 'daily', title: 'Trip', origin: 'auto' });
  await setRender(db, post.id, { spec: { ...spec, kind: 'daily' }, files: writeSlides(post.id, 'r1') });
  assert.throws(() => markPosted(db, post.id, { platform: 'instagram' }), /approve/i);
  await approveImagePost(db, post.id);
  const yt = markPosted(db, post.id, { platform: 'youtube', url: 'https://www.youtube.com/post/Ugkx123' });
  assert.equal(yt.state, 'published');
  assert.ok(yt.ytPostedAt);
  assert.throws(() => markPosted(db, post.id, { platform: 'youtube', url: 'javascript:alert(1)' }), /link/);
  const r = createImagePost(db, { kind: 'daily', title: 'r', origin: 'manual' });
  assert.equal(rejectImagePost(db, r.id, 'galat fact').state, 'rejected');
  const f = createImagePost(db, { kind: 'daily', title: 'f', origin: 'manual' });
  assert.equal(failImagePost(db, f.id, 'AI down').lastError, 'AI down');
  assert.throws(() => getImagePost(db, 'ip_missing'), /not found/i);
});

// ---- A5: an imported carousel design is frozen ----
const importedGeneration = (extra = {}) => ({ method: 'import', at: '2026-12-20T00:00:00.000Z', import: { opId: 'op_store_0001', payloadDigest: 'd'.repeat(64), manifest: { slides: [] }, checks: 'pending', ...extra } });

async function reviewPost(generation) {
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', origin: 'manual' });
  await setRender(db, post.id, { spec, files: writeSlides(post.id, 'r1'), generation });
  return getImagePost(db, post.id);
}

test('importStatus: none for a normal post, legacy_unverified for an old import, then saved_unchecked and verified', async () => {
  assert.equal((await reviewPost(null)).importStatus, null);
  assert.equal((await reviewPost({ method: 'import', at: 'x', note: 'old.json' })).importStatus, 'legacy_unverified');
  assert.equal((await reviewPost(importedGeneration())).importStatus, 'saved_unchecked');
  assert.equal((await reviewPost(importedGeneration({ checks: 'failed' }))).importStatus, 'saved_unchecked');
  assert.equal((await reviewPost(importedGeneration({ checks: 'passed' }))).importStatus, 'verified');
});

test('updateSpec refuses a frozen import (saved or legacy), says why, and writes nothing', async () => {
  for (const generation of [importedGeneration(), { method: 'import', at: 'x', note: 'old.json' }]) {
    const post = await reviewPost(generation);
    const audits = db.get('SELECT COUNT(*) AS n FROM audit_log').n;
    assert.throws(() => updateSpec(db, post.id, { ...spec, title: 'Changed' }), (e) => e.code === 'conflict' && /imported design/.test(e.message) && /template/i.test(e.hint));
    assert.deepEqual(getImagePost(db, post.id), post, 'the post is exactly as it was');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM audit_log').n, audits);
  }
});

test('a frozen import still takes a new caption (the pictures stay) and, once verified, can be approved', async () => {
  const post = await reviewPost(importedGeneration({ checks: 'passed' }));
  const edited = updateCaption(db, post.id, { caption: 'A new caption for this imported design.', hashtags: ['#AI'] });
  assert.equal(edited.state, 'review');
  assert.equal(edited.importStatus, 'verified');
  assert.equal((await approveImagePost(db, post.id)).state, 'approved');
});

test('approve is refused while the checks of an import are pending or failed; legacy and verified stay approvable', async () => {
  for (const checks of ['pending', 'failed']) {
    const post = await reviewPost(importedGeneration({ checks }));
    await assert.rejects(approveImagePost(db, post.id), (e) => e.code === 'conflict' && /checks of this imported design are not finished or have failed/.test(e.message) && /Run the checks again/.test(e.hint));
    assert.deepEqual(getImagePost(db, post.id), post, 'nothing was written');
  }
  for (const generation of [importedGeneration({ checks: 'passed' }), { method: 'import', at: 'x', note: 'old.json' }]) {
    assert.equal((await approveImagePost(db, (await reviewPost(generation)).id)).state, 'approved');
  }
});
