// P09 step 3c (D4): a reel becomes a card post without losing what the video said: the sentence with the qualifier or the figure
// stays when a line is shortened, each slide carries its sources, and the owner's own Instagram caption is the caption, byte for byte.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { carouselSlides, writeCarousel } from '../src/media/carousel.js';

const QUALIFIER = 'This only holds for English text: other languages use more tokens.';
const LONG = `A token is a small piece of text that the model reads in one step. Every model counts tokens for what you send and for what it writes back, and the price follows that count. ${QUALIFIER}`;

function packageWith(mutate = (p) => p) {
  const pkg = packageFromIdea(getIdea('token-basics'), settingsFor(freshDb()));
  return mutate(structuredClone(pkg));
}
const withNarration = (id, narration) => (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => (s.id === id ? { ...s, narration } : s)) });
const bodyOf = (pkg, id) => carouselSlides(pkg).find((s) => s.visual === pkg.scenes.find((x) => x.id === id).visual)?.body;

test('a long line keeps its trailing qualifier: the first sentence stays, the middle goes', () => {
  const pkg = packageWith(withNarration('s2', LONG));
  const body = bodyOf(pkg, 's2');
  assert.ok(body.length <= 170, `body is ${body.length} characters`);
  assert.ok(body.startsWith('A token is a small piece of text that the model reads in one step.'), body);
  assert.ok(body.endsWith(QUALIFIER), body);
  assert.ok(!/price follows/.test(body), 'the middle sentence was the one dropped');
});

test('when no whole sentence fits beside the qualifier, the first is cut short and the qualifier stays', () => {
  const first = 'A token is a small piece of text that the model reads in one step, and every model counts them for what you send and for what it writes back to you.';
  const body = bodyOf(packageWith(withNarration('s2', `${first} ${QUALIFIER}`)), 's2');
  assert.ok(body.length <= 170 && body.endsWith(QUALIFIER) && body.includes('…'), body);
  const kept = body.slice(0, body.indexOf('…'));
  assert.ok(first.startsWith(kept) && /\s/.test(first[kept.length]), `cut at a word end, not inside a word: "${kept}"`);
});

test('a long line keeps the sentence with its figure when no qualifier is there', () => {
  const text = 'A token is a small piece of text that the model reads in one step. Every model counts tokens for what you send and for what it writes back, and the price follows that count. A page of English holds about 700 tokens.';
  const body = bodyOf(packageWith(withNarration('s2', text)), 's2');
  assert.ok(body.length <= 170 && body.endsWith('A page of English holds about 700 tokens.'), body);
});

test('guard (green before and after): a short line is kept whole, and a long one with nothing to keep is cut at a sentence end', () => {
  const short = 'Tokens are small pieces of text. Models count them.';
  assert.equal(bodyOf(packageWith(withNarration('s2', short)), 's2'), short);
  const plain = 'A token is a small piece of text that the model reads in one step. Every model counts tokens for what you send and for what it writes back, and that is all there is to it today.';
  assert.equal(bodyOf(packageWith(withNarration('s2', plain)), 's2'), 'A token is a small piece of text that the model reads in one step.');
});

test('each slide carries the sources of its scene\'s claims; the cover and the save slide carry none', () => {
  const slides = carouselSlides(packageWith());
  assert.deepEqual(slides.map((s) => s.sourceIds), [[], ['s1'], ['s1'], ['s1', 's2'], [], []]);
});

test('guard (green before and after): caption.txt starts with the owner\'s Instagram caption, byte for byte', () => {
  const caption = 'AI doesn\'t read words.  It reads tokens.\r\n\n  Trim long pastes — or split them. 🙂\n\nSources: Anthropic';
  const pkg = packageWith((p) => ({ ...p, platforms: { ...p.platforms, instagram: { ...p.platforms.instagram, caption } } }));
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'car-'));
  const { files, issues } = writeCarousel({ pkg, settings: settingsFor(freshDb()), dir });
  const written = fs.readFileSync(path.join(dir, 'carousel', 'caption.txt'), 'utf8');
  assert.ok(written.startsWith(caption), 'the caption is the first thing in the file, unchanged');
  assert.equal(written, `${caption}\n\n(Swipe → ${files.length} slides)`);
  assert.deepEqual(issues, []);
});

test('writeCarousel reports the sources of every slide, in slide order', () => {
  const pkg = packageWith();
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'car-'));
  const { files, sourceIds } = writeCarousel({ pkg, settings: settingsFor(freshDb()), dir });
  assert.equal(sourceIds.length, files.length);
  assert.deepEqual(sourceIds, carouselSlides(pkg).map((s) => s.sourceIds));
});
