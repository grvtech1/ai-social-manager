// Where a caption ends and the next one begins (public/v5/features/edit/cap.breaks.js): a piece of a sentence that a person would say in one breath.
// Held here on sentences of the scripts and ideas in this repository, in the letters and the width of the finished video.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { breakWords, evenLines, litTimes } from '../public/v5/features/edit/cap.breaks.js';
import { captionFontSize, captionLineWidth, cueFitter, timeChunks } from '../src/media/captions.js';
import { measure } from '../src/media/fonts.js';
import { layoutFrame } from '../src/media/slides.js';

const SETTINGS = JSON.parse(fs.readFileSync(new URL('../config/default-settings.json', import.meta.url), 'utf8'));
const FRAME = layoutFrame(SETTINGS);
const width = (text) => measure(text, captionFontSize(SETTINGS), 800);
const ROOM = captionLineWidth(SETTINGS, FRAME);
const LOOK = { width, room: ROOM, lines: 2, maxWords: SETTINGS.production.captions.maxWordsPerChunk };
const fits = cueFitter(SETTINGS, FRAME, 2);
const split = (text) => text.split(' ');
const textOf = (words) => words.map((w) => w.text).join(' ');
/** The words of a text said at a usual pace (about two and a half a second), one right after the other. */
const say = (text) => { const words = split(text); return timeChunks(words, 0, words.reduce((sum, w) => sum + w.length + 2, 0) / 16); };
const captions = (text, look = {}) => breakWords(say(text), { ...LOOK, ...look }).map(textOf);

// The words of the brief that lean on the word before them, and those that lean on the next one.
const BACK = new Set(split('ko ka ki ke ne se mein me pe par tak hi bhi hai hain tha thi raha rahe rahi gaya wala wale wali liye na of to in on at for को का की के ने से में पे पर तक ही भी है हैं था थी रहा रहे रही गया वाला वाले वाली लिए ना'));
const ON = new Set(split('aur but to ki jab agar ek ye wo us is har koi apna apne mera the a an my your और तो कि जब अगर एक ये वो उस इस हर कोई अपना अपने मेरा'));
const bare = (word) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');

/** [sentence, what must stand together, a leaning word that has to stand at a break because every place is one]. */
const SENTENCES = [
  ['AI ne police ko murder case mein jhoothi tips di.', ['police ko', 'murder case mein', 'jhoothi tips di.']],
  ['Aur 2 mahine tak kisi ko pata hi nahi chala.', ['2 mahine tak', 'kisi ko', 'pata hi', 'nahi chala.']],
  ['Anthropic apne Claude Haiku 4.5 ka testing chala raha tha.', ['Claude Haiku 4.5 ka', 'chala raha tha.'], 'apne'],
  ['But 18 July ko wo Philadelphia ki police ki website pe jaata hai.', ['18 July ko', 'website pe', 'jaata hai.'], 'ki'],
  ['Aur usmein wo likhta hai ki maine us street pe kisi ko dekha.', ['likhta hai', 'us street pe', 'kisi ko']],
  ['Ye wo aise form likhke submit kar deta hai.', ['submit kar deta hai.']],
  ['To ye aisa kyun hua?', ['To ye aisa kyun hua?']],
  ['Ab problem kya hoti hai?', ['Ab problem kya hoti hai?']],
  ['Test mein clearly likha tha ki account nahi banana, personal data nahi daalna, login nahi karna.', ['Test mein', 'likha tha', 'nahi banana,', 'personal data', 'nahi daalna,', 'nahi karna.']],
  ['Jab wo form submit hua tha, to unke system ne usko spam mein daal diya tha.', ['submit hua tha,', 'unke system ne', 'spam mein', 'daal diya tha.']],
  ['Ye cheez to Anthropic ko 28 September ko pata chali.', ['Anthropic ko', '28 September ko', 'pata chali.']],
  ['Problem hai ki aaj ke samay mein hum sabhi AI use karte hain.', ['aaj ke samay mein', 'use karte hain.'], 'ki'],
  ['To hamein smartly use karna hai AI ko.', ['use karna hai', 'AI ko.']],
  ['2025 mein ye lagbhag 1,500 megawatt ho gaye.', ['2025 mein', '1,500 megawatt', 'ho gaye.']],
  ['Google ne 2025 mein apna khud ka naap bataya.', ['Google ne', '2025 mein', 'khud ka']],
  ['IEA ke hisaab se 2024 mein data centers 415 terawatt-hour bijli kha gaye.', ['ke hisaab se', '2024 mein', '415 terawatt-hour', 'kha gaye.']],
  ['Version 8.5.12, 8.4.27, 8.3.36 ya 8.2.35 lagao.', ['Version 8.5.12,', 'ya 8.2.35']],
  ['Tumhe kya lagta hai, AI ka faayda is bijli ke laayak hai?', ['kya lagta hai,', 'is bijli ke']],
  ['Raat ko bhai ka call aaye, paise bhejo, emergency hai?', ['Raat ko', 'call aaye,', 'emergency hai?']],
  ['Aur OTP ya UPI PIN, kisi ko bhi mat batao.', ['UPI PIN,', 'kisi ko bhi', 'mat batao.']],
  ['Kya tum free mein Gemini use karte ho?', ['free mein', 'use karte ho?']],
  ['Comment mein batao, main reply karunga.', ['Comment mein batao,', 'main reply karunga.']],
  ['Naya feature: Tasks. Kaam likho, wo karega.', ['Naya feature:', 'Kaam likho,', 'wo karega.']],
  ['Rs. 500 ka plan ya ₹1,999 ka plan?', ['Rs. 500 ka plan', '₹1,999 ka plan?']],
  ['1. App kholo. 2. Tasks pe jao.', ['1. App kholo.', '2. Tasks pe jao.']],
  ['AI अब तुम्हारे लिए shopping करेगा।', ['तुम्हारे लिए', 'shopping करेगा।']],
  ['ये AI agents हैं, जो सिर्फ़ जवाब नहीं देते, काम करते हैं।', ['AI agents हैं,', 'नहीं देते,', 'काम करते हैं।']],
  ['म्यूज़ email भेज सकता है, और travel book कर सकता है।', ['भेज सकता है,', 'book कर सकता है।']],
  ['पर twist ये है, कि trust अभी कम है।', ['ये है,', 'कम है।']],
  ['बिना check किए purchase करने देंगे।', ['बिना check किए', 'करने देंगे।']],
  ['हाँ या ना, comment में बताओ।', ['हाँ या ना,', 'comment में बताओ।']],
  ['तुम AI को अपनी shopping करने दोगे?', ['AI को', 'shopping करने दोगे?']],
  ['A token can be a whole word, part of a word, or even a single character.', ['a whole word,', 'part of a word,', 'a single character.']],
  ["Anthropic's documentation says that for Claude, one token is roughly three and a half English characters, and the number varies by language.", ['for Claude,', 'three and a half', 'English characters,', 'the number']],
  ['Every model has a context window: all the text it can consider at once.', ['a context window:', 'all the text', 'at once.']],
  ['So when a long paste fails, trim it or split it into parts.', ['a long paste', 'into parts.']],
  ['In September 2025, OpenAI published research on this.', ['September 2025,', 'on this.']],
  ['First, a search step finds the passages most related to your question.', ['a search step', 'the passages', 'your question.']],
  ['Look at four things: usage limits, which models you get, how your data is handled, and the specific features included.', ['four things:', 'usage limits,', 'which models you get,', 'your data', 'the specific']],
  ['Is it free? Yes. Open it at 5 p.m. today.', ['Is it free?', '5 p.m. today.']],
  ['GPT 5 beat Claude Opus 4.8 by 12% in this test.', ['GPT 5', 'Claude Opus 4.8', '12%']],
];

for (const [sentence, together, forced] of SENTENCES) {
  test(`in one breath: ${sentence}`, () => {
    const made = captions(sentence);
    const seen = made.join(' | ');
    assert.equal(made.join(' '), sentence, 'every word, in its order');
    for (const phrase of together) assert.ok(made.some((c) => c.includes(phrase)), `"${phrase}" stands together: ${seen}`);
    made.forEach((caption, i) => {
      const words = split(caption);
      const before = i ? split(made[i - 1]).at(-1) : '.';
      if (!/[,:.!?।]$/.test(before)) {
        assert.ok(!BACK.has(bare(words[0])), `none starts with a word that leans on the one before it: ${seen}`);
        assert.ok(!ON.has(bare(before)) || bare(before) === forced, `none ends with a word that leans on the next one: ${seen}`);
      }
      assert.ok(fits(caption), `inside its two lines: ${seen}`);
      assert.ok(words.length > 1 || i === 0 || /[.!?।]$/.test(before), `no word alone: ${seen}`);
    });
  });
}

test('two sentences never share a caption; only one that is over in half a second may take the next along', () => {
  assert.deepEqual(captions('Theek hai? Phir aage badho.'), ['Theek hai?', 'Phir aage badho.']);
  const quick = [['Haan.', 0, 0.25], ['Ye', 0.28, 0.5], ['sach', 0.5, 0.8], ['hai.', 0.8, 1.3]].map(([text, start, end]) => ({ text, start, end }));
  assert.deepEqual(breakWords(quick, LOOK).map(textOf), ['Haan. Ye sach hai.']);
  const calm = quick.map((w, i) => (i ? { ...w, start: w.start + 0.4, end: w.end + 0.4 } : { ...w, end: 0.6 }));
  assert.deepEqual(breakWords(calm, LOOK).map(textOf), ['Haan.', 'Ye sach hai.']);
});

test('a sentence that he wrote without a full stop still ends there', () => {
  const words = say('jhoothi tips di Aur 2 mahine tak').map((w, i) => (i === 2 ? { ...w, ends: true } : w));
  assert.deepEqual(breakWords(words, LOOK).map(textOf), ['jhoothi tips di', 'Aur 2 mahine tak']);
});

test('a pause does not move a break: the same words stand together whether the video keeps the pause or makes it shorter', () => {
  const said = say('Test mein clearly likha tha. Ye cheez to Anthropic ko 28 September ko pata chali. Aur phir?');
  const pauses = [0, 0.3, 0.79, 0.81, 2.5];
  for (const at of [4, 8, 10, 12]) {
    const made = pauses.map((pause) => breakWords(said.map((w, i) => (i > at ? { ...w, start: w.start + pause, end: w.end + pause } : w)), LOOK).map(textOf).join(' | '));
    assert.equal(new Set(made.slice(1)).size, 1, `a pause after word ${at + 1}: ${[...new Set(made)].join('  //  ')}`);
  }
});

test('his number of words: a small one keeps captions short where the sentence lets it, a large one lets them grow', () => {
  const text = 'Language models split text into small pieces called tokens and that matters for every limit you hit.';
  const words = (maxWords) => { const made = captions(text, { maxWords, width: (t) => t.length, room: 80 }); return split(text).length / made.length; };
  assert.ok(words(1) <= words(2) && words(2) <= words(5) && words(5) < words(9), [1, 2, 5, 9].map(words).join(' '));
});

test('a word wider than the lines stands alone and is not lost', () => {
  assert.deepEqual(captions('Ye supercalifragilisticexpialidocious-shabd bahut lamba hai.', { width: (t) => t.length, room: 24, lines: 1 }).join(' '), 'Ye supercalifragilisticexpialidocious-shabd bahut lamba hai.');
  assert.deepEqual(breakWords([], LOOK), []);
});

test('two lines are even, and the first does not end on a word that leans on the next', () => {
  const lines = (text) => evenLines(split(text).map((t) => ({ text: t })), LOOK).map(textOf);
  assert.deepEqual(lines('AI ne police ko'), ['AI ne police ko'], 'one line when it fits');
  assert.deepEqual(lines('ab problem kya hoti hai?'), ['ab problem', 'kya hoti hai?']);
  assert.deepEqual(lines('Anthropic ko 28 September ko'), ['Anthropic ko', '28 September ko']);
  assert.deepEqual(lines('personal data nahi daalna,'), ['personal data', 'nahi daalna,']);
  assert.deepEqual(lines('koi investigation hua nahi.'), ['koi investigation', 'hua nahi.'], 'a "no" that ends the sentence stays with its verb');
  assert.deepEqual(lines('you can read the whole answer'), ['you can read', 'the whole answer']);
  for (const text of SENTENCES.map(([s]) => s)) {
    for (const caption of captions(text)) {
      const made = lines(caption);
      assert.ok(made.length <= 2 && made.every((l) => width(l) <= ROOM), made.join(' / '));
      assert.equal(made.join(' '), caption);
      if (made.length === 2) assert.ok(!ON.has(bare(split(made[0]).at(-1))), made.join(' / '));
    }
  }
});

test('a word is measured once, however many captions are tried: the player works out a whole long video again after every cut', () => {
  const words = say(SENTENCES.map(([s]) => s).join(' '));
  let asked = 0;
  breakWords(words, { ...LOOK, width: (text) => { asked += 1; return width(text); } });
  assert.ok(asked <= words.length + 1, `${asked} texts measured for ${words.length} words`);
});

test('the lit word stays at least 0.12 s, never before the word before it has ended; words with room keep their time', () => {
  const words = [['Aur', 0, 0.3], ['wo', 0.3, 0.32], ['bhi', 0.32, 0.34], ['kal', 0.34, 0.7], ['aaya', 1.2, 1.5]].map(([text, start, end]) => ({ text, start, end }));
  const lit = litTimes(words);
  lit.forEach((w, i) => {
    const next = lit[i + 1];
    assert.ok((next ? next.start : w.end) - w.start >= 0.12 - 1e-9, `"${w.text}" is lit ${((next ? next.start : w.end) - w.start).toFixed(3)} s`);
    assert.ok(w.end >= w.start && (!next || next.start >= w.end - 1e-9), `"${w.text}" ends before the next one starts`);
  });
  assert.deepEqual([lit[0], lit[4]], [words[0], words[4]], 'the first and the last had room');
  assert.equal(litTimes(words.slice(3)).every((w, i) => w === words[i + 3]), true, 'the same words when nothing is too quick');
  const crowded = litTimes(Array.from({ length: 5 }, (_, i) => ({ text: 'x', start: 1 + i * 0.05, end: 1.05 + i * 0.05 })));
  assert.ok(crowded.every((w, i) => Math.abs(w.start - (1 + i * 0.05)) < 1e-6), 'no room for all: they share what there is');
});

test('the whole idea library: no caption holds the end of a sentence, and hardly one starts or ends on a word that leans on the other side of the break', () => {
  const texts = JSON.parse(fs.readFileSync(new URL('../config/idea-bank.json', import.meta.url), 'utf8')).ideas.flatMap((idea) => idea.scenes).map((scene) => scene.narration);
  const made = texts.map((text) => breakWords(say(text), LOOK));
  const all = made.flat();
  const share = (is) => made.flatMap((list) => list.filter((c, i) => is(c, list[i - 1]))).length / all.length;
  assert.ok(all.length > 400, String(all.length));
  assert.equal(share((c) => c.slice(0, -1).some((w) => /[^\d][.!?।]$/.test(w.text))), 0, 'a sentence end inside: 4 of 670 before');
  assert.ok(share((c, before) => before && !/[.!?।]$/.test(before.at(-1).text) && BACK.has(bare(c[0].text))) < 0.0116, 'starts with a leaning word: 5.8 % before');
  assert.ok(share((c) => ON.has(bare(c.at(-1).text)) && !/[.!?।]$/.test(c.at(-1).text)) < 0.0162, 'ends with one: 8.1 % before');
  assert.equal(share((c) => c.at(-1).end - c[0].start < 0.8 - 1e-6), 0, 'under 0.8 s: none before');
  assert.ok(share((c) => c.at(-1).end - c[0].start > 2.2 + 1e-6) < 0.035, 'over 2.2 s');
  assert.deepEqual(all.filter((c) => !fits(textOf(c))).map(textOf), [], 'each inside its two lines');
});
