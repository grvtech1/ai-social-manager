// Which words at the start are a greeting (src/content/opening-lead.js): many ways to begin, in Roman letters, in Hindi letters and in English,
// and sentences that start with the same words and are not a greeting. Made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { leadOf } from '../src/content/opening-lead.js';

/** The words at the start that are a greeting, as they stand in the sentence; '' when it does not start with one. */
const greeting = (text) => { const words = text.split(' '); return words.slice(0, leadOf(words)?.greeting ?? 0).join(' '); };
const rows = (list) => { for (const [start, rest] of list) assert.equal(greeting(`${start} ${rest}`.trim()), start, `${start} | ${rest}`); };

test('greetings in Roman letters', () => {
  rows([
    ['Namaste doston,', 'aaj printer theek karenge'], ['Namaste dosto', 'printer kharab hai'], ['Namaskar dosto,', 'ek baat batani hai'],
    ['Hello dosto,', 'aaj ka kaam dekho'], ['Hello guys', 'printer phir se atak gaya'], ['Hey guys', 'what is new in the shop'], ['Hi friends,', 'meri dukaan ka haal dekho'],
    ['So guys,', 'ek naya tool aaya'], ['Toh guys,', 'ek problem thi'], ['So hello guys,', 'ek problem thi'], ['Okay guys,', 'shuru karte hain'], ['Guys,', 'ek problem thi'],
    ['Good morning everyone,', 'aaj ka kaam'], ['Good morning sabko,', 'aaj ka kaam'], ['Good evening,', 'dukaan band hone wali hai'],
    ['Ram ram dosto,', 'aaj ka kaam'], ['Ram Ram ji,', 'dukaan khul gayi'], ['Sat sri akal ji,', 'aaj ka kaam'], ['Aadab dosto', 'aaj ka kaam'],
    ['Jai shri ram dosto,', 'aaj ka kaam'], ['Radhe radhe,', 'aaj ka kaam'], ['Assalamualaikum dosto,', 'aaj ka kaam'],
    ['Kaise ho aap sab?', 'printer ka haal dekho'], ['Aap kaise ho?', 'printer ka haal dekho'], ['Namaste dosto, kaise ho?', 'aaj ek kaam ki baat'],
    ['Aap sabka swagat hai mere channel par,', 'aaj ek baat'], ['Namaste, sabko', ''], ['Hello', ''],
    ['Namaste ji', 'meri dukaan khul gayi'], ['नमस्ते जी', 'मेरी दुकान खुल गई'],
  ]);
});

test('greetings in Hindi letters', () => {
  rows([
    ['हेलो दोस्तों,', 'आज का काम देखो'], ['हाय गाइज़,', 'आज का काम देखो'], ['हेलो गाइस', 'आज का काम'], ['नमस्कार दोस्तों,', 'आज का काम'],
    ['नमस्ते एवरीवन,', 'आज का काम'], ['नमस्ते फ्रेंड्स,', 'आज का काम'], ['आप सभी का स्वागत है,', 'आज का काम देखो'], ['स्वागत है आपका मेरे चैनल पर,', 'आज का काम'],
    ['कैसे हो आप सब?', 'आज का काम देखो'], ['राम राम दोस्तों,', 'आज का काम'], ['आदाब दोस्तों', 'आज का काम'],
  ]);
});

test('a sentence that only starts like a greeting keeps every word', () => {
  for (const text of [
    'Doston ke saath share karna mat bhoolo', 'Dosto ko yeh tool bahut pasand aaya', 'दोस्तों के साथ घूमने गए थे हम', 'Namaste karna bhi ek kala hai', 'Namaskar karke grahak ko bithao',
    'Salaam karne ka tarika badal gaya', 'Good morning routine ke liye yeh tool', 'Good morning message se grahak aate hain', 'Welcome to Raju Electronics ka naya board',
    'Hello to all the shop owners here', 'Hello kitty wala cover das minute mein', 'Hello bolne se pehle grahak chala gaya', 'Hi-tech printer sirf do hazaar ka', 'Friends ke saath dukaan kholi thi', 'Hello friends ke saath dukaan kholi thi',
    'Guys ye dekho kya hua', 'So friends ke saath kya hua', 'Kaise ho sakta hai ye', 'Kaise hain aapke printer ab', 'Kya haal kar diya printer ka', 'Ram ram karte karte din nikal gaya',
    'So jao printer raat bhar chalega', 'Hey Google ko bolo light band karo', 'Sabko pata hai printer atakta hai', 'Dost ne bataya ek naya tarika', 'Radhe radhe bolne wale dukaandar',
  ]) {
    assert.equal(greeting(text), '', text);
    assert.equal(leadOf(text.split(' ')), null, `${text}: nothing for "Straight in" either`);
  }
});

test('a pause mark settles it: the greeting is said, and then the sentence', () => {
  rows([['Dosto,', 'kar lo yeh kaam aaj'], ['Namaste,', 'se shuru karte hain'], ['Good morning,', 'routine badal gayi']]);
});

test('an announcement after the greeting is not part of it; one without a greeting has none', () => {
  rows([['Namaste dosto,', 'aaj ki video mein hisaab dekhenge'], ['Hello guys', 'in this video I will show you the printer'], ['Namaste dosto, toh', 'printer kharab hai']]);
  assert.equal(greeting('Namaste dosto, toh aaj main aapko bataunga ki printer kaise chalta hai'), 'Namaste dosto,');
  for (const text of ['Aaj ki video mein main aapko dikhaunga ki printer kaise chalta hai', 'In this video I will show you my printer']) {
    assert.deepEqual([leadOf(text.split(' ')).kind, greeting(text)], ['announcement', ''], text);
  }
  // "Straight in" takes both, as before
  assert.equal(leadOf('Namaste dosto, aaj ki video mein hisaab dekhenge'.split(' ')).words, 6);
});
