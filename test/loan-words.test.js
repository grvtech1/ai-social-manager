// English words a Hindi-mode recogniser writes in Hindi letters come out spelled right (src/media/loan-words.js);
// a Hindi word stays exactly as it was; the second (English) listening and the doubtful words (src/cloud/asr-kaggle.js).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { romaniseText, romaniseToken } from '../src/media/romanise.js';
import { LOAN_COUNT, loanWord } from '../src/media/loan-words.js';
import { romanisedWords } from '../src/cloud/asr-kaggle.js';
import { parseTranscript } from '../src/media/transcript.js';

test('English words as heard in Hindi letters get their English spelling', () => {
  const heard = 'कंपनी सेटिंग चैटजीपीटी वीडियो मॉडल फ्री गूगल जेमिनी ओपन एआई एप्लीकेशन डाउनलोड स्क्रीन अकाउंट लैपटॉप क्लिक ट्रिक नवंबर यूज़ फोन इंस्टाग्राम सब्सक्राइब फाइल बैटरी डिलीट पासवर्ड वेबसाइट इमेज प्रॉम्प्ट टूल';
  assert.equal(romaniseText(heard), 'company setting ChatGPT video model free Google Gemini open AI application download screen account laptop click trick November use phone Instagram subscribe file battery delete password website image prompt tool');
  assert.ok(LOAN_COUNT >= 150, `${LOAN_COUNT} words in the list`);
});

test('dots of borrowed sounds and the two nasal signs make no difference; punctuation stays', () => {
  for (const word of ['फ़ोन', 'फ़ोन', 'फोन']) assert.equal(romaniseToken(word), 'phone');
  assert.equal(romaniseToken('कँपनी,'), 'company,');
  assert.equal(romaniseToken('"वीडियो"?'), '"video"?');
  assert.equal(romaniseToken('वीडियो।'), 'video');
  assert.equal(romaniseToken('WhatsApp'), 'WhatsApp');
});

// Recorded from the code before the list existed: these must never change.
const PLAIN_HINDI = 'कल:kal बस:bas पर:par लोग:log आम:aam मत:mat सो:so वन:van कार:kaar हार:haar सेव:sev शेर:sher लायक:laayak जब:jab कमरा:kamra कमल:kamal मन:man तन:tan दिन:din रात:raat पानी:paani खाना:khaana घर:ghar दरवाज़ा:darvaaza किताब:kitaab पसंद:pasand समझ:samajh दोस्त:dost भाई:bhai बहन:bahan माँ:maan समय:samay साल:saal महीना:maheena हफ्ता:haphta फूल:phool मेल:mel मोड़:mod पेड़:ped कान:kaan आँख:aankh हाथ:haath पैर:pair सिर:sir दिल:dil बात:baat अभी:abhi कभी:kabhi शायद:shaayad ज़रूर:zaroor';

test('50 plain Hindi words come out exactly as before', () => {
  const pairs = PLAIN_HINDI.split(' ').map((p) => p.split(':'));
  assert.equal(pairs.length, 50);
  assert.deepEqual(pairs.map(([w]) => [w, romaniseToken(w)]), pairs);
  assert.deepEqual(pairs.filter(([w]) => loanWord(w)), [], 'none of them is in the list');
  assert.equal(loanWord('मोड़'), null);
  assert.equal(loanWord('टेक'), null, 'a Hindi word too (to lean, a refrain)');
});

const at = (w, s, e, p = 0.9) => ({ w: ` ${w}`, s, e, p });
const heard = (hindi, english = []) => ({ hindi: { words: hindi }, english: { words: english } });
const textOf = (result) => romanisedWords(result).map((w) => w.text).join(' ');

test('the English listening spells a word no list has, when it was heard at the same moment and sounds alike', () => {
  assert.equal(textOf(heard([at('चैटबॉट', 1, 1.6)], [at('chatbot.', 1.05, 1.62)])), 'chatbot');
  assert.equal(textOf(heard([at('चैटबॉट,', 1, 1.6)], [at('Chatbot', 1.05, 1.62)])), 'Chatbot,', 'his punctuation stays');
  assert.equal(textOf(heard([at('चैटबॉट', 1, 1.6)], [at('chatbot', 1.4, 2.2)])), 'chaitbot', 'less than half the time shared');
  assert.equal(textOf(heard([at('चैटबॉट', 1, 1.6)], [at('website', 1, 1.6)])), 'chaitbot', 'another sound');
  assert.equal(textOf(heard([at('चैटबॉट', 1, 1.6)])), 'chaitbot');
  assert.equal(textOf(heard([at('क्लाउड', 2, 2.5)], [at('Claude', 2, 2.5)])), 'Claude', 'as often Claude as cloud: the English listening tells which');
});

test('a Hindi word is not taken for an English one', () => {
  const same = (hindi, english) => assert.equal(textOf(heard([at(hindi, 0, 0.5)], [at(english, 0, 0.5)])), romaniseToken(hindi), `${hindi} with ${english}`);
  same('कमरा', 'room');
  same('नाम', 'name'); // too short to tell by sound
  same('काम', 'come'); // in the Hindi list
  same('धमकी', 'domicile');
  same('झलक', 'jellyfish');
  same('भरती', 'bharti'); // भ is in no English word
  same('सकता', 'sakta');
});

test('a word the recogniser was not sure of is kept as doubtful; the saved transcript keeps that', () => {
  const words = romanisedWords(heard([at('वीडियो', 0, 0.5, 0.31), at('है', 0.5, 0.7, 0.5), { w: 'ok', s: 0.8, e: 1 }]));
  assert.deepEqual(words, [{ text: 'video', start: 0, end: 0.5, doubt: true }, { text: 'hai', start: 0.5, end: 0.7 }, { text: 'ok', start: 0.8, end: 1 }]);
  assert.deepEqual(parseTranscript({ source: 'test', words }, { duration: 2 }).words, words);
});
