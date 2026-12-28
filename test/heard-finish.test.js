// The heard words finished without any AI (src/edit/heard-finish.js) and the ones to check (src/edit/heard-check.js):
// made-up sentences, right and wrong ones, and the idea library, in which nothing may change.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { finishWords, pairMap } from '../src/edit/heard-finish.js';
import { changesIn, doubtKey, doubtsIn, soundsLikeOne } from '../src/edit/heard-check.js';
import { isCommon } from '../src/edit/common-words.js';
import { parseTranscript } from '../src/media/transcript.js';

const said = (text) => text.split(' ').map((t, i) => ({ text: t, start: i * 0.5, end: i * 0.5 + 0.25 }));
const show = (words) => words.map((w) => w.text).join(' ');
const finish = (text, given) => finishWords(said(text), given);
const becomes = (text, right, given) => assert.equal(show(finish(text, given)), right, text);
const stays = (text, given) => becomes(text, text, given);

test('torn numbers and hyphens are joined, and only those', () => {
  becomes('naya version 4 .5 aaya hai', 'naya version 4.5 aaya hai');
  becomes('iske 1 ,200 log dekh chuke hain', 'iske 1,200 log dekh chuke hain');
  becomes('ye chote -mote kaam karta hai', 'ye chote-mote kaam karta hai');
  stays('step 4 5 minute ka hai');
  stays('pehle 2, 3 log aaye');
});

test('a joined word takes the time from the first to the last and keeps what was heard', () => {
  const [, , w] = finish('naya version 4 .5 aaya');
  assert.deepEqual([w.text, w.start, w.end, w.was], ['4.5', 1, 1.75, '4 .5']);
});

test('a day and its month, however they were said', () => {
  becomes('ye 18 julai ko hua', 'ye 18 July ko hua');
  becomes('ye athaara julai ko hua', 'ye 18 July ko hua');
  becomes('28 saptamabar, yaad rakhna', '28 September, yaad rakhna');
  becomes('ek agast ko aana', '1 August ko aana');
  becomes('hum 5 mai ko milenge', 'hum 5 May ko milenge');
  stays('mai ghar par hoon');
  stays('ye mujhe do mai dekhta hoon');
  stays('GPT 4 mai ye naya hai');
  stays('sab log march karo');
  stays('do march karo');
  stays('mujhe bata do july mein aana');
  for (const text of ['bhej do julai tak', 'ye ek julai ki baat hai', 'usko bata do agast ko']) assert.doesNotMatch(finish(text).map((w) => w.text).join(' '), /\d/, text);
  stays('may be ye sahi hai');
  stays('ye 28 September ko hua');
  stays('ye 28 september ko hua');
});

test('names: one to four heard words become the name, and never the word beside them', () => {
  becomes('ye antropik ne banaya hai', 'ye Anthropic ne banaya hai');
  becomes('Entropiq apne cloud, Haiku ka test kar raha hai', 'Anthropic apne Claude Haiku ka test kar raha hai');
  becomes('mai phila de phia ki baat karta hoon', 'mai Philadelphia ki baat karta hoon');
  becomes('ye prplexity ka answer hai.', 'ye Perplexity ka answer hai.');
  becomes('Zentrivo naya hai aur jentrivo sasta hai', 'Zentrivo naya hai aur Zentrivo sasta hai', { typed: ['Zentrivo ka sach'] });
  stays('AI ne pulis ko bulaya');
  stays('mera data cloud par hai');
  stays('Anthropic apne Claude Haiku ka 4.5 ka test kar raha hai');
  stays('office mein sab log teams use karte hain');
  stays('ek plus point ye hai');
});

test('a word that sounds like a rare one he typed becomes that word, a common word is only proposed (heard-finish-asks)', () => {
  becomes('usne frobnick khola', 'usne frobnik khola', { typed: ['mera frobnik chalana'] });
  stays('usne jyoti tips di', { typed: ['AI ki jhoothi tips'] });
  stays('Pulis ko bulao', { typed: ['AI aur police'] });
  stays('usne jyoti tips di');
  stays('ye baat sahi hai', { typed: ['AI bots ka sach'] });
  stays('kal raat ko', { typed: ['Kala jadoo'] });
});

test('chat spellings become the usual ones, but never a word of its own', () => {
  becomes('ye tk nhi krta', 'ye tak nahi karta');
  becomes('Krna kya hai', 'Karna kya hai');
  stays('ye me or to sab log');
});

test('"unhon nahi bola" is "unhone bola"; any other "nahi" is only asked', () => {
  becomes('aur unhon nahi bola ki ruko', 'aur unhone bola ki ruko');
  stays('unhone nahi bola');
  stays('unhon nahi pata');
  const asked = 'AI nahi police ko tips di.';
  stays(asked);
  const doubts = (text) => doubtsIn(said(text)).filter((d) => d.why === 'turns');
  assert.deepEqual(doubts(asked).map((d) => [d.firstWord, d.right]), [[1, 'ne']]);
  for (const right of ['AI ne police ko nahi bola.', 'usne police ko nahi bola.', 'mujhe nahi pata ye kisne kiya.', 'AI police ko tips nahi di.', 'usko nahi karne ke liye bola tha.', 'maine nahi ye kaam kiya.', 'ye form submit nahi karna.']) assert.deepEqual(doubts(right), [], right);
});

test('words that sound alike but are right stay', () => {
  for (const text of ['mai bat karta hoon', 'tab do log aaye', 'bat aur ball lao', 'wo ghar gaya tha', 'usme aage dena waha', 'ye sab cheezein kaam ki hain', 'cloud storage mehnga hai', 'main main baat batata hoon', 'aaj kal sab AI use karte hain']) {
    stays(text, { typed: ['Tips jo kaam ki hain'] });
    assert.deepEqual(doubtsIn(said(text)), [], text);
  }
});

test('his own pairs come first; the same heard word corrected in two ways is asked', () => {
  const pairs = [{ heard: 'zentriva', right: 'Zentrivo' }, { heard: 'partner cj', right: 'personal cheez' }];
  becomes('ye zentriva, partner cj hai', 'ye Zentrivo, personal cheez hai', { pairs });
  const two = [{ heard: 'garbo', right: 'Garvo' }, { heard: 'garbo', right: 'Karbo' }];
  assert.equal(pairMap(two).size, 0);
  stays('ye garbo hai', { pairs: two });
  assert.deepEqual(doubtsIn(said('ye garbo hai'), { two: new Map([['garbo', ['Karbo', 'Garvo']]]) }).map((d) => [d.why, d.right]), [['two', 'Karbo']]);
});

test('what he put back stays as heard, and finishing twice changes nothing more', () => {
  stays('ye antropik ne banaya', { kept: ['antropik'] });
  const once = finish('Entropiq ne 18 julai ko tk 4 .5 banaya');
  assert.deepEqual(finishWords(once), once);
});

test('what nobody understood, and the times, are left alone', () => {
  const words = [{ text: '4', start: 0, end: 0.2 }, { text: '(not understood)', start: 0.3, end: 2, unheard: true }, { text: '.5', start: 2.1, end: 2.3 }];
  assert.deepEqual(finishWords(words), words);
  const far = [{ text: '4', start: 0, end: 0.2 }, { text: '.5', start: 3, end: 3.3 }];
  assert.deepEqual(finishWords(far), far);
  const words2 = finish('ye phila de phia hai 18 julai ko');
  assert.ok(words2.every((w, i) => w.end >= w.start && (!i || w.start >= words2[i - 1].start)));
  assert.equal(parseTranscript({ source: 'x', method: 'asr', words: words2 }, { duration: 99 }).words.find((w) => w.text === 'July').was, 'julai');
});

test('the changes are told once each', () => {
  assert.deepEqual(changesIn(finish('Entropiq ne klaud haikoo banaya phila de phia mein')).map((c) => [c.heard, c.now]), [['Entropiq', 'Anthropic'], ['klaud haikoo', 'Claude Haiku'], ['phila de phia', 'Philadelphia']]);
});

test('to check: a word in no list, with its one common word when there is one', () => {
  assert.deepEqual(doubtsIn(said('wo kya garta hai aur zorpal kya hai')).map((d) => [d.firstWord, d.right ?? null]), [[2, 'karta'], [5, null]]);
  assert.equal(soundsLikeOne('khabhi'), 'kabhi');
  assert.deepEqual(doubtsIn(said('wo 2 main tak chala')).map((d) => d.right), ['mahine']);
  const words = said('AI nahi police ko tips di.');
  const [doubt] = doubtsIn(words);
  assert.deepEqual(doubtsIn(words, { fine: new Set([doubtKey(words, doubt)]) }), []);
  assert.deepEqual(doubtsIn(said('garta hai'), { fine: new Set(['garta']) }), []);
  assert.deepEqual(doubtsIn(said('Zentrivo hai'), { typed: ['Zentrivo ka sach'] }), []);
});

test('the idea library and the scripts in the repository: nothing changes', () => {
  const texts = [];
  const walk = (v) => { if (typeof v === 'string') texts.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(JSON.parse(fs.readFileSync(new URL('../config/idea-bank.json', import.meta.url), 'utf8')).ideas);
  const narrations = (v) => { if (Array.isArray(v)) v.forEach(narrations); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k === 'narration') texts.push(x); else narrations(x); };
  for (const f of ['edit-104', 'edit-diff-package', 'php2shell-script', 'v5-script-looks']) narrations(JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}.json`, import.meta.url), 'utf8')));
  assert.ok(texts.length > 500);
  const words = texts.flatMap((t) => t.split(/\s+/).filter(Boolean));
  const typed = ['Claude ki naya tarkeeb', 'AI ki jhoothi tips'];
  const changed = texts.flatMap((t) => changesIn(finishWords(said(t.trim()), { typed })));
  assert.deepEqual(changed, []);
  const unknown = words.filter((w) => /^[a-z]{4,}$/.test(w) && !isCommon(w)).length;
  assert.ok(unknown / words.length < 0.02, `${unknown} of ${words.length} words of the library are in no list`);
});
