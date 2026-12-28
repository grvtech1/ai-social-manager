// What a correction teaches the next recordings, and what it must not (src/content/word-fixes.js, caption-truth.js): made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishWords } from '../src/edit/heard-finish.js';
import { finished } from '../src/content/heard-words.js';
import { learnWords, removePair, wordPairs } from '../src/content/word-fixes.js';
import { recordingVideo } from './heard-words-helpers.js';

const MORE = ['dukaan ka hisaab ab seedha hai', 'agle hafte phir milenge dosto', 'grahak ko paisa wapas turant milta hai'];
const wordsAt = (text) => text.split(' ').map((t, i) => ({ text: t, start: i / 2, end: i / 2 + 0.4 }));
const pairsOf = (db) => wordPairs(db).map((p) => [p.heard, p.right]);
const hear = (v, text) => finished(v.db, { content_id: v.contentId }, { method: 'asr', words: wordsAt(text) }, null).transcript.words.map((w) => w.text).join(' ');

test('one name for another is right in this video and never learned', () => {
  for (const [heard, right] of [['Ramesh', 'Rakesh'], ['Kavita', 'Savita'], ['Riya', 'raha'], ['Grok', 'Groq'], ['Meera', 'mera']]) {
    const v = recordingVideo([`kal ${heard} ne mujhe phone kiya`, ...MORE]);
    v.say(`kal ${heard}`, `kal ${right} ne mujhe phone kiya.`);
    v.save();
    assert.deepEqual(pairsOf(v.db), [], `${heard} > ${right}`);
  }
});

test('a name heard with its own sound is still learned, and so is a word that is no name', () => {
  const v = recordingVideo(['kal nimbora ne mujhe phone kiya', ...MORE]);
  v.say('kal nimbora', 'kal Nimbura ne mujhe phone kiya.');
  v.save();
  assert.deepEqual(pairsOf(v.db), [['nimbora', 'Nimbura']]);
});

test('what he typed for this video wins over a pair of another one', () => {
  const pairs = [{ heard: 'nimbora', right: 'Nimbura' }];
  const show = (typed) => finishWords(wordsAt('ye nimbora hai'), { typed: [typed], pairs }).map((w) => w.text).join(' ');
  assert.equal(show('kuch aur'), 'ye Nimbura hai');
  assert.equal(show('Nimbora ki kahani'), 'ye nimbora hai');
  assert.equal(show('Nimborah ki kahani'), 'ye Nimborah hai');
});

test('a word of a pair that he puts back is not changed in the next recording either', () => {
  const v = recordingVideo(MORE);
  learnWords(v.db, 'an-older-video', { pairs: [{ heard: 'nimbora', right: 'Nimbura' }] });
  assert.equal(hear(v, 'ye nimbora hai'), 'ye Nimbura hai');
  learnWords(v.db, 'another-video', { back: ['nimbora,'] });
  assert.deepEqual(pairsOf(v.db), []);
  assert.equal(hear(v, 'ye nimbora hai'), 'ye nimbora hai');
});

test('a name that differs only in its vowels is remembered as a question, a name the app knows as a change', () => {
  const v = recordingVideo(MORE);
  const teach = (heard, right) => learnWords(v.db, 'an-older-video', { pairs: [{ heard, right }] });
  for (const [heard, right] of [['Rita', 'Ritu'], ['Roshan', 'Roshni'], ['Sunil', 'Sonal'], ['Veena', 'Vani'], ['Anil', 'Anila'], ['Amit', 'Amita']]) {
    teach(heard, right);
    const { words } = finished(v.db, { content_id: v.contentId }, { method: 'asr', words: wordsAt(`kal ${heard} aayi thi`) }, null).transcript;
    assert.deepEqual([words[1].text, words[1].maybe], [heard, right]);
  }
  teach('Entropiq', 'Anthropic');
  teach('Zentari', 'Zentary');
  assert.deepEqual(wordPairs(v.db).filter((p) => !p.ask).map((p) => p.right), ['Anthropic', 'Zentary']);
  learnWords(v.db, 'another-video', { back: ['rita'] });
  assert.ok(!wordPairs(v.db).some((p) => p.heard === 'rita'));
  removePair(v.db, wordPairs(v.db)[0].id);
  assert.ok(!wordPairs(v.db).some((p) => p.heard === 'roshan'));
});
