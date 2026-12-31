// P09 D2 (step 3b): the phone-size check, advice only. A guide's required parts (source tag, caveat, call to action, every
// example row) are looked at as they would show on a phone 360 px wide: the text size at that width (the SVG font size
// divided by 3, at least 10 px: lead decision 4, still open with the creator) and the contrast of the decoded picture
// there (at least 3:1). OCR, when there is one, is advice on top and never changes a verdict. The server never reads it.
// Cases are RED today (src/imageposts/phone-check.js does not exist); the ones that need no new code say "guard".
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { GUIDE, NEWS_GUIDE } from './imageposts-guide-helpers.js';
import { paths } from '../src/config.js';
import { renderImagePost, renderSlideSvg } from '../src/imageposts/render.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { slideText, validateImagePost } from '../src/imageposts/spec.js';

const db = freshDb('imageposts-phone-check');
const settings = settingsFor(db);
const phone = () => import('../src/imageposts/phone-check.js');

const W = 360;
const H = 450;
/** Alternating dark and light columns: any region of it has full contrast. */
const stripes = () => ({ width: W, height: H, data: Buffer.from(Array.from({ length: W * H }, (_, i) => ((i % W) % 4 < 2 ? 20 : 235))) });
/** One grey everywhere: no text can be told from its ground (white on white). */
const flat = (v = 255) => ({ width: W, height: H, data: Buffer.alloc(W * H, v) });

const svgsOf = (spec) => slidesForPost(spec).map((slide, i, all) => renderSlideSvg({ slide, post: spec, settings, index: i, total: all.length }).svg);
const grays = (spec, make = stripes) => slidesForPost(spec).map(() => make());
const SMALL_SENTENCE = (element, slide) => `On a phone the ${element} on slide ${slide} is too small. Make the text shorter or bigger.`;

// ---- what is checked ----

test('RED requiredElements: a guide names its caveat, call to action and each example row (slide numbers as swiped); a news guide adds its source tags', async () => {
  const { requiredElements } = await phone();
  const plain = requiredElements(GUIDE).map((e) => [e.slide, e.name]);
  assert.deepEqual(plain, [[3, 'example 1'], [3, 'example 2'], [3, 'example 3'], [3, 'example 4'], [5, 'caveat'], [6, 'call to action']]);
  const news = requiredElements(NEWS_GUIDE).map((e) => [e.slide, e.name]);
  assert.deepEqual(news.filter(([, name]) => name === 'source tag').map(([slide]) => slide), [2, 3, 5], 'a source tag on each slide that cites a source');
  assert.deepEqual(news.at(-1), [7, 'call to action'], 'the Sources page the app draws moves the call to action to 7');
});

test('RED requiredElements: a post that is not a guide has nothing to check (a legacy post is never phone-checked)', async () => {
  const { requiredElements } = await phone();
  const { guide: _g, ...plain } = GUIDE;
  assert.deepEqual(requiredElements(plain), []);
});

// ---- size at 360 px ----

test('RED 6: a 22 px caveat fails, naming slide 5 and the caveat, with the sentence the plan prints', async () => {
  const { checkPhone } = await phone();
  const svgs = svgsOf(GUIDE);
  svgs[4] = svgs[4].replace(/font-size="\d+" font-weight="400"/g, 'font-size="22" font-weight="400"');   // the muted body text, drawn small
  const { issues } = checkPhone({ spec: GUIDE, svgs, grays: grays(GUIDE) });
  const small = issues.filter((i) => i.kind === 'size');
  assert.equal(small.length, 1, JSON.stringify(issues));
  assert.equal(small[0].slide, 5);
  assert.equal(small[0].element, 'caveat');
  assert.ok(Math.abs(small[0].size - 22 / 3) < 0.01, `size at 360 px: ${small[0].size}`);
  assert.equal(small[0].sentence, SMALL_SENTENCE('caveat', 5));
  assert.equal(small[0].sentence, 'On a phone the caveat on slide 5 is too small. Make the text shorter or bigger.');
});

test('RED 6: the real sizes pass: a guide drawn as the app draws it has no size or contrast issue', async () => {
  const { checkPhone } = await phone();
  const out = checkPhone({ spec: GUIDE, svgs: svgsOf(GUIDE), grays: grays(GUIDE) });
  assert.deepEqual(out.issues, []);
});

test('RED 6: the floor is one named constant, 10 px at 360 px; 30 px on the slide is exactly the floor and passes, 29 px does not', async () => {
  const { checkPhone, PHONE_MIN_PX } = await phone();
  assert.equal(PHONE_MIN_PX, 10);
  const svgs = svgsOf(GUIDE);
  const at = (px) => svgs.map((s, i) => (i === 2 ? s.replace(/font-size="\d+" font-weight="600"/g, `font-size="${px}" font-weight="600"`) : s));
  assert.deepEqual(checkPhone({ spec: GUIDE, svgs: at(30), grays: grays(GUIDE) }).issues, []);
  const small = checkPhone({ spec: GUIDE, svgs: at(29), grays: grays(GUIDE) }).issues;
  assert.deepEqual(small.map((i) => [i.slide, i.element]), [[3, 'example 1'], [3, 'example 2'], [3, 'example 3'], [3, 'example 4']]);
});

test('owner 20 Dec (tag 30 px): a guide draws its source tag at 30 px = 10 px on a phone, so no source tag is flagged as small', async () => {
  const { checkPhone } = await phone();
  const { issues } = checkPhone({ spec: NEWS_GUIDE, svgs: svgsOf(NEWS_GUIDE), grays: grays(NEWS_GUIDE) });
  assert.deepEqual(issues.filter((i) => i.kind === 'size').map((i) => [i.slide, i.element]), []);
});

test('owner 20 Dec: only a guide gets the 30 px tag; any other post keeps 24 px, as drawn before', async () => {
  const { sourceTag } = await import('../src/imageposts/visuals.js');
  const slide = NEWS_GUIDE.slides.find((x) => (x.sourceIds ?? []).length);
  assert.match(sourceTag(slide, NEWS_GUIDE), /font-size="30"/);
  assert.match(sourceTag(slide, { ...NEWS_GUIDE, guide: undefined }), /font-size="24"/);
});

// ---- contrast ----

test('RED 6: a source tag white on white fails on contrast; the same slide elsewhere keeps its other parts unflagged', async () => {
  const { checkPhone } = await phone();
  const pictures = grays(NEWS_GUIDE);
  pictures[1] = flat(255);   // slide 2: nothing can be told from its ground
  const { issues } = checkPhone({ spec: NEWS_GUIDE, svgs: svgsOf(NEWS_GUIDE), grays: pictures });
  const faint = issues.filter((i) => i.kind === 'contrast');
  assert.deepEqual(faint.map((i) => [i.slide, i.element]), [[2, 'source tag']]);
  assert.ok(faint[0].contrast < 1.1, `ratio ${faint[0].contrast}`);
});

test('RED 6: contrast is the ratio between the light and dark of the region; 3:1 passes, 2:1 fails', async () => {
  const { checkPhone, MIN_CONTRAST } = await phone();
  assert.equal(MIN_CONTRAST, 3);
  const level = (dark, light) => () => ({ width: W, height: H, data: Buffer.from(Array.from({ length: W * H }, (_, i) => ((i % W) % 4 < 2 ? dark : light))) });
  const faintGrey = checkPhone({ spec: GUIDE, svgs: svgsOf(GUIDE), grays: grays(GUIDE, level(150, 200)) }).issues;
  assert.ok(faintGrey.length > 0 && faintGrey.every((i) => i.kind === 'contrast'), 'two close greys are too faint');
  assert.deepEqual(checkPhone({ spec: GUIDE, svgs: svgsOf(GUIDE), grays: grays(GUIDE, level(0, 255)) }).issues, [], 'black on white is fine');
});

// ---- wrap ----

test('RED 6: a caveat whose last line is one word is reported as an orphan (advice, not a size issue)', async () => {
  const { checkPhone } = await phone();
  const line = (y, words) => `<text xml:space="preserve" font-family="Inter" font-size="54" font-weight="400" x="100" y="${y}">${words.map((w) => `<tspan fill="#333">${w} </tspan>`).join('')}</text>`;
  const svgs = svgsOf(GUIDE);
  svgs[4] = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">${line(500, ['AI', 'galat', 'bhi', 'ho', 'sakta', 'hai.', 'Zaroori', 'baat', 'khud', 'check'])}${line(570, ['karo.'])}</svg>`;
  const out = checkPhone({ spec: GUIDE, svgs, grays: grays(GUIDE) });
  assert.deepEqual(out.issues, []);
  assert.deepEqual(out.orphans.filter((o) => o.slide === 5).map((o) => [o.slide, o.element]), [[5, 'caveat']]);   // the other slides are drawn as the app draws them (their own wraps are reported too)
  const fine = svgsOf(GUIDE);
  assert.deepEqual(checkPhone({ spec: GUIDE, svgs: fine, grays: grays(GUIDE) }).orphans.filter((o) => o.slide === 5), [], 'the real caveat has no orphan');
});

// ---- credits kept ----

test('RED 6: a credit line is never a required part: a small credit draws no issue, and the spec is left as it was (spec.js:66)', async () => {
  const { checkPhone } = await phone();
  const before = structuredClone(GUIDE);
  const svgs = svgsOf(GUIDE);
  svgs[0] = svgs[0].replace('</svg>', '<text font-family="Inter" font-size="18" font-weight="400" x="60" y="1250">Photo: Jane Doe, CC BY 2.0</text></svg>');
  const { issues } = checkPhone({ spec: GUIDE, svgs, grays: grays(GUIDE) });
  assert.deepEqual(issues.filter((i) => i.slide === 1), []);
  assert.deepEqual(GUIDE, before);
  const shot = { type: 'shot', assetId: 'ast_abc123', heading: null, caption: null, credit: 'Photo: Jane Doe, CC BY 2.0' };
  assert.ok(slideText(shot).includes('Photo: Jane Doe, CC BY 2.0'), 'guard: the credit stays part of the slide text');
});

// ---- OCR is advice ----

const ocrOf = (texts) => async (files) => files.map((_, i) => ({ lines: [{ text: texts[i] ?? '' }] }));
const withFiles = (spec) => ({ spec, slides: slidesForPost(spec).map((_, i) => ({ png: `image-posts/phone/0${i + 1}.png`, jpg: `image-posts/phone/0${i + 1}.jpg` })) });
const fakeDecode = async () => stripes();

test('RED 7: a disagreeing fake OCR changes no verdict; OCR that is missing or fails is "not run"', async () => {
  const { phoneCheck } = await phone();
  const post = withFiles(GUIDE);
  const base = await phoneCheck(post, { settings, decode: fakeDecode });
  assert.deepEqual(base.issues, []);
  assert.deepEqual(base.ocr, { state: 'not run' }, 'no OCR given: not run');
  const disagree = await phoneCheck(post, { settings, decode: fakeDecode, ocr: ocrOf(['nothing here', 'nothing', 'nothing', 'nothing', 'nothing', 'nothing']) });
  assert.deepEqual(disagree.issues, base.issues, 'the verdict is the same');
  assert.equal(disagree.ocr.state, 'read');
  assert.ok(disagree.ocr.unread.some((u) => u.slide === 5 && u.element === 'caveat'), 'the advice says what the OCR could not find');
  const broken = await phoneCheck(post, { settings, decode: fakeDecode, ocr: async () => { throw new Error('ocr_unavailable'); } });
  assert.deepEqual(broken.ocr, { state: 'not run' });
  assert.deepEqual(broken.issues, base.issues);
});

test('RED 7: an OCR that agrees leaves nothing unread', async () => {
  const { phoneCheck } = await phone();
  const everything = slidesForPost(GUIDE).map((slide) => slideText(slide).join(' '));
  const out = await phoneCheck(withFiles(GUIDE), { settings, decode: fakeDecode, ocr: ocrOf(everything) });
  assert.deepEqual(out.ocr, { state: 'read', of: 'png', unread: [] }, 'it says it read the source PNG, not the delivered JPEG');
});

test('OCR counts whole words in their order: "7 din" is not read in "70 din"', async () => {
  const { phoneCheck } = await phone();
  const unread = async (headline, read) => {
    const post = withFiles({ ...GUIDE, slides: GUIDE.slides.map((s) => (s.type === 'cta' ? { ...s, headline } : s)) });
    const { ocr } = await phoneCheck(post, { settings, decode: fakeDecode, ocr: ocrOf(post.slides.map(() => read)) });
    assert.equal(ocr.state, 'read');
    return ocr.unread.some((u) => u.element === 'call to action');
  };
  for (const [headline, read] of [
    ['7 din mein', '70 din mein'], ['Sirf ₹500 mein', 'Sirf ₹5000 mein'], ['Sirf ₹500 mein', 'Sirf 500 mein'], ['10% bachao', '110% bachao'], ['10% bachao', '10 bachao'],
    ['Save karo', 'karo Save'], ['Ab kar do', 'Ab karna do'], ['७ दिन में', '७० दिन में'], ['सात दिन', 'सात दिने'],
  ]) assert.equal(await unread(headline, read), true, `${headline} / ${read}`);
  for (const [headline, read] of [
    ['7 din mein', 'Aaj se: 7 DIN mein, bas'], ['Sirf ₹500 mein', 'Sirf ₹ 500 mein!'], ['10% bachao', '10 % bachao'], ['सात दिन', 'बस सात दिन।'], ['Save *karo*', 'Save karo'],
  ]) assert.equal(await unread(headline, read), false, `${headline} / ${read}`);
});

test('OCR reads a number whole: its sign, decimal, unit and currency; the same number typed another way is the same', async () => {
  const { phoneCheck } = await phone();
  const unread = async (headline, read) => {
    const post = withFiles({ ...GUIDE, slides: GUIDE.slides.map((s) => (s.type === 'cta' ? { ...s, headline } : s)) });
    const { ocr } = await phoneCheck(post, { settings, decode: fakeDecode, ocr: ocrOf(post.slides.map(() => read)) });
    return ocr.unread.some((u) => u.element === 'call to action');
  };
  for (const [headline, read] of [
    ['5% kam', '17.5% kam'], ['\u22127 degree', '7 degree'], ['-7 degree', '7 degree'], ['7 degree', '-7 degree'], ['\u20b91,500 mein', '\u20b915,000 mein'],
    ['0.5 s mein', '5 s mein'], ['5 s mein', '0.5 s mein'], ['500 log', '1,500 log'], ['$20 mahina', '\u20b920 mahina'], ['$20 mahina', '20 mahina'], ['7 din', 'din 7'],
    ['15 din', '1.5 din'],
  ]) assert.equal(await unread(headline, read), true, `${headline} / ${read}`);
  for (const [headline, read] of [
    ['\u20b91,500 mein', '\u20b9 1500 mein'], ['\u20b97,00,000 ka', '\u20b9700000 ka'], ['17.5 % kam', '17.5% kam'], ['0.5 s mein', '0.5s mein'], ['\u22127 degree', '-7 degree'],
    ['\u096b \u0926\u093f\u0928', '5 \u0926\u093f\u0928'], ['Top-7 tools', 'Top 7 tools'], ['Sale - 50% off', 'Sale 50% off'], ['10-20 din', '10 - 20 din'], ['GPT-4 aaya', 'GPT 4 aaya'],
  ]) assert.equal(await unread(headline, read), false, `${headline} / ${read}`);
});

test('RED: a picture that cannot be decoded still gets its size check; its contrast is "not run"', async () => {
  const { phoneCheck } = await phone();
  const out = await phoneCheck(withFiles(GUIDE), { settings, decode: async () => { throw new Error('not a picture'); } });
  assert.deepEqual(out.issues, []);
  assert.deepEqual(out.notRun, [3, 5, 6], 'the slides that hold a part to read');
});

// ---- real pictures (ffmpeg decodes one JPEG per slide) ----

test('RED real: decodeGray gives a 360x450 grey picture of a real slide JPEG', async () => {
  const { decodeGray } = await phone();
  const dir = path.join(paths.media, 'image-posts', 'phone-real');
  const { files } = await renderImagePost({ post: GUIDE, settings, dir });
  const gray = await decodeGray(files[4].jpg);
  assert.equal(gray.width, 360);
  assert.equal(gray.height, 450);
  assert.equal(gray.data.length, 360 * 450);
  assert.ok(new Set(gray.data).size > 20, 'a picture, not a flat field');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('RED real: a guide drawn and decoded for real passes the check (text where the SVG says it is, dark enough on its ground)', async () => {
  const { phoneCheck } = await phone();
  const dir = path.join(paths.media, 'image-posts', 'phone-real2');
  const { files } = await renderImagePost({ post: GUIDE, settings, dir });
  const rel = (f) => path.relative(paths.media, f).split(path.sep).join('/');
  const post = { spec: validateImagePost(GUIDE).value, slides: files.map((f) => ({ png: rel(f.png), jpg: rel(f.jpg) })) };
  const out = await phoneCheck(post, { settings });
  assert.deepEqual(out.issues, [], JSON.stringify(out.issues));
  assert.deepEqual(out.notRun, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('RED real: a news guide drawn for real has source tags big enough (30 px, 10 px on a phone) and legible', async () => {
  const { phoneCheck } = await phone();
  const dir = path.join(paths.media, 'image-posts', 'phone-real3');
  const spec = validateImagePost(NEWS_GUIDE).value;
  const { files } = await renderImagePost({ post: spec, settings, dir });
  const rel = (f) => path.relative(paths.media, f).split(path.sep).join('/');
  const out = await phoneCheck({ spec, slides: files.map((f) => ({ png: rel(f.png), jpg: rel(f.jpg) })) }, { settings });
  assert.deepEqual(out.issues.map((i) => [i.kind, i.slide, i.element]), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
