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
    assert.match(svg, new RegExp(`${i + 1}/${slides.length}`), `slide ${i} counter`);
  });
  assert.match(renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length }).svg, /naya button &amp; naya tareeka/);
});

test('the accent word on the cover is drawn in the accent colour', () => {
  const { svg } = renderSlideSvg({ slide: post.slides[0], post, settings, index: 0, total: 9 });
  const accent = settings.brand.colors.accent;
  assert.match(svg, new RegExp(`<tspan fill="${accent}"[^>]*>Gemini`));
  assert.match(svg, /Swipe/);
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
  const big = (svg) => (svg.match(/font-size="120"[^>]*>(\d+)</) ?? [])[1] ?? null;
  const lone = { ...post, kind: 'work', sources: [], slides: [cover, p1, cta] };
  assert.equal(big(renderSlideSvg({ slide: p1, post: lone, settings, index: 4, total: 6 }).svg), null);
  const series = { ...post, kind: 'work', sources: [], slides: [cover, p1, p2, cta] };
  assert.equal(big(renderSlideSvg({ slide: p1, post: series, settings, index: 1, total: 4 }).svg), '01');
  assert.equal(big(renderSlideSvg({ slide: p2, post: series, settings, index: 2, total: 4 }).svg), '02');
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
