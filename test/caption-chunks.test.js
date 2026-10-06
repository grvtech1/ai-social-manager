// Burned-in caption chunks follow the sentences: a chunk never carries the last word of one
// sentence into the next ("hai? A… B… ya" / "C? Comment karo.").
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { chunkNarration } from '../src/media/captions.js';

const opts = { maxWords: 4, maxCharsPerLine: 24, maxLines: 2 };

test('a word that ends its sentence stays with that sentence', () => {
  assert.deepEqual(chunkNarration('Cookies clear karne ke baad kya ho sakta hai? A… B… ya C? Comment karo.', opts),
    ['Cookies clear karne ke', 'baad kya ho sakta hai?', 'A…', 'B…', 'ya C?', 'Comment karo.']);
  assert.deepEqual(chunkNarration('Pehle dekho: package missing hai, ya Python hi galat hai?', opts),
    ['Pehle dekho:', 'package missing hai,', 'ya Python hi galat hai?']);
});

test('a new sentence always starts a new caption', () => {
  assert.deepEqual(chunkNarration('Maine galat answer diya. Dekho kya hua.', opts), ['Maine galat answer diya.', 'Dekho kya hua.']);
  assert.deepEqual(chunkNarration('Ruko. Ye mat karo.', opts), ['Ruko.', 'Ye mat karo.']);
});

test('the closing word is not squeezed in when the line would be too wide; it takes the word before it along', () => {
  const fitsLine = (text) => text.length <= 18;
  const chunks = chunkNarration('baad kya ho sakta hai? Phir dekho.', { ...opts, fitsLine });
  assert.deepEqual(chunks, ['baad kya ho', 'sakta hai?', 'Phir dekho.']);
  for (const c of chunks) assert.ok(fitsLine(c), `"${c}" fits`);
});

test('a sentence never ends on a lone word flashing by ("milega." on its own)', () => {
  const fitsLine = (text) => text.length <= 24;
  assert.deepEqual(chunkNarration('Setting kholo, wahan Personalize option milega.', { ...opts, fitsLine }), ['Setting kholo,', 'wahan Personalize', 'option milega.']);
  // A one-word sentence stays one word; a pair that would not fit stays apart.
  assert.deepEqual(chunkNarration('Bas. Ab ye har chat.', { ...opts, fitsLine }), ['Bas.', 'Ab ye har chat.']);
  assert.deepEqual(chunkNarration('wahan Personalizationoption milega.', { ...opts, fitsLine: (t) => t.length <= 22 }), ['wahan', 'Personalizationoption', 'milega.']);
});

test('no words are lost or reordered', () => {
  const text = 'Phir chat mein likho: Sirf mere notes use karo. Aur ek sawaal poochho. Mere jawab ka wait karo.';
  assert.equal(chunkNarration(text, opts).join(' '), text);
});

// QC for a Hinglish recording timed from its pauses: the recogniser's "not heard" list is ignored.
test('caption QC: sentence timing from pauses decides silent points from the sound', async () => {
  const { captionMatchCheck } = await import('../src/qc/checks.js');
  const base = { timingMethod: 'scene_markers', captionSource: 'script', unheardScenes: [0, 1, 2] };
  assert.equal(captionMatchCheck(base).status, 'warn', 'without pause timing the recogniser is all there is');
  const timed = captionMatchCheck({ ...base, sentenceTiming: 'pauses', unspokenScenes: [] });
  assert.equal(timed.status, 'manual');
  assert.match(timed.detail, /timed from your pauses/);
  const silent = captionMatchCheck({ ...base, sentenceTiming: 'pauses', unspokenScenes: [3] });
  assert.equal(silent.status, 'warn');
  assert.match(silent.detail, /point\(s\) 4 /);
  assert.equal(captionMatchCheck({ timingMethod: 'scene_markers', captionSource: 'spoken', unheardScenes: [] }).status, 'pass');
  assert.equal(captionMatchCheck({ timingMethod: 'estimated_from_word_count' }).status, 'manual');
  assert.equal(captionMatchCheck({ timingMethod: 'measured_word_timestamps', timingCoverage: 0.95, unheardScenes: [] }).status, 'pass');
  assert.equal(captionMatchCheck({ timingMethod: 'measured_per_scene_audio' }).status, 'pass');
});
