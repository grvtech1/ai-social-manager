// Post templates drawn (1080x1350): every template draws every slide of its sample inside the canvas with no
// overflow, with and without his photo; the call to action becomes a bar on the last slide where the template says
// so; every slide carries the brand header (his photo, @aipop_up, n/total), its teaser and its source. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { renderSlideSvg, slidesForPost, renderImagePost } from '../src/imageposts/render.js';
import { creatorAvatar, imageInfo, shotsFor } from '../src/imageposts/media.js';
import { svgToPng } from '../src/media/slides.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { TEMPLATE_RULES } from '../src/imageposts/templates/rules.js';
import { slideText, validateImagePost } from '../src/imageposts/spec.js';
import { GUIDE, NEWS_GUIDE, replaceAt } from './imageposts-guide-helpers.js';

const db = freshDb('templates-render');
const settings = settingsFor(db);
const sample = (id) => {
  const r = validateImagePost(JSON.parse(JSON.stringify(TEMPLATE_SAMPLES[id])));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  return r.value;
};
const draw = (post, i, extras = {}) => {
  const slides = slidesForPost(post);
  return renderSlideSvg({ slide: slides[i], post, settings, index: i, total: slides.length, ...extras });
};

/** A small real PNG under data/uploads, drawn by resvg (transparent where nothing is drawn). */
function pngFile(name, w, h, body) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, name);
  fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`));
  return file;
}

let me = null;
async function creatorPhoto() {
  if (me) return me;
  const file = pngFile('creator-templates.png', 400, 400, '<circle cx="200" cy="170" r="90" fill="#C68642"/><rect x="40" y="270" width="320" height="130" rx="50" fill="#3B6EA5"/>');
  const info = imageInfo(file);
  const creator = { file, mime: info.mime, width: info.width, height: info.height, face: { cx: 200, cy: 170, h: 180 }, onCover: true };
  me = { creator, avatar: await creatorAvatar(creator, settings.brand.colors) };
  return me;
}

test('every template draws every slide of its sample inside the canvas, with and without his photo', async () => {
  const { creator, avatar } = await creatorPhoto();
  for (const id of Object.keys(TEMPLATE_SAMPLES)) {
    const post = sample(id);
    const slides = slidesForPost(post);
    for (const extras of [{}, { creator, avatar }]) {
      slides.forEach((slide, i) => {
        const { svg, overflow } = renderSlideSvg({ slide, post, settings, index: i, total: slides.length, ...extras });
        assert.match(svg, /^<svg [^>]*width="1080" height="1350"/, `${id} slide ${i + 1}`);
        assert.deepEqual(overflow, [], `${id} slide ${i + 1} (${slide.type}${extras.creator ? ', with his photo' : ''})`);
        if (extras.creator) assert.ok(svgToPng(svg).length > 10_000, `${id} slide ${i + 1} draws`);
      });
    }
  }
});

test('the call to action becomes a bar on the last slide where the template draws it inline', () => {
  for (const id of Object.keys(TEMPLATE_SAMPLES)) {
    const post = sample(id);
    const slides = slidesForPost(post);
    const inline = TEMPLATE_RULES[id].ctaInline;
    assert.equal(slides.length, inline ? post.slides.length - 1 : post.slides.length, `${id}: drawn slides`);
    const last = draw(post, slides.length - 1).svg;
    for (const word of post.slides.at(-1).headline.replace(/\*/g, '').split(/\s+/)) {
      assert.ok(last.includes(`>${word.replace(/&/g, '&amp;')}<`) || last.includes(word.replace(/&/g, '&amp;')), `${id}: "${word}" of the call to action on the last slide`);
    }
  }
});

test('every template slide carries the brand header with n/total, its teaser and the source it cites', () => {
  for (const id of Object.keys(TEMPLATE_SAMPLES)) {
    const post = sample(id);
    const slides = slidesForPost(post);
    slides.forEach((slide, i) => {
      const { svg } = draw(post, i);
      assert.ok(svg.includes(`>${i + 1}/${slides.length}<`), `${id} slide ${i + 1}: n/total`);
      assert.ok(svg.includes('@aipop_up'), `${id} slide ${i + 1}: handle`);
      if (slide.teaser) assert.ok(svg.includes(slide.teaser.replace(/&/g, '&amp;')), `${id} slide ${i + 1}: teaser`);
      for (const sid of slide.sourceIds ?? []) {
        const pub = post.sources.find((s) => s.id === sid).publisher;
        assert.ok(svg.includes(pub), `${id} slide ${i + 1}: source ${pub}`);
      }
    });
  }
});

test('quiz shows the options as cards and the answer letter; top 3 shows the big rank and the name', () => {
  const quiz = sample('quiz');
  const cover = draw(quiz, 0).svg;
  for (const t of ['>A<', '>B<', '>HAAN<', '>NAHI<']) assert.ok(cover.includes(t), `quiz cover ${t}`);
  const answer = draw(quiz, 1).svg;
  assert.ok(answer.includes('>NAHI<') && /Sahi jawab/.test(answer) && answer.includes('>B<'), 'answer slide');
  const top = sample('top3');
  const third = draw(top, 1).svg;
  assert.ok(third.includes('>3<') && third.includes('>Gemini<'), 'rank 3 slide');
  assert.ok(draw(top, 3).svg.includes('>Claude<'), 'rank 1 slide');
});

test('chat draws bubbles on both sides with the contact on the chat bar; galti vs sahi numbers the mistakes', () => {
  const chat = sample('chat');
  const wrong = draw(chat, 1).svg;
  assert.ok(wrong.includes('Chacha ji'), 'contact name on the chat bar');
  assert.ok(wrong.includes('RISHTA KHARAB') && wrong.includes('9:42 PM'), 'stamp and time');
  const mistake = sample('mistake');
  const bad = draw(mistake, 1).svg;
  for (const n of ['>1<', '>2<', '>3<']) assert.ok(bad.includes(n), `mistake badge ${n}`);
  assert.ok(draw(mistake, 0).svg.includes('Mehta Traders') && draw(mistake, 0).svg.includes('URGENT'), 'the email on the cover');
});

test('a real photo slide shows the picture with its credit; a breaking cover can show the news person', async () => {
  const { creator, avatar } = await creatorPhoto();
  const photo = pngFile('roadster-test.png', 800, 500, '<rect width="800" height="500" fill="#D62839"/>');
  const person = pngFile('person-test.png', 400, 520, '<circle cx="200" cy="180" r="100" fill="#E0B49A"/><rect x="60" y="300" width="280" height="220" fill="#222"/>');
  const info = imageInfo(photo);
  const pinfo = imageInfo(person);
  const shots = {
    ast_photo00001: { file: photo, ...info, privacyChecked: false, photo: true },
    ast_person0001: { file: person, ...pinfo, privacyChecked: false, face: { cx: 200, cy: 180, h: 210 } },
  };
  const post = sample('breaking');
  post.slides[0] = { ...post.slides[0], photo: { assetId: 'ast_photo00001', credit: 'Roadster · Photo: Steve Jurvetson, CC BY 2.0' }, person: { assetId: 'ast_person0001', credit: 'Elon Musk · Photo: Gage Skidmore, CC BY-SA 4.0, edited' } };
  post.slides.splice(1, 0, { type: 'shot', assetId: 'ast_photo00001', heading: 'KYA HUA', caption: 'Roadster ulte ramp pe chadhi aur hawa mein *palti* maari.', credit: 'Photo: Editor928111, CC BY-SA 4.0', teaser: 'Ye kaise?', sourceIds: undefined });
  const checked = validateImagePost(post);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  const p = checked.value;
  const cover = draw(p, 0, { creator, avatar, shots });
  assert.deepEqual(cover.overflow, []);
  assert.ok(cover.svg.includes('Steve Jurvetson') && cover.svg.includes('Gage Skidmore'), 'both credits on the cover');
  assert.equal((cover.svg.match(/<image /g) ?? []).length, 3, 'photo, news person and the header photo (not his cut-out)');
  const shot = draw(p, 1, { creator, avatar, shots });
  assert.deepEqual(shot.overflow, []);
  assert.ok(shot.svg.includes('Editor928111') && shot.svg.includes('Ye kaise?'), 'photo credit and teaser');
});

test('an AI-made photo says "AI photo" on a template cover and the last slide says "AI ki madad se banaya", unless he turned the AI lines off', async () => {
  const { creator, avatar } = await creatorPhoto();
  const ai = { ...creator, aiMade: true };
  const on = settingsFor(db, { imagePosts: { aiNote: true } });
  const off = settingsFor(db, { imagePosts: { aiNote: false } });
  for (const id of Object.keys(TEMPLATE_SAMPLES)) {
    const post = sample(id);
    const slides = slidesForPost(post);
    const cover = (s) => renderSlideSvg({ slide: slides[0], post, settings: s, index: 0, total: slides.length, creator: ai, avatar }).svg;
    const last = (s) => renderSlideSvg({ slide: slides.at(-1), post, settings: s, index: slides.length - 1, total: slides.length, creator: ai, avatar });
    if (id !== 'newsroom') assert.ok(cover(on).includes('>AI photo<'), `${id}: AI photo tag`); // Newsroom draws no cut-out of a person, so it has nothing to tag
    assert.ok(!cover(off).includes('>AI photo<'), `${id}: no AI photo tag when the AI lines are off`);
    assert.ok(last(on).svg.includes('AI ki madad se banaya'), `${id}: AI note on the last slide`);
    assert.deepEqual(last(on).overflow, [], `${id}: the AI note fits`);
    assert.ok(!last(off).svg.includes('AI ki madad se banaya'), `${id}: no AI note when off`);
  }
});

test('a picture too big to draw safely is refused before it reaches the renderer', () => {
  const big = path.join(paths.uploads, 'huge-test.png');
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(9000, 16);
  head.writeUInt32BE(9000, 20);
  fs.writeFileSync(big, head);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, created_at) VALUES ('ast_hugepic001', 'image', ?, 'huge.png', 'h', 'user_upload', 'cc', 0, '2026-10-17T00:00:00Z')", big);
  assert.throws(() => shotsFor(db, { slides: [{ type: 'shot', assetId: 'ast_hugepic001' }] }), /too big/);
});

test('long text shrinks to fit, and what still cannot fit is reported, never cut silently', () => {
  const post = sample('breaking');
  const longest = { ...post.slides[3], statement: 'AI ko kaam dene se pehle saaf saaf likho ki use kya kya *bilkul nahi* karna hai, warna galti hogi', items: ['Kisi bhi website pe form submit mat karna kabhi', 'Kisi ko email ya WhatsApp message mat bhejna', 'Koi bhi payment ya order bilkul mat karna'] };
  const p = { ...post, slides: post.slides.map((s, i) => (i === 3 ? longest : s)) };
  const fit = draw(p, slidesForPost(p).length - 1);
  assert.deepEqual(fit.overflow, [], 'the longest lesson the rules allow still fits');
  const impossible = { ...post.slides[1], quote: `Usne likha ${'W'.repeat(60)}` };
  const q = { ...post, slides: post.slides.map((s, i) => (i === 1 ? impossible : s)) };
  assert.ok(draw(q, 1).overflow.length > 0, 'an unbreakable line is reported');
});

test('renderImagePost writes a template post in order: one picture fewer when the call to action is a bar', async () => {
  const post = sample('mistake');
  const dir = path.join(paths.media, 'image-posts', 'ip_templates_test', '20261017T100000Z');
  const { files, issues } = await renderImagePost({ post, settings, dir });
  assert.deepEqual(issues, []);
  assert.equal(files.length, post.slides.length - 1);
  assert.deepEqual(files.map((f) => path.basename(f.png)), ['01.png', '02.png', '03.png', '04.png']);
  assert.equal(files.at(-1).type, 'prompt');
  for (const f of files) assert.ok(fs.statSync(f.jpg).size > 20_000);
});

// ---- Phase 09 step 3a (D3): a single picture is one drawn slide with no page counter ----

const newsSingle = () => {
  const r = validateImagePost({
    kind: 'news', template: 'classic', language: 'hinglish', title: 'Gemini Gmail', format: 'single', altText: 'Kya badla?',
    slides: [{ type: 'point', heading: 'Kya badla?', body: 'Gmail mein naya button aaya hai jo reply draft karta hai.', sourceIds: ['s1'] }],
    caption: 'Gmail mein Gemini ab reply draft karta hai. Kya aap try karenge?', hashtags: ['#AI'],
    sources: [{ id: 's1', url: 'https://blog.google/x', publisher: 'Google', title: 'Gemini in Gmail drafts replies', evidenceId: 'ev_gmail01' }],
  });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  return r.value;
};

test('RED (3a): a news single is drawn as ONE slide: no Sources page', () => {
  assert.deepEqual(slidesForPost(newsSingle()).map((s) => s.type), ['point']);
});

test('RED (3a): a slide drawn as 1 of 1 has no progress dots and no Swipe cue; its source tag stays', () => {
  const post = newsSingle();
  const { svg } = renderSlideSvg({ slide: post.slides[0], post, settings, index: 0, total: 1 });
  assert.doesNotMatch(svg, /class="dot/, 'no dots');
  assert.doesNotMatch(svg, /Swipe/, 'no Swipe');
  assert.match(svg, /Source: Google/, 'the source tag is part of the picture');
});

test('guard (green before and after) 3a: a carousel slide still has one dot per slide and a Swipe cue until the last', () => {
  const post = newsSingle();
  const { svg } = renderSlideSvg({ slide: post.slides[0], post, settings, index: 0, total: 4 });
  assert.equal((svg.match(/class="dot/g) ?? []).length, 4);
  assert.match(svg, /Swipe/);
});

// ---- Phase 09 step 3b (D2): a short guide is drawn like any classic post ----

const guideSpec = (spec) => {
  const r = validateImagePost(JSON.parse(JSON.stringify(spec)));
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  return r.value;
};
/** Everything drawn as text on one slide, without spaces (words are separate spans, lines separate text). */
const drawnText = (svg) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]).join('').replace(/\s+/g, '');
const plain = (text) => slideText({ type: 'cta', headline: text })[0].replace(/\s+/g, '');   // the stars gone
const itemsDrawn = (svg, items) => items.every((item) => drawnText(svg).includes(plain(item)));

test('guard (green before and after) 3b: a guide draws six slides (seven for news, the Sources page before the call to action), none over its space', () => {
  const plain = guideSpec(GUIDE);
  assert.equal(slidesForPost(plain).length, 6);
  for (let i = 0; i < 6; i += 1) assert.deepEqual(draw(plain, i).overflow, [], `slide ${i + 1}`);
  const news = guideSpec(NEWS_GUIDE);
  assert.deepEqual(slidesForPost(news).map((s) => s.type), ['cover', 'point', 'list', 'compare', 'point', 'sources', 'cta']);
  for (let i = 0; i < 7; i += 1) assert.deepEqual(draw(news, i).overflow, [], `news slide ${i + 1}`);
});

test('guard (green before and after) 3b: the fourth example is kept through validate, slideText and the drawing; the old fixture that drops it fails', () => {
  const guide = guideSpec(GUIDE);
  const items = guide.slides[2].items;
  assert.equal(items.length, 4, 'validate keeps four examples');
  assert.equal(slideText(guide.slides[2]).length, 5, 'slideText: heading and four examples');
  const svg = draw(guide, 2).svg;
  assert.equal(itemsDrawn(svg, items), true, 'all four are drawn');
  const dropped = guideSpec(replaceAt(GUIDE, 2, { ...GUIDE.slides[2], items: items.slice(0, 3) }));
  assert.equal(itemsDrawn(draw(dropped, 2).svg, items), false, 'the fixture with the fourth dropped is told apart');
});

test('guard (green before and after) 3b: a | in slide text is a character, not a line break (the editor only skips it when counting words); a real line break is refused', () => {
  const marked = replaceAt(GUIDE, 4, { type: 'point', heading: 'Dhyan rakhein', body: 'AI galat | bhi ho sakta hai.' });
  const guide = guideSpec(marked);
  assert.ok(slideText(guide.slides[4]).includes('AI galat | bhi ho sakta hai.'), 'kept as typed');
  assert.match(draw(guide, 4).svg, /\|/, 'drawn as a bar');
  const broken = validateImagePost(replaceAt(GUIDE, 4, { type: 'point', heading: 'Dhyan rakhein', body: 'AI galat\nbhi ho sakta hai.' }));
  assert.equal(broken.ok, false);
  assert.match(broken.issues.join(' '), /control character/);
});
