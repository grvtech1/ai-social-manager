// src/riso/from-content/card.js + templates.js: the AI fills the shots from closed lists, the code owns the card.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineOf } from './riso-from-content.helpers.js';

const { makeCard } = await import('../src/riso/from-content/card.js');

const KINDS = ['exam', 'book', 'chat'];
const TEXTS = [
  'Aap ChatGPT ko expert bolte ho?',
  'Pehli trick hai lamba prompt. Isse jawab zyada sahi aata hai.',
  'Wharton school ne ye tricks test kari.',
  'Expert bolo ya na bolo, score same raha.',
  'Comment mein batao kaunsi trick use karte ho.',
];
const TL = timelineOf(TEXTS);
const refuses = (...refused) => ({ refused, warned: [] });
const ok = async () => refuses();
/** The lines the AI was asked to fill: [{ id, allowed, text }]. */
const askedShots = (user) => [...user.matchAll(/^(\d+[ab]) \[([a-z|]+)\] (.*)$/gm)].map(([, id, allowed, text]) => ({ id, allowed: allowed.split('|'), text }));
const firstWords = (text, n = 2) => text.split(' ').slice(0, n).join(' ');
/** A good answer to one shot, for any of its templates. */
const goodPick = ({ id, allowed, text }, template = allowed[0]) => {
  const w = text.split(' ');
  const thing = (words, kind = 'chat', at = w[0]) => ({ kind, words, at });
  const things = {
    opener: [thing(firstWords(text)), thing(w[1])], close: [thing(firstWords(text))], number: [thing('')], ending: [thing(w[0])],
    picture: [thing('', 'book')], words: [thing(firstWords(text)), thing('')], two: [thing(''), thing('', 'exam')],
    list: [thing(w[0]), thing(w[1])], flip: [thing(w[0]), thing(w[1])],
  };
  return { id, template, things: things[template] };
};
/** A fake AI: `answer(shot, time)` gives each shot's pick; `asked` keeps the prompts. */
function fakeAi(answer = (shot) => goodPick(shot)) {
  const asked = [];
  const call = async (args) => {
    asked.push(args);
    return { data: args.schema.parse({ shots: askedShots(args.user).map((s) => answer(s, asked.length)) }) };
  };
  return { call, asked };
}
const make = (over = {}) => makeCard({ timeline: TL, kinds: KINDS, call: fakeAi().call, check: ok, series: 'AI PopUp', ...over });
const shotsOf = (card) => Object.values(card.scenes).flatMap((s) => (s.split ? [s, s.split] : [s]));

test('makeCard: a v2 card with a scene for every line', async () => {
  const r = await make();
  assert.equal(r.card.version, 2);
  assert.equal(r.card.series, 'AI PopUp');
  assert.deepEqual(Object.keys(r.card.scenes), ['1', '2', '3', '4', '5']);
  assert.equal(r.card.scenes[2].split.word, '^Isse$');
});

test('makeCard: the first shot is full at frame 0 (a question card and a picture); the last is the comment card', async () => {
  const { card } = await make();
  assert.deepEqual(card.scenes[1].beats.map((b) => b.beat), ['objection', 'picture']);
  assert.equal(card.scenes[1].layout, 'word');
  assert.deepEqual(card.scenes[1].beats[1].args.at, { start: 0 }, 'the picture is already there at the first frame');
  const last = shotsOf(card).at(-1);
  assert.deepEqual(last.beats.map((b) => b.beat), ['commentCta']);
});

test('makeCard: the code owns every place and size, whatever the AI sends', async () => {
  const ai = fakeAi((s) => ({ ...goodPick(s), x: 9999, scale: 50, layout: 'dark', beats: [{ beat: 'evil' }] }));
  const { card } = await make({ call: ai.call });
  const text = JSON.stringify(card);
  assert.doesNotMatch(text, /9999|evil|dark/);
  for (const shot of shotsOf(card)) {
    assert.ok([undefined, 'hero', 'word', 'duo'].includes(shot.layout));
    for (const b of shot.beats) assert.ok(b.x >= 400 && b.x <= 680 && b.y >= 500 && b.y <= 1150 && (b.scale ?? 1) <= 1.5, JSON.stringify(b));
  }
});

test('makeCard: the AI is told the closed lists and the line, and its words reach the card only as the line itself writes them', async () => {
  const ai = fakeAi((s) => (s.id === '3a' ? { id: s.id, template: 'picture', things: [{ kind: 'book', words: 'WHARTON SCHOOL', at: 'school' }] } : goodPick(s, s.allowed.at(-1))));
  const { card } = await make({ call: ai.call });
  assert.match(ai.asked[0].user, /exam, book, chat/);
  assert.equal(card.scenes[3].beats[0].args.label, 'Wharton school');
  assert.deepEqual(card.scenes[3].beats[0].args.at, { word: '^school$' });
});

for (const [why, bad] of [
  ['a drawing that does not exist', { template: 'picture', things: [{ kind: 'rocket', words: '', at: 'ne' }] }],
  ['a template that does not exist', { template: 'explode', things: [{ kind: 'book', words: '', at: 'ne' }] }],
  ['words the line does not say', { template: 'picture', things: [{ kind: 'book', words: '99% sahi', at: 'ne' }] }],
  ['too few things', { template: 'two', things: [{ kind: 'book', words: '', at: 'ne' }] }],
  ['words that are too long', { template: 'picture', things: [{ kind: 'book', words: TEXTS[2], at: 'ne' }] }],
  ['a template kept for another place', { template: 'ending', things: [{ kind: '', words: 'Wharton', at: 'ne' }] }],
  ['no answer for the shot at all', null],
]) {
  test(`makeCard: ${why} is refused, said back to the AI twice, then drawn plain`, async () => {
    const ai = fakeAi((s) => (s.id === '3a' ? { ...(bad ?? goodPick(s)), id: bad ? '3a' : '99a' } : goodPick(s)));
    const r = await make({ call: ai.call });
    assert.equal(ai.asked.length, 3, 'asked once, then twice more');
    assert.deepEqual(askedShots(ai.asked[1].user).map((s) => s.id), ['3a'], 'only the shot that failed is asked again');
    assert.match(ai.asked[1].user, /3a: .{10,}/);
    assert.notEqual(ai.asked[1].user, ai.asked[2].user, 'never the same prompt twice: the cache would answer');
    assert.equal(r.card.scenes[3].beats.length, 1);
    assert.doesNotMatch(JSON.stringify(r.card), /rocket|explode|99%/);
  });
}

test('makeCard: an answer that is right the second time is used', async () => {
  const ai = fakeAi((s, time) => (s.id === '3a' && time === 1 ? { id: '3a', template: 'nope', things: [] } : goodPick(s)));
  const r = await make({ call: ai.call });
  assert.equal(ai.asked.length, 2);
  assert.equal(r.card.scenes[3].beats[0].beat, 'picture', 'the second answer is drawn');
});

test('makeCard: what the engine says about a shot goes back to the AI for that shot (a split shot is scene 100 + line)', async () => {
  const ai = fakeAi();
  let n = 0;
  const check = async () => { n += 1; return n === 1 ? { refused: [], warned: ['scene 102, entry 0 (picture): too wide'] } : refuses(); };
  await make({ call: ai.call, check });
  assert.deepEqual(askedShots(ai.asked[1].user).map((s) => s.id), ['2b']);
  assert.match(ai.asked[1].user, /2b: .*too wide/);
});

test('makeCard: a shot the engine refuses every time is drawn plain; one it names only in words ("scene 2, split") is found too', async () => {
  const check = async (card) => (JSON.stringify(card.scenes[2].split).includes('picture') ? refuses('scene 2, split: no') : refuses());
  const r = await make({ check });
  assert.doesNotMatch(JSON.stringify(r.card.scenes[2].split), /picture/, 'the shot it refused is drawn plain');
});

test('makeCard: a card the engine only warns about is kept: it is built', async () => {
  const r = await make({ check: async () => ({ refused: [], warned: ['scene 1, entry 0 (objection): late'] }) });
  assert.deepEqual(Object.keys(r.card.scenes), ['1', '2', '3', '4', '5']);
});

test('makeCard: an AI that is down gives a plain card, not a failed job', async () => {
  const r = await make({ call: async () => { throw new Error('busy'); } });
  assert.deepEqual(r.card.scenes[1].beats.map((b) => b.beat), ['objection', 'picture']);
  assert.equal(shotsOf(r.card).at(-1).beats[0].beat, 'commentCta');
});

test('makeCard: a long script with no AI has no bubble number above 9 (the engine takes 1 to 9)', async () => {
  const { card } = await makeCard({ timeline: timelineOf([TEXTS[0], ...Array.from({ length: 24 }, (_, i) => TEXTS[2 + (i % 2)]), TEXTS[4]]), kinds: KINDS, call: async () => { throw new Error('down'); }, check: ok, series: 's' });
  const numbers = JSON.stringify(card).match(/"n":\d+/g).map((m) => Number(m.slice(4)));
  assert.ok(numbers.length > 9, 'the script is long enough to matter');
  assert.ok(Math.max(...numbers) <= 9 && Math.min(...numbers) >= 1, String(numbers));
});

test('makeCard: the picks it used come back, and given again they make the same card without the AI', async () => {
  const one = await makeCard({ timeline: TL, kinds: KINDS, ...fakeAi(), check: ok, series: 's' });
  assert.ok(one.picks.length >= TEXTS.length);
  const two = await makeCard({ timeline: TL, kinds: KINDS, call: async () => { throw new Error('must not be asked'); }, check: ok, series: 's', picks: one.picks, log: (m) => assert.fail(m) });
  assert.deepEqual(two.card, one.card);
  assert.deepEqual(two.picks, one.picks);
});

test('makeCard: of the picks given, only the ones that do not fit any more are asked again', async () => {
  const one = await makeCard({ timeline: TL, kinds: KINDS, ...fakeAi(), check: ok, series: 's' });
  const ai = fakeAi();
  const picks = one.picks.map((p) => (p.id === '3a' ? { ...p, template: 'picture', things: [{ kind: 'nothing', words: '', at: '' }] } : p));
  await makeCard({ timeline: TL, kinds: KINDS, ...ai, check: ok, series: 's', picks });
  assert.deepEqual(ai.asked.map((a) => askedShots(a.user).map((s) => s.id)), [['3a']]);
});

test('makeCard: words are shown in the shot that says them; a pick from before the voice cut its line in two is asked again', async () => {
  const texts = [TEXTS[0], 'Poori baat batao, tab jawab sahi aata hai.', TEXTS[3], TEXTS[4]];
  const quick = timelineOf(texts, 0.25), slow = timelineOf(texts, 0.75);
  const says = { id: '2a', template: 'words', things: [{ kind: '', words: 'jawab sahi aata hai', at: 'jawab' }, { kind: 'chat', words: '', at: 'jawab' }] };
  const asked = async (timeline) => {
    const ai = fakeAi();
    await makeCard({ timeline, kinds: KINDS, ...ai, check: ok, series: 's', picks: [says] });
    return ai.asked.flatMap((a) => askedShots(a.user).map((s) => s.id));
  };
  assert.ok(!(await asked(quick)).includes('2a'), 'one shot says the whole line: the pick stays');
  const ids = await asked(slow);
  assert.ok(ids.includes('2b'), 'the slow voice cuts the line in two');
  assert.ok(ids.includes('2a'), 'its first half does not say those words');
});

test('makeCard: an AI that is down is asked once (every free AI was tried in that one ask), and it is said that none answered', async () => {
  let asks = 0;
  const down = await makeCard({ timeline: TL, kinds: KINDS, call: async () => { asks += 1; throw new Error('down'); }, check: ok, series: 's' });
  assert.equal(asks, 1);
  assert.equal(down.answered, false);
  assert.equal((await makeCard({ timeline: TL, kinds: KINDS, ...fakeAi(), check: ok, series: 's' })).answered, true);
});

test('makeCard: a drawing gets its second moment too (its payoff), in a lone picture, under typed words and in the opening', async () => {
  const { card } = await makeCard({ timeline: TL, kinds: KINDS, ...fakeAi(), check: ok, series: 's' });
  const pictures = Object.values(card.scenes).flatMap((s) => [...s.beats, ...(s.split?.beats ?? [])]).filter((b) => b.beat === 'picture');
  assert.ok(pictures.length > 1);
  assert.ok(pictures.some((b) => b.args.then?.word));
  for (const b of pictures) assert.notDeepEqual(b.args.then, b.args.at);
});

test('makeCard: an engine that names one bad shot at a time costs those shots, not all the pictures', async () => {
  const { picks } = await makeCard({ timeline: TL, kinds: KINDS, ...fakeAi(), check: ok, series: 's' });
  const says = [['scene 3: bad'], ['scene 2: bad too'], []];
  const check = async () => ({ refused: says.shift() ?? [], warned: [] });
  const again = await makeCard({ timeline: TL, kinds: KINDS, call: async () => { throw new Error('down'); }, check, series: 's', picks });
  assert.deepEqual(again.picks.map((p) => p.id), picks.map((p) => p.id).filter((id) => !['2a', '3a'].includes(id)));
});

test('makeCard: a card the engine refuses even when it is all plain is an error in plain words', async () => {
  await assert.rejects(make({ check: async () => refuses('something is wrong') }), (err) => err.code === 'riso_card_failed' && /something is wrong/.test(err.message));
});

test('makeCard: a stopped job stops asking the AI', async () => {
  const signal = AbortSignal.abort();
  const ai = fakeAi();
  await assert.rejects(make({ call: ai.call, signal }));
  assert.equal(ai.asked.length, 0);
});

const MANY = timelineOf(Array.from({ length: 16 }, (_, i) => `pehla${i} doosra${i} teesra${i} chautha${i} paanchva${i} chhatha${i}`));
for (const template of ['picture', 'words', 'two', 'list', 'flip']) {
  test(`makeCard: an AI that only ever picks "${template}" still gives a varied card: no 3 layouts alike in a row of one kind, pictures about half at most`, async () => {
    const ai = fakeAi((s) => goodPick(s, s.allowed.includes(template) ? template : s.allowed[0]));
    const { card } = await make({ timeline: MANY, call: ai.call });
    const layouts = shotsOf(card).map((s) => s.layout ?? 'stack');
    for (const name of ['hero', 'word', 'duo']) assert.doesNotMatch(layouts.join(' '), new RegExp(`${name} ${name} ${name}`));
    const beats = shotsOf(card).flatMap((s) => s.beats.map((b) => b.beat));
    assert.ok(beats.filter((b) => b === 'picture').length <= beats.length * 0.55, `${beats.filter((b) => b === 'picture').length} of ${beats.length}`);
  });
}

test('makeCard: a rehook label at least every 10 s, never the same twice running; a close question card about every 10 s', async () => {
  const { card } = await make({ timeline: MANY });
  const labels = shotsOf(card).map((s) => s.rehook).filter(Boolean);
  assert.ok(labels.length >= MANY.dur / 10);
  for (const [i, l] of labels.entries()) if (i) assert.notEqual(l, labels[i - 1]);
  const close = shotsOf(card).filter((s) => s.beats.length === 1 && s.beats[0].beat === 'objection' && s.beats[0].args.w === 480);
  assert.ok(close.length >= 3);
});

test('makeCard: the question bubbles are numbered 1 to 9 in the order they appear in the reel (then 1 again), whoever draws them', async () => {
  const bubbles = (card) => shotsOf(card).flatMap((s) => s.beats).filter((b) => b.beat === 'objection').map((b) => b.args.n);
  const plain = bubbles((await make({ timeline: MANY, call: async () => { throw new Error('busy'); } })).card);
  assert.ok(plain.length >= 4, `${plain.length} bubbles`);
  assert.deepEqual(plain, plain.map((_, i) => (i % 9) + 1));
  const ai = fakeAi((s) => goodPick(s, s.allowed.includes('words') ? 'words' : s.allowed[0]));
  const asked = bubbles((await make({ timeline: MANY, call: ai.call })).card);
  assert.ok(asked.length >= 3, `${asked.length} bubbles`);
  assert.deepEqual(asked, asked.map((_, i) => i + 1));
});

test('makeCard: a number said at 55-75 % counts up to what the script says', async () => {
  const texts = Array.from({ length: 10 }, (_, i) => (i === 6 ? 'isse aapka 40% time bach jaata hai' : `line${i} ek${i} do${i} teen${i} chaar${i} paanch${i}`));
  const { card } = await make({ timeline: timelineOf(texts) });
  const counters = shotsOf(card).flatMap((s) => s.beats).filter((b) => b.beat === 'counter');
  assert.equal(counters.length, 1);
  assert.deepEqual(counters[0].args, { from: 0, to: 40, decimals: 0, prefix: '', suffix: '%', w: 560, at: { word: '^40%$' } });
});

test('makeCard: a very short shot gets one quick thing: one drawing from the AI, or a card that is read in time', async () => {
  const short = timelineOf(['ek do teen chaar.', 'haan ji.', 'ek do teen chaar.']);
  const ai = fakeAi();
  await make({ timeline: short, call: ai.call });
  assert.deepEqual(askedShots(ai.asked[0].user)[1].allowed, ['picture']);
  const plain = await make({ timeline: short, call: async () => { throw new Error('busy'); } });
  assert.equal(plain.card.scenes[2].beats[0].beat, 'objection');
});
