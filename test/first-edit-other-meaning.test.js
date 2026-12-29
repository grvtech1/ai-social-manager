// Two sentences of nearly the same words that mean something else: by the rules alone none leaves (it stays or is asked), in either order, in one take or
// two, in both scripts; and an answer of the model that calls one a repeat or a slip only asks where the words are not all there. Made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEdit } from '../src/edit/first-edit.js';
import { take } from './first-edit-helpers.js';

const OTHERS = ['Billi chhat par so rahi thi', 'Nadi ka kinara subah khaali tha', 'Aloo ki tokri rasoi mein rakhi hai', 'Bachche patang lekar maidan pahunche', 'Purani ghadi deewar se gir padi'];
// [the sentence with | between the two readings of one place]
const PAIRS = [
  'Is app se meri dukaan ka kaam bahut bigad|sudhar gaya', 'Mere bhai log is kaam se bahut khush|pareshan hue', 'Logon ne mujhse bahut saare sawaal|jawaab bheje dosto',
  'Aaj|Kal meri dukaan par kaam hoga dosto', 'Maine|Usne dukaan ka darwaza khud kholkar dekha', 'Mere dost ne ghar|dukaan mein bijli ka kaam karwaya',
  'Mere dost ne mujhe dukaan ka rasta bataya|banaya', 'Mera|Tumhara dost dukaan ka kaam khud karta hai', 'Mere ghar mein paani|bijli ka kaam ho raha hai',
  'Mere bhai ne dukaan ka hisaab khud likha|sikha', 'Mere dost ki dukaan yahan|wahan band rehti hai', 'Meri dukaan par bahut saara kaam tha|hoga',
  'Dukaan wale ko paise khud dena chahiye|dete the', 'Mere dost ki dukaan subah band hai|thi', 'Meri dukaan ka darwaza dost ne khola|kholega', 'Meri dukaan ka darwaza khud kholo|khola dosto',
  'Mere dost ne dukaan ka naam padha|pada dosto', 'Iska|Uska kaam meri dukaan se bahut accha hai', 'Hum|Aap dukaan ka saara kaam khud karte hain', 'Ek|Do dost meri dukaan par kaam karte hain',
  'Mere dost ne dukaan ka kaam mila|milaya dosto', 'Dukaan ka kaam log khud samajhte|samajhna hain dosto', 'Main|Wo dukaan mein apna kaam khud karta hai',
  'मेरी दुकान का सारा काम बहुत बिगड़|सुधर गया', 'मैंने|उसने दुकान का दरवाज़ा खुद खोलकर देखा', 'मेरी दुकान पर बहुत सारा काम था|होगा', 'मेरे दोस्त ने मुझे दुकान का रास्ता बताया|बनाया', 'आज|कल मेरी दुकान पर काम होगा दोस्तो', 'मेरे दोस्त ने दुकान का नाम पढ़ा|पड़ा दोस्तो',
];
// Apart by one small word, one letter, a mark, or the order: no list of words can hold them all, so only the very same words leave by rules.
const NEAR = [
  'Maine dost se|ko paisa ghar par maanga', 'Bachcha chhat se|par gir pada kal', 'Paisa kitaab mein|par rakha hai bhai', 'Is dukaan mein bahut kam|kaam hota hai dosto', 'Aapne|Apne dukaan ka kaam khud dekha tha',
  'Mera bhai school mein padhta|padhata hai', 'Dukaan ka khana roz banta|banata hai bhai', 'Meri baat dhyaan se suno|sunao dosto', 'Yeh kaam dukaan par seekho|sikhao dosto', 'Dukaan ka kaam khud karoge|karega dost',
  'Dukaan par purane dost mila|mile kal', 'Mere dost ka beta|beti dukaan par hai', 'Ek ladka|ladki dukaan par aaya tha', 'Dukaan ka kaam aaj chalta hai?|hai.', 'Dukaan ka kaam aaj chalta hai?|hai',
  'Mera work|worker dukaan par late aaya', 'Meri shop aaj close|closed rahegi dosto', 'Dukaan ka darwaza khula|khola tha kal', 'Mere bhai ne gaadi khareedi|khareeda thi', 'Woh dukaan tak|se paidal gaya tha',
  'Mera order|orders dukaan par aaya', 'Yes|Haan bank mein paisa rakha hai', 'Dukaan mein paani tha|thi kal', 'Maine usko|usse paisa liya tha', 'Dukaan ka bill 10|10% kam hua dosto', "Kal we're|were open till nine",
  'Dost ne mujhe bhi|hi bulaya tha kal', 'Meri shop is|was open every day', 'The shop opens before|after the lunch break', 'I can|could fix this tap myself', 'Main|Mein dukaan ka hisaab rakhta tha',
  'मैंने दोस्त से|को पैसा घर पर माँगा', 'मेरे दोस्त का बेटा|बेटी दुकान पर है', 'एक लड़का|लड़की दुकान पर बैठा था', 'इस दुकान में बहुत कम|काम होता है दोस्तो', 'दुकान पर मोती|मोटी चीज़ रखी है', 'बच्चा छत से|पर गिर पड़ा था',
];
// The same with a word more, or the words in another place.
const APART = [
  ['Bhai ne dost ko paisa ghar par diya', 'Bhai ko dost ne paisa ghar par diya'], ['Dukaan ka kaam aaj khatam hoga', 'Agar dukaan ka kaam aaj khatam hoga'], ['Mere ghar ka nal theek hai', 'Mere ghar ka nal'],
  ['Bank mein paisa rakha hai mera', 'Yes bank mein paisa rakha hai mera'], ['Bolo usko dukaan par aaye', 'Haan bolo usko dukaan par aaye'], ['Button dabao aur dukaan kholo', 'Ok button dabao aur dukaan kholo'],
  ['Kal dukaan sirf dost ne kholi', 'Kal sirf dukaan dost ne kholi'], ['Dukaan mein sab saaf hai', 'Dukaan mein sab saaf hai kya'], ['Dukaan mein sab saaf hai', 'Dukaan mein sab saaf nahi hai'], ['Mera bhai dukaan jaata hai', 'Mera bhai bhi dukaan jaata hai'],
  // with a "not" in it, the comma says what is not
  ['Roko mat, jaane do usko', 'Roko, mat jaane do usko'], ['No, more people came to the shop', 'No more people came to the shop'], ['Nahi, dukaan band karni hai aaj', 'Nahi dukaan band karni hai aaj'],
  ["Don't, stop the water now", "Don't stop the water now"], ['रोको मत, जाने दो उसको', 'रोको, मत जाने दो उसको'], ['नहीं, दुकान बंद करनी है आज', 'नहीं दुकान बंद करनी है आज'], ['Maine FIR likhi thi thane mein', 'Maine phir likhi thi thane mein'],
  ['भाई ने दोस्त को पैसा दिया था', 'भाई को दोस्त ने पैसा दिया था'], ['दुकान का काम आज खत्म होगा', 'अगर दुकान का काम आज खत्म होगा'],
];
// "a b|c d d2" -> ["a b d d2", "a c d d2"]; "dena chahiye|dete the" changes two words each.
const TWO = new Map([['Dukaan wale ko paise khud dena chahiye|dete the', ['Dukaan wale ko paise khud dena chahiye', 'Dukaan wale ko paise khud dete the']]]);
const readings = (row) => (Array.isArray(row) ? row : TWO.get(row) ?? [0, 1].map((n) => row.split(' ').map((w) => (w.includes('|') ? w.split('|')[n] : w)).join(' ')));
/** The states of the two sentences, told in two takes, or in one after another. */
const statesOf = (first, second, { one = false, said = null } = {}) => {
  const takes = one ? [take('a', [first, second, ...OTHERS])] : [take('a', [first]), take('b', [second, ...OTHERS])];
  const answer = said && Array.from({ length: 2 + OTHERS.length }, (_, i) => said[i] ?? { use: true, reason: null, sameAs: null });
  return firstEdit({ takes, answer }).lines.slice(0, 2).map((l) => l.state);
};

for (const row of [...PAIRS, ...NEAR, ...APART]) {
  test(`none leaves by rules: ${row}`, () => {
    const [x, y] = readings(row);
    for (const [first, second] of [[x, y], [y, x]]) {
      for (const one of [false, true]) {
        const states = statesOf(first, second, { one });
        assert.ok(!states.includes('out') && states.includes('in'), `${first}${one ? ' (one take)' : ''}: ${states}`);
      }
    }
  });
}

for (const row of PAIRS) {
  test(`the model's word alone does not let it leave: ${row}`, () => {
    const [x, y] = readings(row);
    for (const [first, second] of [[x, y], [y, x]]) {
      for (const reason of ['repeat', 'slip']) assert.deepEqual(statesOf(first, second, { said: [{ use: false, reason, sameAs: 1 }] }), ['ask', 'in'], `${reason}: ${first}`);
    }
  });
}

test('two sentences with a different "not" each mean something else: neither leaves, in either order, with or without the model', () => {
  const pairs = [
    ['Dukaan ka darwaza band karo naa dosto', 'Dukaan ka darwaza band mat karo dosto'], ['Yeh app dukaan ke kaam ka hai naa', 'Yeh app dukaan ke kaam ka nahi hai'],
    ["You mustn't close the shop on Sunday", "You needn't close the shop on Sunday"], ["I wouldn't close the shop on Sunday", "I couldn't close the shop on Sunday"],
    ["We hadn't closed the shop on Sunday", "We haven't closed the shop on Sunday"], ["We shan't close the shop on Sunday", "We mightn't close the shop on Sunday"],
    ['Maine dukaan ka darwaza band kiya', 'Maine dukaan ka darwaza band naa kiya'],
  ];
  for (const [a, b] of pairs) {
    for (const [first, second] of [[a, b], [b, a]]) {
      for (const one of [false, true]) {
        for (const said of [null, [{ use: false, reason: 'repeat', sameAs: 1 }], [{ use: false, reason: 'slip', sameAs: 1 }]]) {
          assert.ok(!statesOf(first, second, { one, said }).includes('out'), `${first} / ${second} / ${one} / ${said?.[0].reason}`);
        }
      }
    }
  }
});

test('a "not" of any spelling is another meaning: the model\'s word does not let the line without it leave', () => {
  for (const no of ["wouldn't", 'hadn’t', "ain't", "mustn't", "needn't", "mightn't", "shan't"]) {
    assert.deepEqual(statesOf('We close the shop on Sunday', `We ${no} close the shop on Sunday`, { said: [{ use: false, reason: 'repeat', sameAs: 1 }] }), ['ask', 'in'], no);
  }
  assert.deepEqual(statesOf('Maine dukaan ka darwaza band kiya', 'Maine dukaan ka darwaza band naa kiya', { said: [{ use: false, reason: 'repeat', sameAs: 1 }] }), ['ask', 'in']);
});

test('the same words again leave by rules, whatever the case, the marks, a filler set apart and the known spellings', () => {
  for (const [first, second] of [
    ['Maine dukaan ka darwaza khud kholkar dekha', 'maine dukaan ka darwaza, khud kholkar dekha.'], ['Meri dukan par bahut kaam tha', 'Meri dukaan par bohot kaam tha'],
    ['Haan, maine dukaan ka darwaza dekha', 'Maine dukaan ka hmm darwaza dekha'], ['Mere dost dukaan par aate hai', 'Mere dost dukaan par aate hain'],
    ['मेरी दुकान पर ज़्यादा काम था', 'मेरी दुकान पर ज्यादा काम था।'], ['The shop opens after the lunch break', 'the shop opens after the lunch break'],
  ]) for (const one of [false, true]) assert.deepEqual(statesOf(first, second, { one }), ['out', 'in'], first);
});

test('a sentence with a "not" and the same commas is said again, and without a "not" the commas do not count', () => {
  assert.deepEqual(statesOf('Roko mat, jaane do usko abhi', 'roko mat, jaane do usko abhi'), ['out', 'in']);
  assert.deepEqual(statesOf('Roko usko, jaane do abhi yahan', 'Roko, usko jaane do abhi yahan'), ['out', 'in']);
});

test('nothing is asked without a line to compare it with: "Yes okay." said twice', () => {
  for (const talk of [['Yes okay', 'Kya yeh nal tapakta hai?', 'Yes okay', ...OTHERS], ['Kya yeh nal tapakta hai?', 'Yes okay', 'Yes okay', ...OTHERS], ['Kya yeh nal tapakta hai?', 'Yes okay', 'Billi so gayi', 'Yes okay', ...OTHERS]]) {
    const { lines } = firstEdit({ takes: [take('a', talk)] });
    for (const l of lines) if (l.state === 'ask') assert.equal(lines[l.like]?.state, 'in', `${talk.slice(0, 4)}: ${l.text}`);
  }
});

test('"hai" for "hain" is the same only when nothing else differs', () => {
  assert.ok(!statesOf('Mere dost aate hai aur dukaan dekhte hai', 'Mere dost aate hain aur dukaan dekhte hain').includes('out'));
});

test('a start he broke off leaves by rules when the next line of the take begins with exactly its words', () => {
  assert.deepEqual(statesOf('Maine dukaan ka…', 'Maine dukaan ka darwaza khud kholkar dekha', { one: true }), ['out', 'in']);
  assert.ok(!statesOf('Maine dukaan ka…', 'Maine dukaan ka darwaza khud kholkar dekha').includes('out'), 'in another take');
  assert.ok(!statesOf('Maine dukaan ko…', 'Maine dukaan ka darwaza khud kholkar dekha', { one: true }).includes('out'), 'another word');
  assert.ok(!statesOf('Maine dukaan kholi.', 'Maine dukaan kholi thi', { one: true }).includes('out'), 'a whole sentence');
  assert.ok(!statesOf('Maine dukaan kholi…', 'Maine dukaan kholi nahi', { one: true }).includes('out'), 'a "not" after it');
});

test('what is only nearly said again is asked, with or without an answer of the model, and the later one stays', () => {
  assert.deepEqual(statesOf('Maine dukaan ka darwaza khud kholkar dekha', 'Aur phir maine dukaan ka darwaza khud kholkar dekha'), ['ask', 'in']);
  const { lines, answered } = firstEdit({ takes: [take('a', ['Aaj meri dukaan par kaam hoga dosto']), take('b', ['Kal meri dukaan par kaam hoga dosto', ...OTHERS])] });
  assert.equal(answered, false);
  assert.deepEqual([lines[0].state, lines[0].why, lines[0].like], ['ask', 'again', 1]);
  assert.deepEqual(statesOf('Maine dukaan ka darwaza khud kholkar dekha', 'Aur phir maine dukan ka darwaaza khud kholkar dekha', { said: [{ use: false, reason: 'repeat', sameAs: 1 }] }), ['out', 'in'], 'the model says so too');
});

test('of a fuller telling and one after it that says only a part, he is asked about the part', () => {
  assert.deepEqual(statesOf('Aaj maine dukaan ka darwaza khud kholkar dekha', 'Maine dukaan ka darwaza khud kholkar dekha'), ['in', 'ask']);
});

test('the very same words told three times beside a near one: whatever is out is said by a line that stays', () => {
  const same = 'Maine dukaan ka darwaza khud kholkar dekha';
  const { lines } = firstEdit({ takes: [take('a', [same, same, 'Aur phir maine dukaan ka darwaza khud kholkar dekha', ...OTHERS])] });
  assert.deepEqual(lines.slice(0, 3).map((l) => l.state), ['ask', 'ask', 'in']);
});
