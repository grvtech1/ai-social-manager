// Image post slides (1080×1350): every slide type draws inside the canvas, news gets a sources slide, files are
// written in order with their hashes. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { renderSlideSvg, slidesForPost, renderImagePost } from '../src/imageposts/render.js';
import { PAPER, brandsIn, iconFor } from '../src/imageposts/visuals.js';
import { BRANDS, ICONS } from '../src/imageposts/icons.js';
import { creatorAvatar, imageInfo } from '../src/imageposts/media.js';
import { svgToPng } from '../src/media/slides.js';

const db = freshDb('imageposts-render');
const settings = settingsFor(db);

const post = {
  kind: 'news', language: 'hinglish', title: 'Gemini Gmail',
  slides: [
    { type: 'cover', badge: 'AI NEWS', hook: '*Gemini* ab aapki email ka reply likhega', sub: 'Gmail mein naya button & naya tareeka' },
    { type: 'point', heading: 'Kya badla?', body: 'Gmail mein "Help me reply" button aaya hai jo poori email padhkar reply draft karta hai.', sourceIds: ['s1'] },
    { type: 'list', heading: 'Kisko milega', items: ['Gemini app users', 'Workspace accounts', 'India mein bhi'], sourceIds: ['s1'] },
    { type: 'steps', heading: 'Kaise use karein', steps: ['Email kholo', '"Help me reply" dabao', 'Tone chuno aur bhejo'] },
    { type: 'prompt', label: 'Yeh prompt copy karo', prompt: 'Is email ka polite reply likho, 3 lines mein, aur Friday 4 baje meeting propose karo.', note: 'ChatGPT ya Gemini dono mein chalega' },
    { type: 'stat', value: '30 min', label: 'roz bachte hain agar 10 emails AI se draft karo', sourceIds: ['s1'] },
    { type: 'compare', heading: 'Pehle vs ab', beforeLabel: 'Pehle', before: 'Har email ka reply khud likhna', afterLabel: 'AI ke saath', after: 'Ek click mein draft, bas check karo' },
    { type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Roz ek AI update ke liye follow karo' },
  ],
  caption: 'Gmail mein Gemini ab reply draft karta hai.',
  hashtags: ['#AI'],
  sources: [{ id: 's1', url: 'https://blog.google/x', publisher: 'Google', title: 'Gemini in Gmail drafts replies for you', publishedAt: '2026-10-12T08:00:00Z' }],
};

test('every slide type draws a 1080x1350 picture with escaped text and no overflow', () => {
  const slides = slidesForPost(post);
  slides.forEach((slide, i) => {
    const { svg, overflow } = renderSlideSvg({ slide, post, settings, index: i, total: slides.length });
    assert.match(svg, /^<svg[^>]+width="1080" height="1350"/, `slide ${i} canvas`);
    assert.deepEqual(overflow, [], `slide ${i} (${slide.type}) overflow`);
    assert.ok(!/<[^>]*&[^a#]/.test(svg.replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, '')), `slide ${i} has a raw &`);
    // progress dots: one per slide, this slide's one is "on"
    const dots = [...svg.matchAll(/class="(dot(?: on)?)"/g)].map((m) => m[1]);
    assert.equal(dots.length, slides.length, `slide ${i} dots`);
    assert.equal(dots.indexOf('dot on'), i, `slide ${i} current dot`);
  });
  assert.match(renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length }).svg, /naya button &amp; naya tareeka/);
});

test('the cover: the starred word sits on a marker, and the real logos of the products it names', () => {
  const { svg } = renderSlideSvg({ slide: post.slides[0], post, settings, index: 0, total: 9 });
  assert.match(svg, new RegExp(`fill="${PAPER.marker}"`));
  assert.match(svg, new RegExp(`<tspan fill="${PAPER.ink}">Gemini`));
  assert.match(svg, /Swipe karo/);
  assert.ok(svg.includes(BRANDS.googlegemini.d) && svg.includes(BRANDS.gmail.d), 'Gemini and Gmail logos');
  const plain = { ...post, title: 'Excel formula', slides: [{ type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: null }, post.slides.at(-1)] };
  const other = renderSlideSvg({ slide: plain.slides[0], post: plain, settings, index: 0, total: 2 }).svg;
  assert.ok(!Object.values(BRANDS).some((b) => other.includes(b.d)), 'no logo for a product the post does not name');
  assert.ok(other.includes(ICONS.sheet), 'an icon that fits the words instead');
});

test('logos only for products the words name; icons fall back on what the words say', () => {
  assert.deepEqual(brandsIn('Gemini 4 Argon ka rollout, Google ke mutabiq'), ['googlegemini']);
  assert.deepEqual(brandsIn('Google ne naya update diya'), ['google']);
  assert.deepEqual(brandsIn('WhatsApp aur YouTube par Claude'), ['claude', 'whatsapp', 'youtube']);
  assert.deepEqual(brandsIn('metadata aur metaverse'), []);
  assert.equal(iconFor('Galat workflow dikhe to safety monitor kaam rok deta hai', 'x'), 'shield-check');
  assert.equal(iconFor('Excel formula likhwao', 'x'), 'sheet');
  assert.equal(iconFor('kuch bhi nahi milta', 'lightbulb'), 'lightbulb');
});

test('a percentage is drawn as a ring, fill-in parts of a prompt are coloured, a chosen icon is drawn', () => {
  const ring = renderSlideSvg({ slide: { type: 'stat', value: '45%', label: 'server load kam hua', sourceIds: ['s1'] }, post, settings, index: 2, total: 8 });
  assert.match(ring.svg, /stroke-dasharray="(\d+) (\d+)"/);
  const [, part, whole] = ring.svg.match(/stroke-dasharray="(\d+) (\d+)"/);
  assert.ok(Math.abs(Number(part) / Number(whole) - 0.45) < 0.01);
  assert.deepEqual(ring.overflow, []);
  const prompt = renderSlideSvg({ slide: { type: 'prompt', label: 'Copy karo', prompt: 'Is email ka reply likho: [email yahan paste karo] aur polite rakho', note: null }, post, settings, index: 4, total: 8 });
  assert.match(prompt.svg, /<tspan fill="#5B3FE0">\[email ?</);
  assert.match(prompt.svg, /<tspan fill="#16132D">aur ?</);
  const chosen = renderSlideSvg({ slide: { type: 'point', heading: 'Kya badla?', body: 'Kuch naya aaya hai.', sourceIds: [], icon: 'rocket' }, post: { ...post, kind: 'daily' }, settings, index: 1, total: 5 });
  assert.ok(chosen.svg.includes(ICONS.rocket));
});

test('a news post gets a sources slide just before the call to action; a use-case post does not', () => {
  const slides = slidesForPost(post);
  assert.equal(slides.length, post.slides.length + 1);
  assert.equal(slides.at(-2).type, 'sources');
  assert.equal(slides.at(-1).type, 'cta');
  const daily = { ...post, kind: 'daily', sources: [] };
  assert.equal(slidesForPost(daily).length, post.slides.length);
  const { svg } = renderSlideSvg({ slide: slides.at(-2), post, settings, index: slides.length - 2, total: slides.length });
  assert.match(svg, /Google/);
  assert.match(svg, /AI ki madad se/);
});

test('point slides are numbered among themselves, and only when there are two or more', () => {
  const p1 = { type: 'point', heading: 'Pehla point', body: 'Kuch kaam ki baat yahan likhi hai.', sourceIds: [] };
  const p2 = { type: 'point', heading: 'Doosra point', body: 'Aur ek kaam ki baat yahan.', sourceIds: [] };
  const [cover, cta] = [post.slides[0], post.slides.at(-1)];
  const big = (svg) => (svg.match(/class="pnum"[^>]*>(\d+)</) ?? [])[1] ?? null;
  const lone = { ...post, kind: 'work', sources: [], slides: [cover, p1, cta] };
  assert.equal(big(renderSlideSvg({ slide: p1, post: lone, settings, index: 4, total: 6 }).svg), null);
  const series = { ...post, kind: 'work', sources: [], slides: [cover, p1, p2, cta] };
  assert.equal(big(renderSlideSvg({ slide: p1, post: series, settings, index: 1, total: 4 }).svg), '01');
  assert.equal(big(renderSlideSvg({ slide: p2, post: series, settings, index: 2, total: 4 }).svg), '02');
});

/** A small real PNG under data/uploads, drawn by resvg (transparent where nothing is drawn). */
function pngFile(name, w, h, body) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, name);
  fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`));
  return file;
}

test('his photo: small and round in every header, his cut-out big on the cover with the news date and source', async () => {
  const file = pngFile('creator-test.png', 300, 600, '<circle cx="150" cy="160" r="70" fill="#C68642"/><rect x="40" y="250" width="220" height="350" rx="40" fill="#8B1E2D"/>');
  const info = imageInfo(file);
  assert.equal(info.mime, 'image/png');
  const creator = { file, mime: info.mime, width: info.width, height: info.height, face: { cx: 150, cy: 160, h: 140 }, onCover: true };
  const avatar = await creatorAvatar(creator, settings.brand.colors);
  assert.match(avatar, /^data:image\/png;base64,/);
  const slides = slidesForPost(post);
  const cover = renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length, creator, avatar });
  assert.deepEqual(cover.overflow, []);
  assert.equal((cover.svg.match(/<image /g) ?? []).length, 2, 'his cut-out and the header photo');
  assert.match(cover.svg, /12 Oct 2026/);
  assert.match(cover.svg, /Source: Google/);
  const inner = renderSlideSvg({ slide: slides[1], post, settings, index: 1, total: slides.length, creator, avatar });
  assert.equal((inner.svg.match(/<image /g) ?? []).length, 1, 'inside: only the header photo');
  assert.ok(!cover.svg.includes('>AI photo<'), 'a real photo carries no AI tag');
  const aiCover = renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length, creator: { ...creator, aiMade: true }, avatar });
  assert.ok(aiCover.svg.includes('>AI photo<'), 'an AI-made photo says so on the cover');
  const off = renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length, creator: { ...creator, onCover: false }, avatar });
  assert.equal((off.svg.match(/<image /g) ?? []).length, 1, 'photo off on covers: header only');
  const useCase = { ...post, kind: 'work', sources: [], slides: [slides[0], post.slides[4], post.slides.at(-1)] };
  assert.match(renderSlideSvg({ slide: slides[0], post: useCase, settings, index: 0, total: 3 }).svg, /Ready prompt andar hai/);
});

test('starred words in a text get the highlighter, and no star is printed', () => {
  const s = { type: 'point', heading: 'Kisko milega?', body: 'Abhi *sirf paid users* ke liye, baaki sab ko baad mein.', sourceIds: ['s1'] };
  const { svg, overflow } = renderSlideSvg({ slide: s, post, settings, index: 1, total: 9 });
  assert.deepEqual(overflow, []);
  assert.ok(svg.includes(`fill="${PAPER.highlight}"`));
  assert.match(svg, /<tspan fill="#16132D">sirf /);
  assert.ok(!svg.includes('*sirf'));
});

test('his screenshot: a phone frame when tall, a browser window when wide; unchecked or missing is reported', () => {
  const tall = pngFile('shot-tall.png', 400, 860, '<rect width="400" height="860" fill="#EEEEEE"/>');
  const wide = pngFile('shot-wide.png', 1200, 700, '<rect width="1200" height="700" fill="#DDDDDD"/>');
  const shots = {
    ast_tall000001: { file: tall, ...imageInfo(tall), privacyChecked: true },
    ast_wide000001: { file: wide, ...imageInfo(wide), privacyChecked: false },
  };
  const t = renderSlideSvg({ slide: { type: 'shot', assetId: 'ast_tall000001', heading: 'Mere account mein', caption: 'Model picker mein *Argon*' }, post, settings, index: 2, total: 9, shots });
  assert.deepEqual(t.overflow, []);
  assert.match(t.svg, /rx="58" fill="#0F0D1A"/);
  assert.match(t.svg, /<image href="data:image\/png;base64,/);
  const w = renderSlideSvg({ slide: { type: 'shot', assetId: 'ast_wide000001', heading: null, caption: null }, post, settings, index: 2, total: 9, shots });
  assert.match(w.svg, /#FF5F57/);
  assert.ok(w.overflow.includes('screenshot not checked for personal details'));
  const gone = renderSlideSvg({ slide: { type: 'shot', assetId: 'ast_gone000001', heading: null, caption: null }, post, settings, index: 2, total: 9, shots });
  assert.ok(gone.overflow.includes('screenshot missing'));
});

test('a comparison table: model logos over the columns (a bot for GPT), the starred cell on the marker, no overflow', () => {
  const table = {
    type: 'table', heading: 'API daam (prati 10 lakh tokens)', columns: ['Opus 5.5', 'Fable 5.1', 'GPT-6 Astra', 'Gemini 4 Argon'],
    rows: [{ label: 'Input', cells: ['$4', '$10', '$10', '*$2*'] }, { label: 'Output', cells: ['$20', '$50', '$50', '*$10*'] }],
    note: 'Argon ka launch price 30 Nov tak', sourceIds: ['s1'],
  };
  const { svg, overflow } = renderSlideSvg({ slide: table, post, settings, index: 2, total: 9 });
  assert.deepEqual(overflow, []);
  assert.ok(svg.includes(BRANDS.claude.d) && svg.includes(BRANDS.googlegemini.d));
  assert.ok(svg.includes(ICONS.bot), 'GPT has no logo in the set: a bot icon');
  assert.match(svg, new RegExp(`fill="${PAPER.marker}"`));
  const picks = { type: 'table', heading: 'Kis kaam ke liye kaunsa?', columns: ['Best pick'], rows: [{ label: 'Docs, PPT, data, research', cells: ['Opus 5.5'] }, { label: 'Computer use', cells: ['GPT-6 Astra'] }], note: null, sourceIds: ['s1'] };
  assert.deepEqual(renderSlideSvg({ slide: picks, post, settings, index: 3, total: 9 }).overflow, []);
});

test('with the AI note off (his setting) no slide says "AI ki madad", and an AI photo carries no tag', async () => {
  const quiet = { ...settings, imagePosts: { ...settings.imagePosts, aiNote: false } };
  const slides = slidesForPost(post);
  const cta = renderSlideSvg({ slide: slides.at(-1), post, settings: quiet, index: slides.length - 1, total: slides.length });
  assert.ok(!cta.svg.includes('AI ki madad'));
  const src = renderSlideSvg({ slide: slides.at(-2), post, settings: quiet, index: slides.length - 2, total: slides.length });
  assert.ok(!src.svg.includes('AI ki madad'));
  assert.match(src.svg, /sources se check/);
  const file = pngFile('creator-quiet.png', 300, 600, '<circle cx="150" cy="160" r="70" fill="#C68642"/>');
  const info = imageInfo(file);
  const creator = { file, mime: info.mime, width: info.width, height: info.height, face: { cx: 150, cy: 160, h: 140 }, onCover: true, aiMade: true };
  assert.ok(!renderSlideSvg({ slide: slides[0], post, settings: quiet, index: 0, total: slides.length, creator }).svg.includes('>AI photo<'));
});

test('eight, and even ten, sources still fit on the sources slide', () => {
  for (const n of [8, 10]) {
    const many = { ...post, sources: Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, url: `https://example.com/${i}`, publisher: `Publisher ${i + 1}`, title: `A fairly long source title number ${i + 1} about a new AI model and its price`, publishedAt: '2026-10-12T08:00:00Z' })) };
    const slides = slidesForPost(many);
    const { overflow } = renderSlideSvg({ slide: slides.at(-2), post: many, settings, index: slides.length - 2, total: slides.length });
    assert.deepEqual(overflow, [], `${n} sources`);
  }
});

test('every kind says on its last slide that AI helped make it', () => {
  const cta = post.slides.at(-1);
  for (const kind of ['news', 'daily', 'work']) {
    const { svg, overflow } = renderSlideSvg({ slide: cta, post: { ...post, kind }, settings, index: 5, total: 6 });
    assert.match(svg, /AI ki madad se banaya/, kind);
    assert.deepEqual(overflow, [], kind);
  }
});

test('text that cannot fit is reported as overflow instead of being drawn off the slide', () => {
  const long = { type: 'point', heading: 'Kya badla?', body: `${'Supercalifragilisticexpialidocious'.repeat(3)} ${'bahut lamba text '.repeat(12)}`.slice(0, 240), sourceIds: [] };
  const { overflow } = renderSlideSvg({ slide: long, post: { ...post, kind: 'daily' }, settings, index: 1, total: 5 });
  assert.ok(overflow.length > 0);
});

test('renderImagePost writes 01.png.. in order with their sha256 and a JPEG for upload', async () => {
  const dir = path.join(paths.media, 'image-posts', newId('ip'), 'r1');
  const { files, issues } = await renderImagePost({ post, settings, dir });
  assert.deepEqual(issues, []);
  assert.equal(files.length, post.slides.length + 1);
  files.forEach((f, i) => {
    assert.equal(path.basename(f.png), `${String(i + 1).padStart(2, '0')}.png`);
    const head = fs.readFileSync(f.png).subarray(0, 24);
    assert.equal(head.readUInt32BE(16), 1080);
    assert.equal(head.readUInt32BE(20), 1350);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(fs.existsSync(f.jpg), 'jpeg for Instagram');
    assert.ok(fs.statSync(f.jpg).size < 8 * 1024 * 1024, 'under Instagram 8 MB');
  });
});

// ---- A5: slidesForPost moved to a pure module; the same function is still exported here ----
test('slidesForPost: same function from render.js and slides.js; news adds Sources before the call to action; a bar template folds it in', async () => {
  const pure = await import('../src/imageposts/slides.js');
  assert.equal(pure.slidesForPost, slidesForPost);
  const classic = { template: 'classic', kind: 'news', sources: [{ id: 's1' }], slides: [{ type: 'cover' }, { type: 'point' }, { type: 'cta' }] };
  assert.deepEqual(slidesForPost(classic).map((s) => s.type), ['cover', 'point', 'sources', 'cta']);
  assert.deepEqual(slidesForPost({ ...classic, sources: [] }).map((s) => s.type), ['cover', 'point', 'cta']);
  assert.deepEqual(slidesForPost({ ...classic, kind: 'work' }).map((s) => s.type), ['cover', 'point', 'cta']);
  assert.equal(classic.slides.length, 3, 'the post is not changed');
  const { TEMPLATE_RULES } = await import('../src/imageposts/templates/rules.js');
  const { TEMPLATE_SAMPLES } = await import('../src/imageposts/templates/samples.js');
  for (const [template, sample] of Object.entries(TEMPLATE_SAMPLES)) {
    const drawn = slidesForPost(sample);
    if (TEMPLATE_RULES[template].ctaInline) {
      assert.equal(drawn.length, sample.slides.length - 1);
      assert.deepEqual(drawn.at(-1).ctaBar, sample.slides.at(-1));
    } else {
      assert.deepEqual(drawn, sample.slides);
    }
  }
  const { isTemplated, templateSlides } = await import('../src/imageposts/templates/index.js');
  assert.equal(isTemplated(classic), false);
  assert.equal(templateSlides, pure.templateSlides);
});
