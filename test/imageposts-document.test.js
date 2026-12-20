// Phase 09, the shared image document (plan section 1, D1 tests 1-3; step 1 = test 1 and the pure cases of tests 2
// and 3): slides keep an id the app gives them, a post's revisions are derived, old posts read and write as before.
// Synthetic scratch data only; the one render (test 1) draws 4 slides twice with ffmpeg.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { canonicalJson, sha256 } from '../src/core/util.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { approveImagePost, createImagePost, getImagePost, listImagePosts, markPosted, setRender, updateCaption, updateSpec } from '../src/imageposts/store.js';
import { duplicateSlide, moveSlide, swapHook } from '../src/imageposts/edits.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { imagePostSchema, slideText, validateImagePost } from '../src/imageposts/spec.js';
import { slideRefsForPost, slidesForPost } from '../src/imageposts/slides.js';
import { findAnswer, specUnits } from '../src/content/hook-answer.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';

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

// ======================================================================================================
// Step 2a: the write points, the HTTP routes, the hook link, undo (D1 tests 2-13 and lead rulings 1-6).
// Each test says RED (fails on 2bb2d5cf for the reason in its title) or "guard (green before and after)".
// The make job's drawing is stood in for by fake slide files (writeSlides) unless a test says it draws.
// ======================================================================================================

const switchOn = () => settingsFor(db, { imagePosts: { designTools: true } });
const switchOff = () => settingsFor(db, { imagePosts: { designTools: false } });
const rawOf = (id) => db.get('SELECT spec_json, spec_hash, slides_json, generation_json, state, approved_hash FROM image_posts WHERE id = ?', id);
const generationOf = (id) => JSON.parse(rawOf(id).generation_json ?? 'null');
const undoOf = (id) => generationOf(id)?.undo ?? [];
const idsOf = (id) => getImagePost(db, id).spec.slides.map((s) => s.id);
const stripIds = (spec) => ({ ...spec, slides: spec.slides.map(({ id: _id, ...slide }) => slide) });
const SL_ID = /^sl_[0-9a-z]{6,40}$/;
const OWN_KEYS = /"(id|guide|altText)":|"format":"(single|carousel)"/; // the specs below have no sources, so no source "id" key (a hook record has its own format)
const OFF_SENTENCE = 'Design tools for image posts are switched off.';
const OFF_HINT = 'Turn them on in Settings, AI.';
const CHANGED = 'This post changed. Look again, then undo.';
const HOOK_B = 'Meeting ka 5 point summary'; // answered by the prompt slide (slide 3)
const hookSpec = { ...workSpec, hookOptions: [HOOK_B] };
const secrets = { has: () => false, get: async () => null };

/** A post drawn from `spec` the way the make job leaves it (fake slide files): in review. */
async function madePost(spec, stamp, n = slidesForPost(spec).length) {
  const post = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template ?? 'classic' });
  await setRender(db, post.id, { spec, files: writeSlides(post.id, stamp, n) });
  return getImagePost(db, post.id);
}

/** The same post drawn again after an edit (the end of the redraw job): back in review. */
async function redrawn(id, stamp) {
  const post = getImagePost(db, id);
  return setRender(db, id, { spec: post.spec, files: writeSlides(id, stamp, slidesForPost(post.spec).length) });
}

/** A post that already holds slide ids while the switch is off (made while it was on, or restored): the spec is written straight in. */
async function postWithIds(spec, stamp) {
  const post = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template ?? 'classic' });
  const checked = validateImagePost(spec);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ? WHERE id = ?', JSON.stringify(checked.value), sha256(canonicalJson(checked.value)), post.id);
  await setRender(db, post.id, { spec: getImagePost(db, post.id).spec, files: writeSlides(post.id, stamp, slidesForPost(spec).length) });
  return getImagePost(db, post.id);
}

// The routes, in process (like imageposts-single-guard): no server, no network.
const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
const R = (suffix = '') => `/api/image-posts/:id${suffix}`;
async function http(method, route, params, body) {
  const handler = table.get(`${method} ${route}`);
  if (!handler) return { status: 404, body: { ok: false, error: { code: 'not_found', message: 'No such route' } } }; // a route not built yet
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
  const out = {};
  const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
  try {
    await handler(req, res, params, new URL('http://127.0.0.1/x'));
  } catch (err) {
    fail(res, err);
  }
  return out;
}

const aiDraft = (decorate = (slide) => slide, extra = {}) => ({
  title: 'Excel formula',
  slides: [
    { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
    { type: 'steps', heading: 'Kaise', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
    { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam, B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
    { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
  ].map(decorate),
  caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?',
  hashtags: ['#AI', '#Excel'],
  ...extra,
});
async function aiPost(data) {
  const post = createImagePost(db, { kind: 'work', title: 'Excel formula', theme: 'Excel formula likhwana' });
  await makeImagePost({ db, secrets, settings: settingsFor(db), postId: post.id, callAi: async () => ({ provider: 'fake', model: 'f', usd: 0, data }), aiReady: true });
  return post.id;
}

// ---- lead ruling 1: the switch-off strip ----

const POISON = {
  id: (spec) => withIds(spec),
  format: (spec) => ({ ...spec, format: 'single' }),
  guide: (spec) => ({ ...spec, guide: true }),
  altText: (spec) => ({ ...spec, altText: 'Sneaked in alt text' }),
};

test('RED ruling 1 (OFF): updateSpec stores no id, format, guide or altText (raw spec_json and spec_hash equal the same write without them)', async (t) => {
  switchOff();
  for (const [key, poison] of Object.entries(POISON)) {
    await t.test(key === 'altText' ? 'guard (green before and after): altText' : `RED: ${key}`, async () => {
      const [a, b] = [await madePost(workSpec, `r1u-${key}-a`), await madePost(workSpec, `r1u-${key}-b`)];
      const edited = { ...workSpec, title: 'Meeting notes, v2' };
      updateSpec(db, a.id, poison(edited));
      updateSpec(db, b.id, edited);
      const [ra, rb] = [rawOf(a.id), rawOf(b.id)];
      assert.doesNotMatch(ra.spec_json, OWN_KEYS);
      assert.equal(ra.spec_json, rb.spec_json);
      assert.equal(ra.spec_hash, rb.spec_hash);
    });
  }
});

test('RED ruling 1 (OFF): PUT /slides stores no id from the browser; format, guide and altText in the body are refused', async (t) => {
  switchOff();
  const [a, b] = [await madePost(workSpec, 'r1p-a'), await madePost(workSpec, 'r1p-b')];
  const junk = withIds(workSpec).slides.map((s) => ({ ...s, format: 'single', guide: true, altText: 'Sneaked in alt text' }));
  assert.equal((await http('PUT', R('/slides'), { id: a.id }, { slides: junk })).status, 202);
  assert.equal((await http('PUT', R('/slides'), { id: b.id }, { slides: workSpec.slides })).status, 202);
  const [ra, rb] = [rawOf(a.id), rawOf(b.id)];
  assert.doesNotMatch(ra.spec_json, OWN_KEYS);
  assert.equal(ra.spec_json, rb.spec_json);
  assert.equal(ra.spec_hash, rb.spec_hash);
  for (const key of ['format', 'guide', 'altText']) {
    await t.test(`guard (green before and after): ${key} at the top of the body`, async () => {
      const c = await madePost(workSpec, `r1p-${key}`);
      const before = rawOf(c.id);
      const r = await http('PUT', R('/slides'), { id: c.id }, { slides: workSpec.slides, [key]: POISON[key]({})[key] });
      assert.equal(r.status, 422);
      assert.deepEqual(rawOf(c.id), before);
    });
  }
});

test('RED ruling 1 (OFF): an AI reply that carries ids, format, guide or altText is stored as the same reply without them', async () => {
  switchOff();
  const noisy = aiDraft((s, i) => ({ ...s, id: IDS[i], format: 'single', guide: true, altText: 'Sneaked in alt text' }), { format: 'single', guide: true, altText: 'Sneaked in alt text' });
  const [a, b] = [await aiPost(noisy), await aiPost(aiDraft())];
  const [ra, rb] = [rawOf(a), rawOf(b)];
  assert.equal(ra.state, 'review');
  assert.doesNotMatch(ra.spec_json, OWN_KEYS);
  assert.equal(ra.spec_json, rb.spec_json);
  assert.equal(ra.spec_hash, rb.spec_hash);
});

test('RED ruling 1 (ON): ids come only from the app (an AI id is replaced), an AI guide is stripped, a browser id stays only when the post already has it', async () => {
  switchOff();
  const ai = await aiPost(aiDraft((s, i) => ({ ...s, id: IDS[i], guide: true }), { guide: true }));
  switchOn();
  const made = await aiPost(aiDraft((s, i) => ({ ...s, id: IDS[i], guide: true }), { guide: true }));
  assert.ok(idsOf(ai).every((x) => x === undefined), 'switch off: no ids at all');
  const stored = getImagePost(db, made).spec;
  assert.ok(stored.slides.every((s) => SL_ID.test(s.id)), 'switch on: every slide has an id');
  assert.ok(!stored.slides.some((s) => IDS.includes(s.id)), 'the AI\'s own ids were not kept');
  assert.equal(new Set(stored.slides.map((s) => s.id)).size, stored.slides.length);
  assert.equal(stored.guide, undefined, 'the AI\'s guide flag was stripped');

  // the browser: a foreign id on slide 2 is replaced; the stored ids elsewhere stay; a move by id follows the id
  const own = idsOf(made);
  const sent = getImagePost(db, made).spec.slides.map((s, i) => (i === 1 ? { ...s, id: 'sl_foreign01' } : s));
  assert.equal((await http('PUT', R('/slides'), { id: made }, { slides: sent })).status, 202);
  assert.deepEqual(idsOf(made), own, 'the foreign id was dropped; the stored id at that place came back');
  const swapped = getImagePost(db, made).spec.slides;
  assert.equal((await http('PUT', R('/slides'), { id: made }, { slides: [swapped[0], swapped[2], swapped[1], swapped[3]] })).status, 202);
  assert.deepEqual(idsOf(made), [own[0], own[2], own[1], own[3]], 'moved slides keep their own ids');
  switchOff();
});

// ---- lead ruling 2: the id is not words; a slide is named by its id ----

test('RED ruling 2: a slide id is never read as words when a hook is matched to a slide, and a slide is named by its id', () => {
  const spec = { ...workSpec, slides: workSpec.slides.map((s, i) => ({ ...s, id: i === 2 ? 'sl_pelican77' : IDS[i] })) };
  const units = specUnits(spec);
  assert.deepEqual(units.map((u) => u.id), [IDS[1], 'sl_pelican77', IDS[3]]);
  assert.ok(units.every((u) => !/pelican|sl_/i.test(u.text)), 'no id in the words of a slide');
  assert.equal(findAnswer('Pelican77 Pelican77', units), null, 'a hook made of an id matches no slide');
  assert.deepEqual(specUnits(workSpec).map((u) => u.id), ['slide-2', 'slide-3', 'slide-4'], 'a slide without an id keeps its slide-<n> name');
});

// ---- lead ruling 3: decode adds format only when the raw spec has one ----

test('RED ruling 3: a post read from the database has format only when its raw spec_json has one; reading writes nothing', async () => {
  switchOff();
  const legacy = await madePost(workSpec, 'r3a');
  assert.equal('format' in legacy, false, 'an old row reads exactly as before');
  const carousel = createImagePost(db, { kind: 'work', title: 'x', origin: 'manual' });
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...workSpec, format: 'carousel' }), carousel.id);
  assert.equal(getImagePost(db, carousel.id).format, 'carousel');
  const single = createImagePost(db, { kind: 'work', title: 'x', origin: 'manual' });
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...workSpec, format: 'single', slides: [workSpec.slides[0]] }), single.id);
  const before = db.get('SELECT * FROM image_posts WHERE id = ?', single.id);
  assert.equal(getImagePost(db, single.id).format, 'single');
  assert.deepEqual(db.get('SELECT * FROM image_posts WHERE id = ?', single.id), before, 'reading wrote nothing');
});

// ---- lead ruling 4: mergeGeneration ----

test('RED ruling 4: mergeGeneration(rewrite:true) replaces what the AI wrote, clears undo and keeps forkOf, madeFrom and import; rewrite:false is a shallow overlay that clears nothing', async () => {
  const { mergeGeneration } = await documentModule();
  const existing = {
    method: 'ai', provider: 'a', model: 'm1', at: '2026-12-01T00:00:00.000Z', attempts: 2, valueMisses: ['example'],
    undo: [{ at: 'x', action: 'edit', specHash: 'h', spec: {} }], approval: { at: 'x', specHash: 'h' },
    forkOf: { postId: 'ip_a', importStatus: 'verified', importDigest: 'd', slideMap: {} }, madeFrom: { postId: 'ip_b', slideId: 'sl_x00001' }, import: { opId: 'op_1', checks: 'passed' },
  };
  const frozen = JSON.stringify(existing);
  const incoming = { method: 'ai', provider: 'b', model: 'm2', at: '2026-12-20T00:00:00.000Z', attempts: 1 };
  const rewritten = mergeGeneration(existing, incoming, { rewrite: true });
  assert.deepEqual(rewritten, { forkOf: existing.forkOf, madeFrom: existing.madeFrom, import: existing.import, ...incoming });
  assert.equal(JSON.stringify(existing), frozen, 'the input is not changed');
  assert.deepEqual(mergeGeneration(null, incoming, { rewrite: true }), incoming);
  assert.deepEqual(mergeGeneration(existing, { approval: { at: 'y' } }, { rewrite: false }), { ...existing, approval: { at: 'y' } });
  assert.deepEqual(mergeGeneration(null, { undo: [] }, { rewrite: false }), { undo: [] });
  assert.equal(JSON.stringify(existing), frozen);
});

// ---- lead ruling 6: ids in the drawn records ----

test('RED ruling 6: the drawn records carry each slide\'s id (the Sources page is "sources"), so the delivery revision carries real ids; a post without ids gets none', async () => {
  const { documentRevisions } = await documentModule();
  switchOn();
  const news = await madePost(newsSpec, 'r6a');
  const refs = slideRefsForPost(news.spec);
  assert.ok(refs.includes('sources') && refs.length === 6);
  assert.deepEqual(news.slides.map((s) => s.id), refs);
  const bare = { ...news, slides: news.slides.map(({ id: _id, ...record }) => record) };
  assert.notEqual(documentRevisions(news).delivery, documentRevisions(bare).delivery, 'the ids are part of the delivery revision');
  switchOff();
  const plain = await madePost(workSpec, 'r6b');
  assert.ok(plain.slides.every((s) => !('id' in s)), 'guard: a post without ids keeps records without ids');
});

// ---- D1 test 2 (step 2a): the switch is off and the post already has ids ----

test('RED test 2 (OFF, a post that has ids): ids are kept, none is minted, no undo or approval snapshot is written, and the hook link follows the id on a reorder', async () => {
  switchOff();
  const { id } = await postWithIds(withIds(hookSpec), 't2');
  assert.deepEqual(idsOf(id), IDS.slice(0, 4));
  swapHook(db, id, HOOK_B);
  await redrawn(id, 't2a');
  const link = () => getImagePost(db, id).spec.hookChoice;
  assert.equal(link().answerRef.slideId, IDS[2], 'the hook is answered by the prompt slide, named by its id');
  moveSlide(db, id, { index: 2, to: 1 });
  await redrawn(id, 't2b');
  assert.deepEqual(idsOf(id), [IDS[0], IDS[2], IDS[1], IDS[3]], 'the ids moved with their slides');
  assert.equal(link().answerRef.slideId, IDS[2], 'the link still names the same slide');
  assert.notEqual(link().flag, 'payoff_deleted');
  duplicateSlide(db, id, { index: 1 });
  await redrawn(id, 't2c');
  const ids = idsOf(id);
  assert.equal(ids.length, 5);
  assert.deepEqual(ids.filter(Boolean).sort(), [...IDS.slice(0, 4)].sort(), 'the copy got no id (none is minted while the switch is off)');
  assert.equal(ids[2], undefined);
  await approveImagePost(db, id);
  assert.equal(rawOf(id).generation_json, null, 'no undo and no approval snapshot while the switch is off');
});

// ---- D1 test 3 (step 2a): slide ids at every write ----

test('RED test 3 (ON): the first edit assigns ids, the second keeps them; PUT /slides with ids stripped keeps them and the hook link; an appended slide gets a new id; one id twice is refused (422)', async () => {
  switchOff();
  const { id } = await madePost(hookSpec, 't3');
  assert.deepEqual(idsOf(id), [undefined, undefined, undefined, undefined]);
  switchOn();
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v2' });
  await redrawn(id, 't3a');
  const first = idsOf(id);
  assert.ok(first.every((x) => SL_ID.test(x)) && new Set(first).size === 4, 'the first edit assigned an id to every slide');
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v3' });
  assert.deepEqual(idsOf(id), first, 'the second edit kept them');
  updateSpec(db, id, stripIds({ ...getImagePost(db, id).spec, title: 'Meeting notes v4' }));
  assert.deepEqual(idsOf(id), first, 'ids stripped by the caller come back by position and type');
  await redrawn(id, 't3b');

  swapHook(db, id, HOOK_B);
  await redrawn(id, 't3c');
  assert.equal(getImagePost(db, id).spec.hookChoice.answerRef.slideId, first[2]);
  const withoutIds = stripIds(getImagePost(db, id).spec).slides.map((s) => (s.type === 'steps' ? { ...s, heading: 'Kaise karein' } : s));
  assert.equal((await http('PUT', R('/slides'), { id }, { slides: withoutIds })).status, 202);
  const after = getImagePost(db, id).spec;
  assert.deepEqual(idsOf(id), first, 'PUT /slides with ids stripped keeps the stored ids');
  assert.equal(after.slides[1].heading, 'Kaise karein');
  assert.equal(after.hookChoice.answerRef.slideId, first[2], 'and the hook link');
  assert.notEqual(after.hookChoice.flag, 'payoff_deleted');
  await redrawn(id, 't3d');

  const stored = getImagePost(db, id).spec.slides;
  const appended = [...stored.slice(0, 3), { type: 'point', heading: 'Naya point', body: 'Ek aur baat yahan.' }, stored[3]];
  assert.equal((await http('PUT', R('/slides'), { id }, { slides: appended })).status, 202);
  const next = idsOf(id);
  assert.deepEqual([next[0], next[1], next[2], next[4]], first, 'the stored slides keep their ids');
  assert.match(next[3], SL_ID);
  assert.ok(!first.includes(next[3]), 'the appended slide has a new id');

  const twice = getImagePost(db, id).spec.slides.map((s, i) => (i === 1 ? { ...s, id: s.id === next[0] ? next[2] : next[0] } : s));
  const dup = await http('PUT', R('/slides'), { id }, { slides: twice });
  assert.equal(dup.status, 422);
  assert.match(dup.body.error.message, /same id/);
  switchOff();
});

// ---- D1 test 4: a headline change ----

test('RED test 4 (ON): a headline change moves only that slide\'s body hash and the design revision; the source and caption revisions stay; the approval goes', async () => {
  const { documentRevisions } = await documentModule();
  const { slideBodyHash } = await renderModule();
  switchOn();
  const settings = settingsFor(db);
  const post = await madePost(newsSpec, 't4');
  const bodies = (p) => Object.fromEntries(slidesForPost(p.spec).map((slide, i) => [slideRefsForPost(p.spec)[i], slideBodyHash({ slide, post: p.spec, settings })]));
  const evidence = { ...post.spec, sources: post.spec.sources.map((s) => ({ ...s, evidenceId: 'evd_t4' })) };
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify(evidence), post.id);
  const approved = await approveImagePost(db, post.id);
  assert.equal(approved.state, 'approved');
  const [revsBefore, bodiesBefore] = [documentRevisions(approved), bodies(approved)];

  const headline = approved.spec.slides.map((s, i) => (i === 1 ? { ...s, heading: 'Kya naya aaya?' } : s));
  const edited = updateSpec(db, post.id, { ...approved.spec, slides: headline });
  assert.equal(edited.approvedHash, null);
  assert.equal(edited.state, 'generating');
  const redone = await redrawn(post.id, 't4b');
  const [revsAfter, bodiesAfter] = [documentRevisions(redone), bodies(redone)];
  const changed = Object.keys(bodiesAfter).filter((ref) => bodiesAfter[ref] !== bodiesBefore[ref]);
  assert.deepEqual(changed, [approved.spec.slides[1].id], 'only that slide is drawn differently');
  assert.equal(revsAfter.source, revsBefore.source);
  assert.equal(revsAfter.caption, revsBefore.caption);
  assert.notEqual(revsAfter.design, revsBefore.design);
  assert.notEqual(revsAfter.delivery, revsBefore.delivery);
  switchOff();
});

// ---- D1 test 5: undo ----

test('RED test 5 (ON): undo goes back one change by the shown specHash; the approval is not restored; a repeat is refused; the history keeps 5', async (t) => {
  switchOn();
  const post = await madePost(workSpec, 't5');
  const id = post.id;
  const original = getImagePost(db, id);
  await approveImagePost(db, id);
  updateSpec(db, id, { ...original.spec, title: 'Meeting notes, v2' });
  await redrawn(id, 't5b');
  const edited = getImagePost(db, id);
  assert.notEqual(edited.specHash, original.specHash);

  const entry = undoOf(id).at(-1);
  assert.ok(entry, 'the change was recorded');
  assert.equal(entry.specHash, original.specHash);
  assert.deepEqual(entry.spec, original.spec);
  assert.equal(typeof entry.action, 'string');
  assert.match(entry.at, /^\d{4}-\d\d-\d\dT/);

  const shown = (await http('GET', R(), { id })).body.data;
  assert.equal(shown.specHash, edited.specHash, 'the page is told the hash it shows');
  assert.equal(shown.undoSteps, 1);
  assert.equal(shown.generation?.undo, undefined, 'the history itself is never sent');
  assert.equal(undoOf(id).length, 1, 'but it is stored');

  const first = await http('POST', R('/undo'), { id }, { specHash: edited.specHash });
  assert.equal(first.status, 202);
  const undone = getImagePost(db, id);
  assert.deepEqual(undone.spec, original.spec);
  assert.equal(undone.specHash, original.specHash, 'the spec hash is the original again');
  assert.equal(undone.approvedHash, null, 'the approval is not restored');
  assert.equal(undone.state, 'generating', 'it is drawn again');
  assert.equal(undoOf(id).length, 0, 'one change was taken back');
  const again = await http('POST', R('/undo'), { id }, { specHash: edited.specHash });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.message, CHANGED);
  assert.deepEqual(getImagePost(db, id).spec, original.spec, 'the repeat changed nothing');

  await t.test('a stale hash is refused and nothing is taken from the history', async () => {
    const p = await madePost(workSpec, 't5s');
    updateSpec(db, p.id, { ...p.spec, title: 'one' });
    const stale = getImagePost(db, p.id).specHash;
    updateSpec(db, p.id, { ...getImagePost(db, p.id).spec, title: 'two' });
    await redrawn(p.id, 't5s2');
    const r = await http('POST', R('/undo'), { id: p.id }, { specHash: stale });
    assert.deepEqual([r.status, r.body.error.message], [409, CHANGED]);
    assert.equal(undoOf(p.id).length, 2);
  });

  await t.test('two undos go back two changes (an undo is not recorded as a change)', async () => {
    const p = await madePost(workSpec, 't5t');
    const hashes = [p.specHash];
    for (const title of ['one', 'two']) {
      updateSpec(db, p.id, { ...getImagePost(db, p.id).spec, title });
      hashes.push(getImagePost(db, p.id).specHash);
      await redrawn(p.id, `t5t-${title}`);
    }
    for (const back of [1, 0]) {
      const r = await http('POST', R('/undo'), { id: p.id }, { specHash: getImagePost(db, p.id).specHash });
      assert.equal(r.status, 202);
      assert.equal(getImagePost(db, p.id).specHash, hashes[back]);
      await redrawn(p.id, `t5t-back${back}`);
    }
    const none = await http('POST', R('/undo'), { id: p.id }, { specHash: getImagePost(db, p.id).specHash });
    assert.deepEqual([none.status, none.body.error.message], [409, 'Nothing to undo yet.']);
  });

  await t.test('the history keeps the last 5 changes', async () => {
    const p = await madePost(workSpec, 't5m');
    const hashes = [];
    for (let i = 0; i < 7; i += 1) {
      hashes.push(getImagePost(db, p.id).specHash);
      updateSpec(db, p.id, { ...getImagePost(db, p.id).spec, title: `change ${i}` });
    }
    assert.deepEqual(undoOf(p.id).map((e) => e.specHash), hashes.slice(2));
  });

  await t.test('a published post refuses', async () => {
    const p = await madePost(workSpec, 't5p');
    updateSpec(db, p.id, { ...p.spec, title: 'one' });
    await redrawn(p.id, 't5p2');
    await approveImagePost(db, p.id);
    markPosted(db, p.id, { platform: 'youtube' });
    const before = rawOf(p.id);
    const r = await http('POST', R('/undo'), { id: p.id }, { specHash: getImagePost(db, p.id).specHash });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /already published/);
    assert.deepEqual(rawOf(p.id), before);
  });

  await t.test('an imported design refuses', async () => {
    const p = await madePost(workSpec, 't5i');
    updateSpec(db, p.id, { ...p.spec, title: 'one' });
    await redrawn(p.id, 't5i2');
    db.run("UPDATE image_posts SET generation_json = json_set(generation_json, '$.method', 'import') WHERE id = ?", p.id);
    const before = rawOf(p.id);
    const r = await http('POST', R('/undo'), { id: p.id }, { specHash: getImagePost(db, p.id).specHash });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /imported design/);
    assert.deepEqual(rawOf(p.id), before);
  });
  switchOff();
});

// ---- D1 test 6: a reorder with the Sources page ----

test('RED test 6 (ON): a reorder keeps every id, the Sources page keeps its virtual id, no body changes, and the hook link still names its slide; deleting that slide flags it', async () => {
  const { slideBodyHash } = await renderModule();
  switchOn();
  const settings = settingsFor(db);
  const news = await madePost({ ...newsSpec, hookOptions: ['Gmail ka naya reply draft button'] }, 't6');
  const { id } = news;
  swapHook(db, id, 'Gmail ka naya reply draft button');
  await redrawn(id, 't6a');
  const before = getImagePost(db, id);
  const answer = before.spec.slides[1].id;
  assert.equal(before.spec.hookChoice.answerRef.slideId, answer, 'the answer is the second slide (what changed)');
  const bodies = (p) => Object.fromEntries(slidesForPost(p.spec).map((slide, i) => [slideRefsForPost(p.spec)[i], slideBodyHash({ slide, post: p.spec, settings })]));

  moveSlide(db, id, { index: 3, to: 1 });
  const after = await redrawn(id, 't6b');
  assert.deepEqual(after.slides.map((s) => s.id), [after.spec.slides[0].id, before.spec.slides[3].id, answer, before.spec.slides[2].id, 'sources', before.spec.slides[4].id]);
  assert.deepEqual(bodies(after), bodies(before), 'a slide drawn alone looks the same wherever it sits');
  assert.equal(after.spec.hookChoice.answerRef.slideId, answer);
  assert.notEqual(after.spec.hookChoice.flag, 'payoff_deleted');

  const without = after.spec.slides.filter((s) => s.id !== answer);
  assert.equal((await http('PUT', R('/slides'), { id }, { slides: without })).status, 202);
  assert.equal(getImagePost(db, id).spec.hookChoice.flag, 'payoff_deleted', 'the slide the hook points to was removed');
  switchOff();
});

// ---- D1 test 7: inserting a Sources page ----

test('guard (green before and after) test 7: a Sources page that joins a post leaves every other slide\'s body hash alone; only the page numbers differ', async () => {
  const { renderSlideSvg, slideBodyHash } = await renderModule();
  const settings = settingsFor(db);
  const own = newsSpec.slides; // the five slides the post is written with; the app draws a Sources page between the last two
  const drawn = slidesForPost(newsSpec);
  assert.equal(drawn.length, own.length + 1);
  own.forEach((slide, i) => {
    const alone = slideBodyHash({ slide, post: newsSpec, settings });
    assert.equal(alone, sha256(renderSlideSvg({ slide, post: newsSpec, settings, index: 0, total: 1 }).svg), `slide ${i + 1}: the body hash does not depend on the page count`);
    const [before, after] = [renderSlideSvg({ slide, post: newsSpec, settings, index: i, total: own.length }).svg, renderSlideSvg({ slide, post: newsSpec, settings, index: i, total: drawn.length }).svg];
    assert.notEqual(before, after, `slide ${i + 1}: the page numbers moved`);
  });
});

// ---- D1 test 9: the approval snapshot and mergeGeneration at the writers ----

test('RED test 9 (ON): approving writes generation.approval, with the small-text warning only when asked; a plain approval later clears it; an edit leaves the old snapshot and clears approved_hash', async () => {
  const { documentRevisions } = await documentModule();
  switchOn();
  const post = await madePost(workSpec, 't9');
  const { id } = post;
  const approved = await approveImagePost(db, id, { smallText: true, phoneCheck: async () => ({ issues: [{ kind: 'size', slide: 5, element: 'caveat' }] }) });   // 3b: the warning is kept only when the phone check found small text
  const snap = generationOf(id)?.approval;
  assert.ok(snap, 'an approval snapshot was written');
  assert.equal(snap.specHash, approved.specHash);
  assert.equal(snap.at, approved.approvedAt);
  assert.deepEqual(snap.revs, documentRevisions(approved));
  assert.deepEqual(snap.copy, {
    caption: approved.spec.caption, hashtags: approved.spec.hashtags,
    slideText: Object.fromEntries(approved.spec.slides.map((s) => [s.id, slideText(s)])), coverHook: approved.spec.slides[0].hook,
  });
  assert.equal(snap.warning, 'small-text');

  updateSpec(db, id, { ...approved.spec, title: 'Meeting notes, v2' });
  assert.deepEqual(generationOf(id).approval, snap, 'the old snapshot stays');
  assert.equal(getImagePost(db, id).approvedHash, null, 'the approval itself is gone');
  await redrawn(id, 't9b');
  await approveImagePost(db, id);
  const plain = generationOf(id)?.approval;
  assert.equal('warning' in plain, false, 'a later plain approval clears the warning');
  assert.notEqual(plain.specHash, snap.specHash);

  // over HTTP, with {smallText:true}: the phone check finds nothing to warn about on a post that is not a guide, so it is a plain approval (3b: a warning needs its reason)
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes, v3' });
  await redrawn(id, 't9c');
  assert.equal((await http('POST', R('/approve'), { id }, { smallText: true })).status, 200);
  assert.equal('warning' in generationOf(id).approval, false);
  switchOff();
});

test('guard (green before and after) test 9 (OFF): no approval snapshot is written, whatever the approval asks', async () => {
  switchOff();
  const post = await madePost(workSpec, 't9off');
  await approveImagePost(db, post.id, { smallText: true });
  assert.equal(rawOf(post.id).generation_json, null);
});

// ---- D1 test 13 (step 2a): undo is off with the switch; a carousel can still be made ----

test('RED test 13 (OFF): undo answers 404 with the off sentence and its hint, and changes nothing', async () => {
  switchOff();
  const post = await madePost(workSpec, 't13');
  const before = rawOf(post.id);
  const r = await http('POST', R('/undo'), { id: post.id }, { specHash: post.specHash });
  assert.equal(r.status, 404);
  assert.equal(r.body.error.message, OFF_SENTENCE);
  assert.equal(r.body.error.hint, OFF_HINT);
  assert.deepEqual(rawOf(post.id), before);
});

test('guard (green before and after) test 13: with the switch off a carousel can still be made (202)', async () => {
  switchOff();
  const r = await http('POST', '/api/image-posts', {}, { kind: 'work' });
  assert.equal(r.status, 202);
  assert.equal(r.body.data.job.type, 'imagepost.make');
});

// ---- D1 test 13 (step 3a): create-single and export-single are off with the switch, and work with it ----

const postCount = () => db.get('SELECT COUNT(*) AS n FROM image_posts').n;
const exportedFor = (id) => (fs.existsSync(paths.exports) ? fs.readdirSync(paths.exports).filter((n) => n.includes(`_single_${id}`)) : []);

test('RED test 13 (OFF): create-single answers 404 with the off sentence and its hint; nothing is made and nothing is queued', async () => {
  switchOn();
  const { parentPost } = await import('./imageposts-single-helpers.js');
  const parent = await parentPost(db, undefined, 't13c');
  switchOff();
  const before = { raw: rawOf(parent.id), posts: postCount(), jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n };
  const r = await http('POST', R('/single'), { id: parent.id }, { slideId: parent.spec.slides[1].id });
  assert.equal(r.status, 404);
  assert.equal(r.body.error.message, OFF_SENTENCE);
  assert.equal(r.body.error.hint, OFF_HINT);
  assert.deepEqual(rawOf(parent.id), before.raw);
  assert.equal(postCount(), before.posts);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, before.jobs);
});

test('RED test 13 (OFF): export-single answers 404 with the off sentence and its hint; no folder is written', async () => {
  switchOn();
  const { approvedSingle } = await import('./imageposts-single-helpers.js');
  const { single } = await approvedSingle(db, { stamp: 't13e' });
  switchOff();
  const before = rawOf(single.id);
  const r = await http('POST', R('/export-single'), { id: single.id }, {});
  assert.equal(r.status, 404);
  assert.equal(r.body.error.message, OFF_SENTENCE);
  assert.equal(r.body.error.hint, OFF_HINT);
  assert.deepEqual(rawOf(single.id), before);
  assert.deepEqual(exportedFor(single.id), []);
});

test('RED test 13 (ON): create-single makes a single and queues its drawing; export-single writes its folder', async () => {
  switchOn();
  const { approvedSingle, parentPost } = await import('./imageposts-single-helpers.js');
  const parent = await parentPost(db, undefined, 't13on');
  const made = await http('POST', R('/single'), { id: parent.id }, { slideId: parent.spec.slides[1].id });
  assert.equal(made.status, 202, JSON.stringify(made.body));
  assert.equal(made.body.data.job.type, 'imagepost.make');
  assert.equal(getImagePost(db, made.body.data.post.id).spec.format, 'single');
  const { single } = await approvedSingle(db, { stamp: 't13on2' });
  const exported = await http('POST', R('/export-single'), { id: single.id }, {});
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  assert.ok(fs.existsSync(path.join(exported.body.data.dir, 'image.jpg')));
  switchOff();
});

// ---- Fixes after step 2a: undo keeps the caption; a hook link follows ids when they are minted ----

test('RED fix A (ON): undo puts the slides and design back but never the caption or hashtags (the caption revision is unchanged)', async () => {
  switchOn();
  const { documentRevisions } = await documentModule();
  const post = await madePost(workSpec, 'fa');
  const id = post.id;
  const original = getImagePost(db, id);
  updateSpec(db, id, { ...original.spec, title: 'Meeting notes, v2', slides: original.spec.slides.map((s) => (s.type === 'steps' ? { ...s, heading: 'Kaise karein' } : s)) });
  await redrawn(id, 'fa1');
  const caption = { caption: 'Naya caption: meeting notes ka prompt slide 3 par hai.', hashtags: ['#AI', '#kaam'] };
  updateCaption(db, id, caption);
  const edited = getImagePost(db, id);
  const captionRev = documentRevisions(edited).caption;
  assert.notEqual(captionRev, documentRevisions(original).caption);

  const r = await http('POST', R('/undo'), { id }, { specHash: edited.specHash });
  assert.equal(r.status, 202);
  const undone = getImagePost(db, id);
  assert.equal(undone.spec.title, original.spec.title, 'the title is back');
  assert.deepEqual(undone.spec.slides.map(({ id: _id, ...s }) => s), original.spec.slides.map(({ id: _id, ...s }) => s), 'the slides are back');
  assert.equal(undone.spec.caption, caption.caption, 'the caption is the new one');
  assert.deepEqual(undone.spec.hashtags, caption.hashtags, 'and so are the hashtags');
  assert.equal(documentRevisions(undone).caption, captionRev, 'the caption revision did not change');
  assert.equal(undoOf(id).length, 0, 'one change was taken back');
  switchOff();
});

test('RED fix B (ON): when ids are minted at the first edit, a hook link slide-<n> becomes that slide\'s id, and the hook still finds its slide', async () => {
  switchOff();
  const { id } = await madePost(hookSpec, 'fb');
  swapHook(db, id, HOOK_B);
  await redrawn(id, 'fb1');
  const before = getImagePost(db, id).spec;
  assert.equal(before.hookChoice.answerRef.slideId, 'slide-3', 'no ids yet: the link is by position');
  assert.deepEqual(idsOf(id), [undefined, undefined, undefined, undefined]);

  switchOn();
  updateSpec(db, id, { ...before, title: 'Meeting notes v2' });
  const after = getImagePost(db, id).spec;
  const ids = idsOf(id);
  assert.ok(ids.every((x) => SL_ID.test(x)));
  assert.equal(after.hookChoice.answerRef.slideId, ids[2], 'the link names slide 3 by its new id');
  assert.notEqual(after.hookChoice.flag, 'payoff_deleted');
  const units = specUnits(after);
  assert.ok(units.some((u) => u.id === ids[2]), 'the hook units carry that id');
  assert.equal(findAnswer(after.hookChoice.text, units)?.slideId, ids[2], 'hook-answer still finds the answering slide');
  switchOff();
});

test('RED fix B (ON): ensureSlideIds remaps only the links of slides it minted; ids that were already held stay; nothing changes without a link', async () => {
  const { ensureSlideIds } = await documentModule();
  const link = (slideId) => ({ offerId: 'hk_0123456789ab', chosenBy: 'owner', text: 'x', answerRef: { slideId, span: [0, 1] }, contentRevision: 0, format: 'image_post', angle: 'result' });
  const spec = { ...workSpec, hookChoice: link('slide-3') };
  const minted = ensureSlideIds(spec);
  assert.equal(minted.hookChoice.answerRef.slideId, minted.slides[2].id);
  assert.deepEqual(minted.hookChoice.answerRef.span, [0, 1], 'only the slide id changes');
  assert.equal(spec.hookChoice.answerRef.slideId, 'slide-3', 'the input is not changed');
  const held = ensureSlideIds({ ...spec, slides: spec.slides.map((s, i) => ({ ...s, id: IDS[i] })) });
  assert.equal(held.hookChoice.answerRef.slideId, 'slide-3', 'nothing was minted, so the link is left as it is');
  assert.equal(ensureSlideIds({ ...spec, hookChoice: { ...spec.hookChoice, answerRef: null } }).hookChoice.answerRef, null);
  assert.equal('hookChoice' in ensureSlideIds(workSpec), false);
});

// ---- Review fixes R1-R4 (after step 2a) ----

test('RED R1: an edit made while the switch is off drops the undo list, so a later undo never skips over it', async () => {
  switchOn();
  const { id } = await madePost(workSpec, 'r1');
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v1' });
  assert.equal(undoOf(id).length, 1, 'recorded while the switch is on');
  switchOff();
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v2' });
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v3' });
  await redrawn(id, 'r1a');
  switchOn();
  const shown = (await http('GET', R(), { id })).body.data;
  assert.equal(shown.undoSteps, 0, 'the old history no longer fits the post');
  const r = await http('POST', R('/undo'), { id }, { specHash: shown.specHash });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.message, 'Nothing to undo yet.');
  assert.equal(getImagePost(db, id).spec.title, 'Meeting notes v3', 'nothing was lost');
  switchOff();
});

test('RED R2: saving the same slides again records no undo step', async () => {
  switchOn();
  const { id } = await madePost(workSpec, 'r2');
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v1' });
  await redrawn(id, 'r2a');
  assert.equal(undoOf(id).length, 1);
  const same = getImagePost(db, id).spec.slides;
  assert.equal((await http('PUT', R('/slides'), { id }, { slides: same })).status, 202);
  assert.equal(undoOf(id).length, 1, 'the same slides are not a change');
  await redrawn(id, 'r2b');
  updateSpec(db, id, { ...getImagePost(db, id).spec });
  assert.equal(undoOf(id).length, 1, 'neither is the same spec');
  updateSpec(db, id, { ...getImagePost(db, id).spec, title: 'Meeting notes v2' });
  assert.equal(undoOf(id).length, 2, 'a real change still is');
  switchOff();
});

test('RED R3: the spec handed to the drawer has the stored post\'s own format and guide, never the AI\'s', async () => {
  switchOff();
  const { specToDraw } = await import('../src/imageposts/jobs.js');
  const { id } = await madePost(workSpec, 'r3');
  const stored = validateImagePost({ ...getImagePost(db, id).spec, format: 'carousel', guide: true }).value;
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify(stored), id);
  const post = getImagePost(db, id);
  const fromAi = { ...workSpec, slides: workSpec.slides.map((s, i) => ({ ...s, id: IDS[i] })), format: 'single', guide: undefined };
  const drawn = specToDraw(db, fromAi, post.spec);
  assert.equal(drawn.format, 'carousel');
  assert.equal(drawn.guide, true);
  assert.ok(drawn.slides.every((s) => s.id === undefined), 'while the switch is off the AI\'s ids are not kept');
  switchOn();
  const on = specToDraw(db, { ...workSpec, slides: workSpec.slides.map((s, i) => ({ ...s, id: IDS[i] })) }, post.spec);
  assert.ok(on.slides.every((s) => SL_ID.test(s.id) && !IDS.includes(s.id)), 'with it on, the app gives the ids');
  assert.equal(on.guide, true);
  switchOff();
});

// ---- D1 test 13 (step 3b): guide create and guide rewrite are off with the switch, and work with it ----

const postsNow = () => ({ posts: postCount(), jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n });

test('RED test 13 (OFF): guide create answers 404 with the off sentence and its hint; nothing is made and nothing is queued', async () => {
  switchOff();
  const before = postsNow();
  const r = await http('POST', '/api/image-posts', {}, { kind: 'daily', shape: 'guide' });
  assert.equal(r.status, 404, JSON.stringify(r.body));   // today: 422, the key shape is unknown
  assert.equal(r.body.error.message, OFF_SENTENCE);
  assert.equal(r.body.error.hint, OFF_HINT);
  assert.deepEqual(postsNow(), before);
});

test('RED test 13 (ON): guide create makes a classic post and queues a make job that says shape guide; shape carousel is a plain carousel', async () => {
  switchOn();
  const r = await http('POST', '/api/image-posts', {}, { kind: 'daily', shape: 'guide', template: 'quiz' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.data.job.payload.shape, 'guide');
  assert.equal(getImagePost(db, r.body.data.post.id).template, 'classic', 'a guide uses the classic look, whatever look was asked');
  const plain = await http('POST', '/api/image-posts', {}, { kind: 'daily', shape: 'carousel' });
  assert.equal(plain.status, 202, JSON.stringify(plain.body));
  assert.equal(plain.body.data.job.payload.shape ?? null, null);
  switchOff();
});

test('RED test 13 (OFF): rewrite of a guide made while the switch was on answers 404 with the off sentence and its hint; the old post stays, no new post, no job', async () => {
  switchOn();
  const { guide: _g, ...plain } = (await import('./imageposts-guide-helpers.js')).GUIDE;
  const old = await madePost(plain, 't13g', 6);
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...getImagePost(db, old.id).spec, guide: true }), old.id);
  switchOff();
  const before = { raw: rawOf(old.id), ...postsNow() };
  const r = await http('POST', R('/rewrite'), { id: old.id }, {});
  assert.equal(r.status, 404, JSON.stringify(r.body));
  assert.equal(r.body.error.message, OFF_SENTENCE);
  assert.equal(r.body.error.hint, OFF_HINT);
  assert.deepEqual(rawOf(old.id), before.raw, 'the old post is not set aside');
  assert.deepEqual(postsNow(), { posts: before.posts, jobs: before.jobs });
});

test('guard (green before and after) test 13: with the switch off a rewrite of an ordinary post still works (202)', async () => {
  switchOff();
  const old = await madePost(workSpec, 't13r');
  const r = await http('POST', R('/rewrite'), { id: old.id }, {});
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(getImagePost(db, old.id).state, 'rejected');
});

// ---- D1 test 12 ----

test('guard (green before and after) test 12: nothing above queued a publish job', () => {
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'imagepost.publish%'").n, 0);
});
