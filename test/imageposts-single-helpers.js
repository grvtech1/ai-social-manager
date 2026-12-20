// Shared by the tests of Phase 09 D3 (the single-image creator): a news post to take a slide from, and singles made the
// way the app makes them (single.js), their pictures stood in for by fake files unless a test draws them itself.
// Synthetic data only. The design tools must be ON in `db` before a post is made here (the slides get their ids then).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { approveImagePost, createImagePost, getImagePost, setRender } from '../src/imageposts/store.js';
import { slidesForPost } from '../src/imageposts/slides.js';

export const NEWS = Object.freeze({
  kind: 'news', template: 'classic', language: 'hinglish', title: 'Gemini Gmail',
  slides: [
    { type: 'cover', badge: 'AI NEWS', hook: '*Gemini* ab email ka reply likhega', sub: null },
    { type: 'point', heading: 'Kya badla?', body: 'Gmail mein naya button aaya hai jo reply draft karta hai.', sourceIds: ['s1'] },
    { type: 'stat', value: '30 min', label: 'roz bachte hain', sourceIds: ['s1'] },
    { type: 'steps', heading: 'Kaise use karein', steps: ['Email kholo', 'Button dabao'] },
    { type: 'cta', headline: 'Save karo, kaam aayega', sub: null },
  ],
  caption: 'Gmail mein Gemini ab reply draft karta hai. Kya aap try karenge?',
  hashtags: ['#AI', '#Gmail'],
  sources: [{ id: 's1', url: 'https://blog.google/x', publisher: 'Google', title: 'Gemini in Gmail drafts replies', evidenceId: 'ev_gmail01' }],
});

/** Fake slide files under data/media, like renderImagePost writes them (bytes differ per post and stamp). */
export function writeSlides(id, stamp, n = 1) {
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

/** A post drawn from `spec` the way the make job leaves it (fake slide files): in review. */
export async function parentPost(db, spec = NEWS, stamp = 'parent') {
  const post = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template ?? 'classic', evidenceIds: spec.sources?.map((s) => s.evidenceId).filter(Boolean) ?? [] });
  await setRender(db, post.id, { spec, files: writeSlides(post.id, stamp, slidesForPost(spec).length) });
  return getImagePost(db, post.id);
}

/** A single made from slide `at` (a place in the post) of a news post, drawn with a fake picture: in review. */
export async function reviewSingle(db, { at = 1, stamp = 'single', spec = NEWS } = {}) {
  const { createSingleFrom } = await import('../src/imageposts/single.js');
  const parent = await parentPost(db, spec, `${stamp}-parent`);
  const { post } = createSingleFrom(db, parent.id, { slideId: parent.spec.slides[at].id });
  await setRender(db, post.id, { spec: post.spec, files: writeSlides(post.id, stamp, 1) });
  return { parent, single: getImagePost(db, post.id) };
}

/** The same single, approved. */
export async function approvedSingle(db, options) {
  const made = await reviewSingle(db, options);
  await approveImagePost(db, made.single.id);
  return { ...made, single: getImagePost(db, made.single.id) };
}
