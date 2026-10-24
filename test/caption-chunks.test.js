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

test('mergeShortCues: a caption too short to read takes the next one along, or joins the one before; never across a pause, a height change or a line limit', async () => {
  const { mergeShortCues, MIN_CUE } = await import('../src/media/captions.js');
  const fits = (t) => t.length <= 30;
  const cues = [
    { start: 0, end: 1.2, text: 'Claude ne police ko', wordTimes: [1, 2, 3, 4].map((k) => ({ start: k * 0.2, end: k * 0.2 + 0.2 })) },
    { start: 1.2, end: 1.5, text: 'Theek hai?', wordTimes: [{ start: 1.2, end: 1.35 }, { start: 1.35, end: 1.5 }] },
    { start: 1.5, end: 2.6, text: 'ek fake tip bheji', wordTimes: [1, 2, 3, 4].map((k) => ({ start: 1.5 + k * 0.2, end: 1.7 + k * 0.2 })) },
  ];
  const out = mergeShortCues(cues, { fits });
  assert.equal(MIN_CUE, 0.8);
  assert.deepEqual(out.map((c) => c.text), ['Claude ne police ko', 'Theek hai? ek fake tip bheji']);
  assert.deepEqual([out[1].start, out[1].end, out[1].wordTimes.length], [1.2, 2.6, 6], 'times and word times carried along');
  assert.equal(cues[1].text, 'Theek hai?', 'the input is not changed');
  // The next one would not fit: the short caption joins the one before.
  const back = mergeShortCues([{ start: 0, end: 1, text: 'Aaj ek kahani' }, { start: 1, end: 1.3, text: 'suno.' }, { start: 1.3, end: 2.5, text: 'Ye ek bahut lambi line hai jo poori nahi aayegi' }], { fits });
  assert.deepEqual(back.map((c) => c.text), ['Aaj ek kahani suno.', 'Ye ek bahut lambi line hai jo poori nahi aayegi']);
  // A pause, another height, or no room: it stays.
  assert.equal(mergeShortCues([{ start: 0, end: 0.4, text: 'Haan.' }, { start: 1.2, end: 2.2, text: 'Phir dekho.' }], { fits }).length, 2);
  assert.equal(mergeShortCues([{ start: 0, end: 0.4, text: 'Haan.', marginV: 500 }, { start: 0.4, end: 1.4, text: 'Phir dekho.' }], { fits }).length, 2);
  assert.equal(mergeShortCues([{ start: 0, end: 0.4, text: 'Haan.' }], { fits }).length, 1);
  const mixed = mergeShortCues([{ start: 0, end: 0.5, text: 'Ek', wordTimes: [{ start: 0, end: 0.5 }] }, { start: 0.5, end: 1.5, text: 'do teen' }], { fits });
  assert.equal(mixed[0].wordTimes, undefined, 'word times only when both have them');
});

test('captionKeyTerms and buildAss: the script\'s pop-up words and numbers are coloured; the spoken word still gets the accent', async () => {
  const { buildAss, captionKeyTerms } = await import('../src/media/captions.js');
  const { defaultSettings } = await import('./helpers.js');
  const pkg = { scenes: [{ narration: 'July 18 ko Claude ne police ko fake tip bheji.', beats: [{ word: 'fake tip' }, { word: 'Police' }, { word: 'ne' }] }] };
  const keys = captionKeyTerms(pkg);
  assert.deepEqual([...keys].sort(), ['18', 'fake', 'police', 'tip']);
  const settings = structuredClone(defaultSettings());
  const frame = { w: 900, captionBottom: 1500 };
  // Caption colours are their own (24 Oct: white words, the spoken word yellow, key words cyan), not the brand colours.
  const warn = settings.production.captions.colors.key;
  const assKey = `&H00${warn.slice(5, 7)}${warn.slice(3, 5)}${warn.slice(1, 3)}`.toUpperCase();
  const keyed = (word) => `{\\c${assKey}}${word}{\\c`;
  settings.production.captions.highlightWord = false;
  const plain = buildAss([{ start: 0, end: 2, text: 'police ko fake tip' }], { settings, frame, keyTerms: keys }).ass;
  assert.ok(plain.includes(keyed('police')), 'a key word in the warning colour');
  assert.ok(!plain.includes(keyed('ko')), 'other words as they are');
  settings.production.captions.highlightWord = true;
  const karaoke = buildAss([{ start: 0, end: 2, text: 'police ko fake' }], { settings, frame, keyTerms: keys }).ass.split('\n').filter((l) => l.startsWith('Dialogue'));
  assert.equal(karaoke.length, 3);
  assert.ok(!karaoke[0].includes(keyed('police')), 'the word being said gets the accent, not the key colour');
  assert.ok(karaoke[1].includes(keyed('police')), 'and the key colour while another word is said');
  assert.ok(!buildAss([{ start: 0, end: 2, text: 'police ko' }], { settings, frame }).ass.includes(assKey), 'no key terms given: none coloured');
});
