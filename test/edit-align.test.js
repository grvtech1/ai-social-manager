// Editor v2, finding what he said (src/edit/tokens.js, lines.js, align.js): Roman script words against a Devanagari or
// Latin transcript, the script cut into lines, and every telling of a line in a take. Checked on review 104's real
// script and takes (test/fixtures/edit-104.json): each line is found in the take and at the time the hand edit used,
// and the closing ask he never recorded is not found.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skeleton, tokenSim, tokensOf } from '../src/edit/tokens.js';
import { scriptLines, sentences } from '../src/edit/lines.js';
import { findTellings } from '../src/edit/align.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const takeWords = (t) => t.words.flatMap((w) => tokensOf(w.w).map((tk) => ({ t: tk, s: w.s, e: w.e, score: w.score })));

test('tokens: script spelling and the romanised transcript meet; short words stay distinct; numbers match exactly', () => {
  assert.deepEqual(tokensOf('Ye abhi ka case hai.'), ['ye', 'abhi', 'ka', 'case', 'hai']);
  assert.equal(tokenSim(tokensOf('jhoothi')[0], tokensOf('झूठी')[0]), 1);
  assert.ok(tokenSim('rehta', tokensOf('रहता')[0]) >= 0.85, 'rehta / rahta');
  assert.ok(tokenSim('hamein', tokensOf('हमें')[0]) >= 0.85, 'hamein / hamen');
  assert.equal(tokenSim('ka', 'ki'), 0);
  assert.equal(tokenSim('28', '27'), 0);
  assert.equal(tokenSim('4.5', '4.5'), 1);
  assert.equal(skeleton('philadelphia'), skeleton('filadelfia'));
});

test('lines: each point cut into sentences, a decimal point is not an end', () => {
  assert.deepEqual(sentences('Anthropic apne Claude Haiku 4.5 ka testing chala raha tha. Wo kya karta tha? Haan!'), ['Anthropic apne Claude Haiku 4.5 ka testing chala raha tha.', 'Wo kya karta tha?', 'Haan!']);
  const lines = scriptLines({ scenes: FX.scenes });
  assert.equal(lines.length, 24);
  assert.deepEqual(lines.slice(0, 2).map((l) => l.id), ['hook:1', 'hook:2']);
  assert.equal(lines.at(-1).sceneId, 'cta');
});

test('align: every line he said is found where the hand edit took it; the ask he never said is not', () => {
  const lines = scriptLines({ scenes: FX.scenes });
  const takes = FX.takes.map((t) => ({ id: t.id, words: takeWords(t) }));
  const best = (line) => takes.flatMap((t) => findTellings(line.tokens, t.words).map((x) => ({ take: t.id, ...x }))).sort((a, b) => b.coverage - a.coverage)[0] ?? null;
  // Where 104 took each point: the hand pieces, by take and time.
  const inHand = (line, telling) => FX.handPieces.some((p) => p.take === telling.take && telling.start >= p.from - 1.2 && telling.start <= p.to);
  for (const line of lines.filter((l) => l.sceneId !== 'cta')) {
    const t = best(line);
    assert.ok(t, `"${line.text}" not found`);
    assert.ok(t.coverage >= 0.8, `"${line.text}": coverage ${t.coverage}`);
    assert.ok(inHand(line, t), `"${line.text}": found in ${t.take} at ${t.start}, not where the hand edit took it`);
  }
  for (const line of lines.filter((l) => l.sceneId === 'cta')) assert.equal(best(line), null, `"${line.text}" was never said`);
  // His slip "unresolved murder case ka case rehta hai": the extra words are kept apart.
  const slip = best(lines.find((l) => l.text.startsWith('Wahan pe ek unresolved')));
  const words = takes[0].words;
  assert.deepEqual(slip.inserted.map((i) => words[i].t).sort(), ['case', 'ka'], 'one "case" and the "ka": the slip');
  assert.equal(slip.inserted[1] - slip.inserted[0], 1, 'next to each other');
});

test('align: a line said twice in one take gives two tellings, best first; nothing found below the coverage floor', () => {
  const words = tokensOf('to ye aisa kyun hua umm to ye aisa kyun hua test mein').map((t, i) => ({ t, s: i * 0.4, e: i * 0.4 + 0.3 }));
  const found = findTellings(tokensOf('To ye aisa kyun hua?'), words);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((f) => f.coverage), [1, 1]);
  assert.ok(found[0].start < found[1].start, 'equal coverage: the earlier first');
  assert.deepEqual(findTellings(tokensOf('Comment mein batao.'), words), []);
});

test('English words spelled as a Hindi-mode transcript hears them are the same words (20 Oct 2026); Hindi words stay apart', async () => {
  const { findTellings } = await import('../src/edit/align.js');
  const sim = (a, b) => tokenSim(tokensOf(a)[0], tokensOf(b)[0]);
  for (const [script, heard] of [['features', 'pheechars'], ['comment', 'kament'], ['official', 'aaphishli'], ['MacBook', 'maikbuk'], ['launch', 'lonch'], ['clone', 'klon'], ['public', 'pablik'], ['showcase', 'shokes'], ['event', 'ivent'], ['autonomous', 'otonumas']]) {
    assert.ok(sim(script, heard) >= 0.8, `${script} / ${heard}: ${sim(script, heard)}`);
  }
  assert.equal(sim('creators', 'krietar'), 0.8, 'a plural said as its singular');
  for (const [a, b] of [['sach', 'sak'], ['tum', 'chum'], ['ka', 'ki'], ['pricing', 'praijri']]) assert.equal(sim(a, b), 0, `${a} / ${b}`);
  assert.equal(sim('hain', 'hai'), 1, 'he says one for the other');
});

test('chooseStory: a line he said in his own order and words is kept whole (nothing in it cut as a slip); an unsaid one still waits', async () => {
  const { chooseStory } = await import('../src/edit/choose.js');
  const scenes = [
    { id: 's1', role: 'hook', narration: 'Isliye agar aap naya laptop lene ki soch rahe ho, toh thoda ruko.' },
    { id: 's2', role: 'takeaway', narration: 'Pricing aur features abhi official nahi hain, par dekh kar faisla lena behtar hoga.' },
    { id: 's3', role: 'cta', narration: 'Kya aapko laptop mein touch screen pasand hai?' },
  ];
  // The Apple video (20 Oct 2026), heard in Hindi mode: line 2 said in another order, line 3 not said at all.
  const said = 'islie agar apna naya laiptop lene ki soch rahe ho to thoda ruk jao abhi ophis praijri pheechars aaphishli hai nahi par dekhakar paisla lena bahatar hoga to vet phor da ivent'.split(' ');
  const words = said.map((w, i) => ({ t: tokensOf(w)[0], s: 40 + i * 0.4, e: 40.3 + i * 0.4 }));
  const plan = chooseStory(scriptLines({ scenes }), [{ id: 'take', words }]);
  const [one, two, three] = plan.lines;
  assert.equal(one.status, 'kept');
  assert.deepEqual([two.status, two.why], ['kept', 'said in your own order and words']);
  assert.ok(two.start <= 40 + 15 * 0.4 + 0.01, 'from "abhi" on');
  assert.equal(three.status, 'missing', 'a line he never said is not made up');
  const cut = plan.pieces.flatMap((p) => p.cutouts).map((c) => c.text).join(' | ');
  assert.ok(!/pheechars|aaphishli|praijri/.test(cut), `his own words are not cut: ${cut}`);
});
