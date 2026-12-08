// What the first real-AI try of the Riso button got wrong (8 Dec 2026): labels cut out of the middle of a phrase, and drawings of something else.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineOf } from './riso-from-content.helpers.js';

const { shotPlan, screenWords } = await import('../src/riso/from-content/shots.js');
const { hangs } = await import('../src/riso/from-content/phrases.js');
const { drawingsFor, meaningOf } = await import('../src/riso/from-content/drawings.js');
const { makeCard } = await import('../src/riso/from-content/card.js');

const ALL = ['exam', 'book', 'search', 'web', 'chat', 'costume', 'equal', 'tip', 'punch', 'timer', 'resume', 'context', 'oldai', 'made'];

test('hangs: words that stop on, or start with, a joining word do not stand alone', () => {
  for (const t of ['End mein bataunga kaunse', 'Tera best language wohi', 'kaunse sawal pe', 'ka tarika batao', 'sa language jeeta', 'Hinglish sabse', 'mein']) assert.equal(hangs(t), true, t);
  for (const t of ['sahi jawab mila?', 'Ab compare karo', 'Koi fark nahi', 'Tera best language', '80C', 'log pareshan the', 'Plan A', 'ho sakta hai']) assert.equal(hangs(t), false, t);
});

test('screenWords: never across a colon; across a comma only to the end of that part', () => {
  const line = 'Ek hi chatbot, nayi chat, pehle English: sahi jawab mila?';
  assert.equal(screenWords(line, 'English: sahi jawab'), null);
  assert.equal(screenWords(line, 'chatbot, nayi'), null, 'stops in the middle of a part');
  assert.equal(screenWords(line, 'chatbot, nayi chat'), 'chatbot, nayi chat');
  assert.equal(screenWords(line, 'sahi jawab'), 'sahi jawab');
});

test('screenWords: words that lose their "not" are refused', () => {
  assert.equal(screenWords('Ye trick ab kaam nahi karti.', 'trick ab kaam'), null);
  assert.equal(screenWords('Ye trick ab kaam bilkul nahi karti.', 'ab kaam'), null);
  assert.equal(screenWords('Expert mat bano.', 'bano'), null);
  assert.equal(screenWords('Ye trick ab kaam nahi karti.', 'kaam nahi karti'), 'kaam nahi karti');
  assert.equal(screenWords('Isse fayda nahi, test karo.', 'test karo'), 'test karo', 'a comma parts them');
});

test('shotPlan: a long line with no comma is not cut inside a phrase', () => {
  const cut = (text) => shotPlan(timelineOf([text, 'Comment mein batao.']))[1].cut;
  assert.equal(cut('End mein bataunga kaunse sawal pe kaun sa language jeeta.'), '^kaun$');
  assert.equal(cut('Tera best language wohi hai jo tujhe clear sahi jawab de.'), '^jo$');
});

test('drawingsFor: a drawing about one subject is offered only to a script about it', () => {
  const plain = drawingsFor(ALL, 'Same prompt, English Hindi Hinglish, teen jawab.');
  for (const kind of ['resume', 'made', 'tip', 'punch', 'costume', 'oldai']) assert.ok(!plain.includes(kind), kind);
  for (const kind of ['exam', 'book', 'search', 'web', 'chat', 'equal', 'timer', 'context']) assert.ok(plain.includes(kind), kind);
  assert.ok(drawingsFor(ALL, 'Apna resume do, job ke hisaab se.').includes('resume'));
  assert.deepEqual(drawingsFor(['resume'], 'kuch aur'), ['resume'], 'never an empty list');
  assert.deepEqual(drawingsFor(['naya'], 'kuch'), ['naya'], 'a drawing a newer engine adds is offered by its name');
});

test('drawingsFor: the photo drawings are offered to a script about photos, and each one says what it shows', () => {
  const photo = ['forward', 'realfake', 'mark', 'note', 'detector', 'nomark', 'lens', 'private'];
  const plain = drawingsFor([...ALL, ...photo], 'Same prompt, English Hindi Hinglish, teen jawab.');
  for (const kind of photo) {
    assert.ok(!plain.includes(kind), kind);
    assert.notEqual(meaningOf(kind), kind);
  }
  const real = drawingsFor([...ALL, ...photo], 'Aapke WhatsApp ki photo asli hai ya AI? Jaise note ka watermark.');
  for (const kind of photo) assert.ok(real.includes(kind), kind);
  assert.ok(!drawingsFor([...ALL, ...photo], 'Ek photo bhejo, aur note kar lo.').includes('note'), 'a banknote is only for a script about a watermark');
});

const makeWith = (text, pick, kinds = ALL) => {
  const asked = [];
  const call = async ({ user, schema }) => {
    asked.push(user);
    const ids = [...user.matchAll(/^(\d+[ab]) \[([a-z|]+)\]/gm)].map(([, id, t]) => ({ id, template: t.split('|')[0] }));
    return { data: schema.parse({ shots: ids.map(pick) }) };
  };
  return makeCard({ timeline: timelineOf(text), kinds, call, check: async () => ({ refused: [], warned: [] }), series: 'x' }).then(({ card }) => ({ card, asked }));
};
const TEXTS = ['Same prompt, teen jawab.', 'Ab compare karo: sahi jawab mila?', 'Comment mein batao.'];

test('makeCard: the AI is told what every drawing shows, and only those that fit the script', async () => {
  const { asked } = await makeWith(TEXTS, ({ id, template }) => ({ id, template, things: [] }));
  assert.match(asked[0], new RegExp(`- exam: ${meaningOf('exam')}`));
  assert.doesNotMatch(asked[0], /resume|punch/);
});

test('makeCard: a label that hangs is said back to the AI, and never drawn', async () => {
  const { card, asked } = await makeWith(['Tera best language wohi hai jo sahi jawab de.', ...TEXTS], ({ id, template }) => ({ id, template, things: [{ kind: 'chat', words: 'best language wohi', at: 'best' }, { kind: 'chat', words: '', at: 'best' }] }));
  assert.match(asked[1], /does not make sense alone/);
  assert.doesNotMatch(JSON.stringify(card), /language wohi/);
});

test('makeCard: with no AI a card shows a whole part of the line, not its first four words', async () => {
  const { card } = await makeWith(['Tera best language wohi hai jo sahi jawab de.', ...TEXTS], () => null);
  const drawn = JSON.stringify(card);
  assert.match(drawn, /"Tera best language"/);
  assert.doesNotMatch(drawn, /compare karo sahi/);
});

test('makeCard: with no AI no card says the opposite of the line, or stops on a joining word', async () => {
  const drawn = async (line) => JSON.stringify((await makeWith(['Same prompt, teen jawab.', line, ...TEXTS], () => null)).card.scenes[2]);
  assert.doesNotMatch(await drawn('Ye trick ab kaam nahi karti.'), /Ye trick/);
  assert.doesNotMatch(await drawn('Subscription membership unlimited nahi milti.'), /Subscription membership/);
  assert.match(await drawn('Dhyaan: ChatGPT ka naya plan dekho.'), /"ChatGPT ka naya plan"/);
  assert.match(await drawn('Subscription membership ke badhte daam dekho.'), /"Subscription membership"/);
});
