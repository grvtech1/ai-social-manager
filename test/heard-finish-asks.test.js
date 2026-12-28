// A right word that only sounds like a name or a word he typed is asked, never changed (src/edit/heard-finish.js): made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishWords } from '../src/edit/heard-finish.js';
import { doubtsIn } from '../src/edit/heard-check.js';

const said = (text) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.35, end: i * 0.35 + 0.3 }));
const show = (words) => words.map((w) => w.text).join(' ');
const stays = (text, typed = '') => { const words = finishWords(said(text), { typed: [typed] }); assert.equal(show(words), text, typed); return words; };
/** The words stay, and the walk asks: [the words in doubt, what they may be]. */
const asked = (text, typed, wanted) => {
  const words = stays(text, typed);
  const found = doubtsIn(words, { typed: [typed] }).filter((d) => d.right).map((d) => [show(words.slice(d.firstWord, d.lastWord + 1)), d.right]);
  assert.deepEqual(found, wanted, text);
};

test('a common word of the title is only proposed for a word that sounds like it', () => {
  asked('hum Pune gaye the', 'Apne phone se video banao', [['Pune', 'apne']]);
  asked('kal Kiran ne mujhe bataya', 'Video edit kaise karna hai', [['Kiran', 'karna']]);
  asked('ye Bihar mein chalta hai', 'Ghar se bahar kaise nikle', [['Bihar', 'bahar']]);
  asked('aur Meera ne kaha', 'Mera pehla vlog', [['Meera', 'mera']]);
  asked('aur Tina ghar aayi', 'Teen tricks', [['Tina', 'teen']]);
  asked('usne jyoti tips di', 'AI ki jhoothi tips', [['jyoti', 'jhoothi']]);
  stays('aur Raju ne Sonia ko bulaya', 'Raja ka sona');
  stays('aur Sahil ne saal bhar kaam kiya', 'Sale mein kya le');
});

test('another name than the one in the title is asked; the same sound written another way is put right', () => {
  asked('aur Amita ne bola', 'Amit ka naya phone', [['Amita', 'Amit']]);
  asked('aur Deepika aur Deepak aaye', 'Deepak ki kahani', [['Deepika', 'Deepak']]);
  assert.equal(show(finishWords(said('aur jentrivo sasta hai'), { typed: ['Zentrivo ka sach'] })), 'aur Zentrivo sasta hai');
});

test('who is from a place, and a word that is a name with an ending, is not that name heard wrong', () => {
  for (const text of ['main german seekh raha hoon', 'Australian team ne match jeeta', 'Indonesian log ye khaate hain', 'Colombian coffee achhi hai', 'ek Argentinian player', 'ek Singaporean dost hai', 'ye Californian log',
    'telegraph ek purani cheez hai', 'ye Facebookiya gyaan', 'ek Googler ne bataya', 'ye Karachian dost']) stays(text);
  assert.deepEqual(doubtsIn(said('main german seekh raha hoon')), []);
  assert.equal(show(finishWords(said('wo Hydrabad gaya'))), 'wo Hyderabad gaya');
});

test('"unhon nahi bataya" is asked with both readings, a no never goes by itself', () => {
  for (const did of ['bataya', 'kiya', 'kaha', 'liya', 'bola']) {
    const words = stays(`unhon nahi ${did} ki paise lagenge`);
    assert.deepEqual(doubtsIn(words).map((d) => [d.firstWord, d.lastWord, d.why, d.rights]), [[0, 1, 'turns', ['unhone', 'unhone nahi']]], did);
  }
});
