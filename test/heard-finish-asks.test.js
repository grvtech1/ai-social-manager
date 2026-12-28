// A right word that only sounds like a name or a word he typed is asked, never changed (src/edit/heard-finish.js): made-up sentences.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishWords } from '../src/edit/heard-finish.js';
import { doubtsIn } from '../src/edit/heard-check.js';
import { recordingVideo } from './heard-words-helpers.js';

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
});

test('"unhon nahi bataya" is asked with both readings, a no never goes by itself', () => {
  for (const did of ['bataya', 'kiya', 'kaha', 'liya', 'bola']) {
    const words = stays(`unhon nahi ${did} ki paise lagenge`);
    assert.deepEqual(doubtsIn(words).map((d) => [d.firstWord, d.lastWord, d.why, d.rights]), [[0, 1, 'turns', ['unhone', 'unhone nahi']]], did);
  }
});

test('two numbers beside a mark stay two; a number torn at its commas is joined whole or not at all', () => {
  const becomes = (text, right) => assert.equal(show(finishWords(said(text))), right, text);
  for (const text of ['saal 2024 , 300 log aaye the', 'saal 2024 ,300 log aaye', 'in 2023 , 500 crore mile', 'kul 1 ,200 ,00 log']) stays(text);
  becomes('kul 1 ,200 ,000 rupaye', 'kul 1,200,000 rupaye');
  becomes('kul 1 ,00 ,000 rupaye', 'kul 1,00,000 rupaye');
  becomes('kul 1 ,00,000 rupaye', 'kul 1,00,000 rupaye');
  becomes('ye 4 .5 .1 version', 'ye 4.5.1 version');
  becomes('GPT 4 .5 aaya', 'GPT 4.5 aaya');
});

test('a mark that stands alone between two numbers is asked', () => {
  asked('step 1 , 100 rupaye do', '', [['1 , 100', '1,100']]);
  asked('GPT 4 . 5 log aaye', '', [['4 . 5', '4.5']]);
  asked('kul 1 , 200 , 000 rupaye', '', [['1 , 200 , 000', '1,200,000']]);
});

test('a number word before a month that is a word of its own is a date only with the rest of the date', () => {
  for (const text of ['teen march nikle dilli mein', 'das may fail kar gaye', 'saat may work', 'paanch march hue is saal']) stays(text);
  assert.equal(show(finishWords(said('main paanch mai tak rukunga'))), 'main 5 May tak rukunga');
});

test('a sound and a name in capitals are no chat spellings', () => {
  for (const text of ['hn bolo', 'TK ne kaha', 'NHI ka card']) stays(text);
});

test('in Edit a torn number, a name and a "nahi" are asked, and his answer stands in the script', () => {
  const v = recordingVideo(['ye kul 1 , 200 log chalate hain', 'aur Amita ne kaam kiya', 'phir unhon nahi bataya ki paise lagenge', 'dukaan ka hisaab ab seedha hai'], { title: 'Amit ka naya phone', finish: true });
  const { changed, checks } = v.list();
  assert.deepEqual([changed, checks.map((c) => c.offers.map((o) => o.words[1]))], [[], [['1,200'], ['Amit'], ['unhone', 'unhone nahi']]]);
  v.all(checks.map((c) => ({ type: 'caption.line', lineId: c.lineId, text: c.offers.at(-1).text })));
  assert.deepEqual(v.list().checks, []);
  const script = v.save().takePlan.lines.map((l) => l.text).join(' ');
  assert.match(script, /kul 1,200 log .* Amit ne .* unhone nahi bataya/);
});

test('a place that is only near what was heard is asked; who lives there is no place', () => {
  for (const text of ['main Hyderabadi biryani khata hoon', 'ek Ahmedabadi dost', 'wo Chandigarhi gaadi', 'ek Uttarakhandi gaana', 'ye Karnataki sangeet', 'ek Singapuri dost', 'ye Bangladesi cricket', 'hum Colombo gaye the',
    'wo Columbia University mein hai', 'ye Argentine team', 'ye Philippine sarkar', 'ek Melburnian dost', 'ye Amsterdammer log', 'ye Karnatak sangeet', 'aur Florita ne bola', 'ye Las Vegan food', 'wo Hydrabad gaya']) stays(text);
  asked('hum Colombo gaye the', '', [['Colombo', 'Colombia']]);
  asked('wo Hydrabad gaya', '', [['Hydrabad', 'Hyderabad']]);
  const becomes = (text, right) => assert.equal(show(finishWords(said(text))), right, text);
  becomes('mai phila de phia gaya', 'mai Philadelphia gaya');
  becomes('hum San Fransisco gaye', 'hum San Francisco gaye');
  becomes('aur Entropiq ne bola', 'aur Anthropic ne bola');
});
