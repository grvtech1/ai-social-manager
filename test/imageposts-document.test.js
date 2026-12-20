// Phase 09, the shared image document (plan section 1, D1 tests 1-3; step 1 = test 1 and the pure cases of tests 2
// and 3): slides keep an id the app gives them, a post's revisions are derived, old posts read and write as before.
// Synthetic scratch data only; the one render (test 1) draws 4 slides twice with ffmpeg.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { sha256 } from '../src/core/util.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { createImagePost, getImagePost, listImagePosts, setRender, updateCaption, updateSpec } from '../src/imageposts/store.js';
import { imagePostSchema, validateImagePost } from '../src/imageposts/spec.js';
import { slidesForPost } from '../src/imageposts/slides.js';

const db = freshDb('imageposts-document');
const settings = settingsFor(db);
// Modules this step adds: loaded on use, so a missing one fails only its own tests (the RED run shows each reason).
const slidesModule = () => import('../src/imageposts/slides.js');
const documentModule = () => import('../src/imageposts/document.js');
const renderModule = () => import('../src/imageposts/render.js');

const workSpec = {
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

const newsSpec = {
  kind: 'news', language: 'hinglish', title: 'Gemini Gmail',
  slides: [
    { type: 'cover', badge: 'AI NEWS', hook: '*Gemini* ab email ka reply likhega' },
    { type: 'point', heading: 'Kya badla?', body: 'Gmail mein naya button aaya hai jo reply draft karta hai.', sourceIds: ['s1'] },
    { type: 'stat', value: '30 min', label: 'roz bachte hain', sourceIds: ['s1'] },
    { type: 'steps', heading: 'Kaise use karein', steps: ['Email kholo', 'Button dabao'] },
    { type: 'cta', headline: 'Save karo, kaam aayega' },
  ],
  caption: 'Gmail mein Gemini ab reply draft karta hai.',
  hashtags: ['#AI'],
  sources: [{ id: 's1', url: 'https://blog.google/x', publisher: 'Google', title: 'Gemini in Gmail drafts replies' }],
};

const IDS = ['sl_cover01', 'sl_point02', 'sl_stat003', 'sl_steps04', 'sl_cta0005'];
const withIds = (spec) => ({ ...spec, slides: spec.slides.map((s, i) => ({ ...s, id: IDS[i] })) });

/** Fake slide files under data/media, like renderImagePost writes them (same bytes for every post: a golden can pin them). */
function writeSlides(id, stamp, n = 4) {
  const dir = path.join(paths.media, 'image-posts', id, stamp);
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const png = path.join(dir, `0${i + 1}.png`);
    const jpg = path.join(dir, `0${i + 1}.jpg`);
    fs.writeFileSync(png, `png ${stamp} ${i}`);
    fs.writeFileSync(jpg, `jpg ${stamp} ${i}`);
    return { png, jpg, type: 'x' };
  });
}

/** The decoded pixels of a picture, hashed (ffmpeg decodes it; the hash is of the raw frame, not of the file bytes). */
async function pixelsHash(file) {
  const { stdout } = await ffmpeg(['-v', 'error', '-i', file, '-f', 'hash', '-hash', 'sha256', '-'], { timeoutMs: 60_000 });
  return stdout.trim();
}

// ---- D1 test 1: determinism precondition ----

test('RED test 1: one post drawn twice gives the same body hash and the same decoded pixels per slide', async (t) => {
  const { renderImagePost, renderSlideSvg, slideBodyHash } = await renderModule();
  const dirs = ['a', 'b'].map((x) => path.join(paths.media, 'image-posts', 'determinism', x));
  const [one, two] = [await renderImagePost({ post: workSpec, settings, dir: dirs[0] }), await renderImagePost({ post: workSpec, settings, dir: dirs[1] })];
  assert.equal(one.files.length, 4);
  const slides = slidesForPost(workSpec);
  let jpegSame = 0;
  for (let i = 0; i < slides.length; i += 1) {
    const body = slideBodyHash({ slide: slides[i], post: workSpec, settings });
    assert.equal(body, slideBodyHash({ slide: slides[i], post: workSpec, settings }), `slide ${i + 1}: body hash stable`);
    // the body hash is the slide drawn as slide 1 of 1, so it does not depend on where the slide sits
    assert.equal(body, sha256(renderSlideSvg({ slide: slides[i], post: workSpec, settings, index: 0, total: 1 }).svg), `slide ${i + 1}: body hash = SVG at 1 of 1`);
    assert.equal(await pixelsHash(one.files[i].jpg), await pixelsHash(two.files[i].jpg), `slide ${i + 1}: decoded JPEG pixels equal`);
    if (one.files[i].sha256 === two.files[i].sha256) jpegSame += 1;
  }
  const bodies = slides.map((slide) => slideBodyHash({ slide, post: workSpec, settings }));
  assert.equal(new Set(bodies).size, slides.length, 'each slide has its own body hash');
  // JPEG byte equality is a bonus, not the proof: reported, never asserted.
  t.diagnostic(`comparison run: bodyHash + decoded JPEG pixels (asserted); JPEG sha equal on ${jpegSame} of ${slides.length} slides (reported only)`);
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

// ---- D1 test 2 (step 1 cases): old posts read and write as before ----

test('guard (green before and after) test 2: reading a post without ids writes nothing', async () => {
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', origin: 'manual' });
  await setRender(db, post.id, { spec: workSpec, files: writeSlides(post.id, 'read') });
  const row = () => db.get('SELECT * FROM image_posts WHERE id = ?', post.id);
  const before = row();
  getImagePost(db, post.id);
  listImagePosts(db);
  listImagePosts(db, { state: 'review' });
  assert.deepEqual(row(), before, 'every column byte-equal after reading');
});

test('RED test 2: a post saved before ids has legacy-<n> refs, parallel to the drawn slides', async () => {
  const { slideRefsForPost } = await slidesModule();
  assert.deepEqual(slideRefsForPost(workSpec), ['legacy-1', 'legacy-2', 'legacy-3', 'legacy-4']);
  // a news post draws a Sources page before its call to action: a virtual ref, the numbers stay those of its own slides
  assert.deepEqual(slideRefsForPost(newsSpec), ['legacy-1', 'legacy-2', 'legacy-3', 'legacy-4', 'sources', 'legacy-5']);
  assert.equal(slideRefsForPost(newsSpec).length, slidesForPost(newsSpec).length);
  assert.deepEqual(slideRefsForPost(withIds(newsSpec)), [...IDS.slice(0, 4), 'sources', IDS[4]]);
  // a template that draws the call to action as a bar on the last content slide: that slide keeps its host's ref
  const top3 = {
    kind: 'daily', template: 'top3', slides: [{ type: 'cover', id: 'sl_cover01' }, { type: 'rank', rank: 3 }, { type: 'rank', rank: 2 }, { type: 'rank', rank: 1, id: 'sl_rank001' }, { type: 'cta', id: 'sl_cta0005' }],
  };
  assert.deepEqual(slideRefsForPost(top3), ['sl_cover01', 'legacy-2', 'legacy-3', 'sl_rank001']);
  assert.equal(slideRefsForPost(top3).length, slidesForPost(top3).length);
});

// Captured on the Phase 04 code (b132a857) before step 1 changed anything: the raw columns each write leaves.
const GOLDEN = {
  rendered: {
    generation: null,
    slides: '47edb575edc1fb0bcac21650a40158ecd6dfae3693e2adcc9ebf0b667ef53705',
    spec: '13fc7c035ec3829ee0f770c61b0ff706561bf15f1e4ae6198a51d24d599061ac',
    specHash: '1ef76ac36a79f065f9e3b72c0f2908adabaa9fa5267c6cab9eaf2841efa8752d',
  },
  captioned: {
    generation: null,
    slides: '47edb575edc1fb0bcac21650a40158ecd6dfae3693e2adcc9ebf0b667ef53705',
    spec: 'bcd05b510daf7f830648c5d4639924a8a995b0eef779c219dd9fe529bd276574',
    specHash: 'e7834665c66953abdbb8bf71e08816779b65c8f01ca375f79cee3cc46ab71d53',
  },
  edited: {
    generation: null,
    slides: '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945',
    spec: 'da57849356e9c5df73cc19de643fb610813572bfb10a31ffbc059a28be8f22e8',
    specHash: '8ccbf628ae421cdb8694aed9e8c04518e9fd7266b3f0503262515f74f4c9d962',
  },
};

test('guard (green before and after) test 2: with design tools off, a post without ids is written byte for byte as in Phase 04 (golden)', async () => {
  assert.notEqual(settings.imagePosts.designTools, true, 'the switch is off by default');
  const post = createImagePost(db, { kind: 'work', title: 'Meeting notes', origin: 'manual' });
  const raw = () => {
    const row = db.get('SELECT spec_json, spec_hash, slides_json, generation_json FROM image_posts WHERE id = ?', post.id);
    return { spec: sha256(row.spec_json), specHash: row.spec_hash, slides: sha256(row.slides_json.replaceAll(post.id, '<id>')), generation: row.generation_json };
  };
  await setRender(db, post.id, { spec: workSpec, files: writeSlides(post.id, 'golden') });
  const rendered = raw();
  updateCaption(db, post.id, { caption: 'Naya caption: meeting notes ka prompt slide 3 par hai.', hashtags: ['#AI', 'kaam'] });
  const captioned = raw();
  updateSpec(db, post.id, { ...getImagePost(db, post.id).spec, title: 'Meeting notes, 2 minute mein' });
  const edited = raw();
  assert.ok(!/"id":"sl_/.test(db.get('SELECT spec_json FROM image_posts WHERE id = ?', post.id).spec_json), 'no id minted');
  assert.deepEqual({ rendered, captioned, edited }, GOLDEN);
});

// ---- D1 test 3 (pure cases): slide ids ----

test('RED test 3: every slide type may carry an id, and validation keeps it', () => {
  const variants = imagePostSchema.shape.slides.element.options;
  assert.equal(variants.length, 17);
  for (const v of variants) assert.ok('id' in v.shape, `${v.shape.type.value} slide has an id`);
  const checked = validateImagePost(withIds(newsSpec));
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  assert.deepEqual(checked.value.slides.map((s) => s.id), IDS);
  assert.equal(validateImagePost({ ...newsSpec, slides: newsSpec.slides.map((s, i) => (i === 1 ? { ...s, id: 'slide-2' } : s)) }).ok, false, 'an id the app did not give is refused');
});

test('RED test 3: format, guide and altText survive validation; absent, they stay absent (old JSON and hash unchanged)', () => {
  const plain = validateImagePost(workSpec);
  assert.equal(plain.ok, true);
  for (const key of ['format', 'guide', 'altText']) assert.ok(!(key in plain.value), `${key} is never defaulted`);
  assert.ok(plain.value.slides.every((s) => !('id' in s)), 'no id is added by validation');
  const guide = validateImagePost({ ...workSpec, format: 'carousel', guide: true });
  assert.equal(guide.ok, true, JSON.stringify(guide.issues));
  assert.equal(guide.value.format, 'carousel');
  assert.equal(guide.value.guide, true);
  const single = validateImagePost({ ...newsSpec, format: 'single', slides: [newsSpec.slides[1]], altText: 'Gmail ka naya reply button' });
  assert.equal(single.ok, true, JSON.stringify(single.issues));
  assert.equal(single.value.format, 'single');
  assert.equal(single.value.altText, 'Gmail ka naya reply button');
});

test('RED test 3 (D3 single schema, owned by step 1): one slide, classic look, a slide type that can stand alone', () => {
  const single = (over) => validateImagePost({ ...newsSpec, format: 'single', slides: [newsSpec.slides[2]], ...over });
  assert.equal(single({}).ok, true);
  assert.match(single({ slides: newsSpec.slides.slice(1, 3) }).issues.join('\n'), /A single picture has exactly one slide\./);
  assert.match(single({ template: 'newsroom' }).issues.join('\n'), /A single picture uses the classic look\./);
  assert.match(single({ slides: [newsSpec.slides[3]] }).issues.join('\n'), /This kind of slide cannot be a single picture\./);
});

test('guard (green before and after) test 3: a one-slide carousel still fails with today\'s message', () => {
  const r = validateImagePost({ ...workSpec, slides: [workSpec.slides[0]] });
  assert.equal(r.ok, false);
  assert.match(r.issues[0], /^slides: Too small: expected array to have >=4 items$/);
});

test('RED test 3: ensureSlideIds keeps, inherits, mints and refuses duplicates, without changing its input', async () => {
  const { ensureSlideIds } = await documentModule();
  const previous = withIds(workSpec).slides; // sl_cover01 cover, sl_point02 steps, sl_stat003 prompt, sl_steps04 cta
  const input = {
    ...workSpec,
    slides: [
      { ...workSpec.slides[0], id: 'sl_kept0001' },                      // a valid id: kept
      workSpec.slides[1],                                               // same position and type as before: inherits sl_point02
      { type: 'point', heading: 'Naya', body: 'Naya point yahan.' },     // same position, other type: a new id
      workSpec.slides[3],                                               // a cta where a cta was, but its id is taken below
      { ...workSpec.slides[3], id: 'sl_steps04' },                      // holds the old cta id explicitly
    ],
  };
  const frozen = JSON.stringify(input);
  const out = ensureSlideIds(input, previous);
  assert.equal(JSON.stringify(input), frozen, 'input unchanged');
  const ids = out.slides.map((s) => s.id);
  assert.equal(ids[0], 'sl_kept0001');
  assert.equal(ids[1], 'sl_point02');
  assert.match(ids[2], /^sl_[0-9a-z]{6,40}$/);
  assert.ok(!previous.some((s) => s.id === ids[2]), 'a new id, not one from before');
  assert.notEqual(ids[3], 'sl_steps04', 'an id another slide holds is never inherited');
  assert.match(ids[3], /^sl_[0-9a-z]{6,40}$/);
  assert.equal(ids[4], 'sl_steps04');
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ensureSlideIds(out, previous).slides.map((s) => s.id), ids, 'a second pass keeps every id');
  // no previous slides (a new post): every slide gets a new id
  assert.ok(ensureSlideIds(workSpec).slides.every((s) => /^sl_[0-9a-z]{6,40}$/.test(s.id)));
  // two slides with one id: refused (422)
  const dup = { ...workSpec, slides: workSpec.slides.map((s) => ({ ...s, id: 'sl_same0001' })) };
  assert.throws(() => ensureSlideIds(dup, previous), (e) => e.status === 422 && e.message === 'Two slides have the same id.');
});

test('RED: documentRevisions splits a post into source, design, caption and delivery revisions', async () => {
  const { documentRevisions } = await documentModule();
  const drawn = [{ id: IDS[0], sha256: 'a' }, { id: IDS[1], sha256: 'b' }];
  const base = { spec: withIds(newsSpec), slides: drawn };
  const r = documentRevisions(base);
  assert.deepEqual(Object.keys(r).sort(), ['caption', 'delivery', 'design', 'source']);
  for (const v of Object.values(r)) assert.match(v, /^[0-9a-f]{64}$/);
  const diff = (post) => Object.entries(documentRevisions(post)).filter(([k, v]) => r[k] !== v).map(([k]) => k).sort();
  const headline = { ...base, spec: { ...base.spec, slides: base.spec.slides.map((s, i) => (i === 1 ? { ...s, heading: 'Naya heading' } : s)) } };
  assert.deepEqual(diff(headline), ['design']);
  assert.deepEqual(diff({ ...base, spec: { ...base.spec, caption: 'Naya caption, Gemini ab reply likhta hai.' } }), ['caption']);
  assert.deepEqual(diff({ ...base, spec: { ...base.spec, hashtags: ['#Gemini'] } }), ['caption']);
  assert.deepEqual(diff({ ...base, slides: [drawn[0], { ...drawn[1], sha256: 'c' }] }), ['delivery']);
  assert.deepEqual(diff({ ...base, spec: { ...base.spec, format: 'carousel' } }), [], 'an absent format is a carousel');
  assert.ok(diff({ ...base, spec: { ...base.spec, sources: [{ ...base.spec.sources[0], title: 'Other title' }] } }).includes('source'));
  // a source re-pointed: the slide now cites nothing
  assert.ok(diff({ ...base, spec: { ...base.spec, slides: base.spec.slides.map((s, i) => (i === 2 ? { ...s, sourceIds: [] } : s)) } }).includes('source'));
  // moving slides changes the design, not the sources
  const moved = { ...base, spec: { ...base.spec, slides: [base.spec.slides[0], base.spec.slides[2], base.spec.slides[1], ...base.spec.slides.slice(3)] } };
  assert.deepEqual(diff(moved), ['design']);
  assert.ok(diff({ ...base, spec: { ...base.spec, guide: true } }).includes('design'));
});
