// Editor v2, choosing the story line by line (src/edit/choose.js). On review 104's real takes the engine must make the
// hand edit's choices: the same take for each line, neighbouring lines kept as one piece, his stumble "ki kya hua hai",
// his slip "ka case" and his afterthought "form ko" cut out, a misheard "partner CJ" (he said "personal cheez") kept,
// and the closing ask he never recorded reported missing, never invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory, chooseStoryFromTranscripts, MARKED_WHY } from '../src/edit/choose.js';
import { buildEdit } from '../src/edit/plan.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const takes = FX.takes.map((t) => ({ id: t.id, words: t.words.flatMap((w) => tokensOf(w.w).map((tk) => ({ t: tk, s: w.s, e: w.e }))) }));
const lines = scriptLines({ scenes: FX.scenes });

test('choose: on 104 every line he said is kept from the take the hand edit used; the ask he never said is missing', () => {
  const plan = chooseStory(lines, takes);
  const kept = plan.lines.filter((l) => l.status === 'kept');
  assert.equal(kept.length, 22);
  for (const l of kept) {
    assert.ok(FX.handPieces.some((p) => p.take === l.take && l.start >= p.from - 1.2 && l.start <= p.to), `${l.id} from ${l.take} at ${l.start}`);
  }
  assert.deepEqual(plan.lines.filter((l) => l.status === 'missing').map((l) => [l.id, l.why]), [['cta:1', 'not said in any take'], ['cta:2', 'not said in any take']]);
});

test('choose: neighbouring lines stay one piece; his stumble, slip and afterthought are cut; a misheard phrase is kept', () => {
  const plan = chooseStory(lines, takes);
  assert.equal(plan.pieces.length, 7, plan.pieces.map((p) => p.lineIds.join(',')).join(' | '));
  assert.deepEqual(plan.pieces.map((p) => p.lineIds.length), [1, 4, 7, 4, 3, 1, 2]);
  const cuts = plan.pieces.flatMap((p) => p.cutouts.map((c) => c.text));
  assert.deepEqual(cuts.sort(), ['case ka', 'form ko', 'ki kya hua hai'].sort());
  assert.ok(!cuts.some((c) => /partner|cj/.test(c)), 'what he said ("personal cheez", heard as "partner CJ") stays');
  const slip = plan.pieces.flatMap((p) => p.cutouts).find((c) => c.text === 'case ka');
  assert.equal(slip.why, 'a slip');
});

test('choose: a false start before the full line is left out as one; a line said twice keeps the better telling', () => {
  const w = (text, t0) => tokensOf(text).map((t, i) => ({ t, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
  const one = [{ id: 'hook', narration: 'AI ne police ko jhoothi tip bheji. Kisi ko pata nahi chala.' }];
  const words = [...w('AI ne police', 0), ...w('AI ne police ko jhoothi tip bheji', 3), ...w('kisi ko pata nahi chala', 7)];
  const plan = chooseStory(scriptLines({ scenes: one }), [{ id: 'take1', words }]);
  assert.deepEqual(plan.lines.map((l) => [l.status, l.start]), [['kept', 3], ['kept', 7]]);
  assert.deepEqual(plan.leftOut.map((x) => [x.lineId, x.why]), [['hook:1', 'a false start']]);
  assert.equal(plan.pieces.length, 1, 'the two lines follow each other: one piece');
});

test('choose: a stretch he excluded is never used; transcripts in the app\'s shape work the same', () => {
  const one = [{ id: 'p', narration: 'Ye abhi ka case hai.' }];
  const said = [{ text: 'ये', start: 1, end: 1.2 }, { text: 'अभी', start: 1.25, end: 1.5 }, { text: 'का', start: 1.55, end: 1.7 }, { text: 'case', start: 1.75, end: 2.1 }, { text: 'है', start: 2.15, end: 2.4 },
    { text: 'ये', start: 5, end: 5.2 }, { text: 'अभी', start: 5.25, end: 5.5 }, { text: 'का', start: 5.55, end: 5.7 }, { text: 'case', start: 5.75, end: 6.1 }, { text: 'है', start: 6.15, end: 6.4 }];
  const plan = chooseStoryFromTranscripts(scriptLines({ scenes: one }), [{ id: 't', words: said, exclude: [{ from: 4.5, to: 7 }] }], tokensOf);
  assert.deepEqual(plan.lines.map((l) => [l.status, l.start]), [['kept', 1]]);
  const none = chooseStoryFromTranscripts(scriptLines({ scenes: one }), [{ id: 't', words: said, exclude: [{ from: 0, to: 9 }] }], tokensOf);
  assert.equal(none.lines[0].status, 'missing');
});

test('choose: words between two lines that may be the next line\'s own (misheard) are never cut, however few there are', () => {
  const w = (text, t0) => tokensOf(text).map((t, i) => ({ t, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
  const one = [{ id: 'hook', narration: 'AI ne police ko jhoothi tip di. Kisi ko yeh pata nahi chala do mahine tak.' }];
  // The second line's first three words were not heard; two words sit between the lines.
  const words = [...w('AI ne police ko jhoothi tip di', 0), ...w('um aaa', 2.6), ...w('pata nahi chala do mahine tak', 3.4)];
  const plan = chooseStory(scriptLines({ scenes: one }), [{ id: 'take1', words }]);
  assert.deepEqual(plan.lines.map((l) => l.status), ['kept', 'kept']);
  assert.equal(plan.pieces.length, 1);
  assert.deepEqual(plan.pieces[0].cutouts, [], 'they may be "kisi ko yeh", misheard: kept');
});

// Heard words one after another from t0, `gap` seconds apart (a transcript's words as the chooser reads them).
const heardFrom = (text, t0, step = 0.4) => text.split(' ').map((w, i) => ({ t: tokensOf(w)[0], s: Math.round((t0 + i * step) * 100) / 100, e: Math.round((t0 + i * step + step - 0.05) * 100) / 100 }));

test('a line whose first words were misheard keeps them: "abhi ophis praijri" stays with "Abhi official pricing…" (20 Oct 2026)', () => {
  const scenes = [{ id: 's4', narration: 'Ho sakta hai usi value mein ek better feature wala MacBook Pro mil jaye. Abhi official pricing features officially hai nahi, par dekh kar faisla lena behtar hoga.' }];
  const words = [...heardFrom('ho sakta hai usi velyoo mein ek betar pheechar wala hai aapko maiktook pro mil jae', 46.58), ...heardFrom('abhi ophis praijri pheechars aaphishli hai nahi par dekhakar paisla lena bahatar hoga', 53.4)];
  const plan = chooseStory(scriptLines({ scenes }), [{ id: 'take', words }]);
  const [one, two] = plan.lines;
  assert.deepEqual([one.status, two.status], ['kept', 'kept']);
  assert.equal(two.start, 53.4, 'from "abhi" on, not from "pheechars"');
  assert.equal(plan.pieces.length, 1, 'one piece: nothing between the two lines is cut');
  assert.deepEqual(plan.pieces[0].cutouts.map((c) => c.text).filter((t) => /ophis|praijri|abhi/.test(t)), []);
});

test('a line heard too poorly to match is kept by its place between its kept neighbours; never against his "leave it out", never an aside twice its length', () => {
  const scenes = [
    { id: 'a', narration: 'Alliance Arts ne Steam par apne naye game ka demo achanak rok diya.' },
    { id: 'b', narration: 'Studio ka kehna hai ki AI tools se koi bhi demo ka gameplay aur style turant clone kar sakta hai.' },
    { id: 'c', narration: 'Aur nakli game unke official release se pehle market mein aa sakta hai.' },
  ];
  const a = heardFrom('alliance arts ne steam par apne nae gem ka demo achaanak rok diya', 14.5);
  // 20 words of the line came back as other words over 7.2 s (its own length is about 7.7 s).
  const garbled = heardFrom('baat ke baare mein baat ke baad bodh visharan woh sabsakraib kar sakta hai hai ki ye kuch aur', 19.8, 0.36);
  const c = heardFrom('aur nakli gem unke ophishli rileej se pehle maarket mein la sakta hai', 27.4);
  const lines = scriptLines({ scenes });
  const plan = chooseStory(lines, [{ id: 'take', words: [...a, ...garbled, ...c] }]);
  assert.deepEqual(plan.lines.map((l) => l.status), ['kept', 'kept', 'kept']);
  assert.equal(plan.lines[1].why, 'heard poorly: kept by its place between the lines around it');
  assert.equal(plan.pieces.length, 1, 'his whole telling stays one piece');
  assert.deepEqual(plan.pieces[0].cutouts, [], 'none of his words there is cut as "not in the script"');
  const left = chooseStory(lines, [{ id: 'take', words: [...a, ...garbled, ...c] }], { leave: new Set([lines[1].id]) });
  assert.equal(left.lines[1].status, 'missing', 'he chose to leave it out: it stays out');
  // Twenty seconds of other talk is not this line (an aside): left for his decision as before.
  const long = heardFrom(Array.from({ length: 50 }, (_, i) => `baat${i % 7}`).join(' '), 19.8, 0.4);
  const c2 = heardFrom('aur nakli gem unke ophishli rileej se pehle maarket mein la sakta hai', 40.2);
  assert.equal(chooseStory(lines, [{ id: 'take', words: [...a, ...long, ...c2] }]).lines[1].status, 'missing');
});

test('a line whose last words were not heard runs on to the end of his sentence (the transcript\'s stop), never into the next line', () => {
  const scenes = [
    { id: 'p4', narration: 'Pehle clone banane mein mahine lagte the, ab AI se sirf kuch din lagte hain.' },
    { id: 'p5', narration: 'Isliye developers ab launch se pehle apna kaam public showcase karne se bach rahe hain.' },
  ];
  // The game-clones take (20 Oct 2026), as the app keeps transcripts: the line said in his own words and order.
  const said = 'ki ye klon pehle banaane mein logon ko kuch maheene lagte the ab sirf kuch dinon mein woh bana lete hain kuch bhi nahi lagte hain. islie developer ab launch se pehle apna kaam public karne se bach rahe hain.';
  const words = said.split(' ').map((text, i) => ({ text, start: 34 + i * 0.4, end: 34.35 + i * 0.4 }));
  const plan = chooseStoryFromTranscripts(scriptLines({ scenes }), [{ id: 't', words }], tokensOf);
  const [one, two] = plan.lines;
  assert.deepEqual([one.status, two.status], ['kept', 'kept']);
  const hainAt = said.split(' ').indexOf('hain.');
  assert.ok(Math.abs(one.end - (34.35 + hainAt * 0.4)) < 1e-6, `ends at "hain." (${one.end})`);
  assert.ok(two.start > one.end, 'the next line keeps its own words');
  assert.equal(plan.pieces.length, 1, 'one piece: his sentence is never cut in the middle');
});

test('review fixes: an aside as long as the line, sharing none of its words, is not taken for it; a line edge stops at a filler', () => {
  const scenes = [
    { id: 'a', narration: 'Alliance Arts ne Steam par apne naye game ka demo achanak rok diya.' },
    { id: 'b', narration: 'Studio ka kehna hai ki AI tools se koi bhi demo ka gameplay aur style turant clone kar sakta hai.' },
    { id: 'c', narration: 'Aur nakli game unke official release se pehle market mein aa sakta hai.' },
  ];
  const a = heardFrom('alliance arts ne steam par apne nae gem ka demo achaanak rok diya', 14.5);
  const aside = heardFrom('matlab jahaan usko restriction milegi to woh alternative raasta nikaal leta yaar seriously bilkul pakka', 19.8, 0.45);
  const c = heardFrom('aur nakli gem unke ophishli rileej se pehle maarket mein la sakta hai', 27.4);
  assert.equal(chooseStory(scriptLines({ scenes }), [{ id: 't', words: [...a, ...aside, ...c] }]).lines[1].status, 'missing', 'left for his decision');
  const edge = [{ id: 's', narration: 'Abhi official pricing features officially hai nahi, par dekh kar faisla lena behtar hoga.' }];
  const words = heardFrom('um abhi ophis praijri pheechars aaphishli hai nahi par dekhakar paisla lena bahatar hoga', 50);
  const plan = chooseStory(scriptLines({ scenes: edge }), [{ id: 't', words }]);
  assert.equal(plan.lines[0].start, 50.4, 'from "abhi": the "um" before it is not his line');
});

// "Do not use" (Your takes): a word he marked may never be in the result, by any of the ways a word gets in.
const overlaps = (a, from, to) => a.s < to - 0.001 && a.e > from + 0.001;
const markOf = (words, first, last = first) => ({ from: words[first].s, to: words[last].e });
// The words of take `id` that play: inside a piece and not inside one of its cut-outs.
const playing = (plan, id, words) => words.filter((w) => plan.pieces.some((p) => p.take === id && overlaps(w, p.start, p.end) && !p.cutouts.some((c) => c.start <= w.s + 0.001 && c.end >= w.e - 0.001)));
const markedRun = (scenes, words, ...marks) => {
  const plan = chooseStory(scriptLines({ scenes }), [{ id: 'take', words, exclude: marks }]);
  const played = playing(plan, 'take', words).filter((w) => marks.some((m) => overlaps(w, m.from, m.to)));
  return { plan, played: played.map((w) => w.t).join(' ') };
};
const three = [{ id: 'p', narration: 'Aaj hum Docker seekhenge aaram se. Docker container ek halka sa dabba hai. Ab pehla command chala kar dekhte hain.' }];
const lineOne = 'aaj hum docker seekhenge aaram se';
const lineTwo = 'docker container ek halka sa dabba hai';
const lineThree = 'ab pehla command chala kar dekhte hain';

test('choose: a telling he marked whole is not brought back by its place between its neighbours', () => {
  const words = heardFrom(`${lineOne} yeh container matlab woh cheez hota ${lineThree}`, 0);
  const { plan, played } = markedRun(three, words, markOf(words, 6, 11));
  assert.equal(played, '');
  assert.deepEqual(plan.lines.map((l) => l.status), ['kept', 'missing', 'kept']);
});

test('choose: a line kept by its place never plays the words he marked inside it', () => {
  const words = heardFrom(`${lineOne} yeh container matlab woh cheez hota rehta ${lineThree}`, 0);
  const { plan, played } = markedRun(three, words, markOf(words, 8));
  assert.equal(played, '');
  assert.equal(plan.lines[1].status, 'kept', 'the rest of what he said there is still the line');
});

test('choose: one word marked between two lines of a piece is cut out of it', () => {
  const words = heardFrom(`${lineOne} bakwas ${lineTwo} ${lineThree}`, 0);
  const without = chooseStory(scriptLines({ scenes: three }), [{ id: 'take', words }]);
  assert.deepEqual(without.pieces.map((p) => p.cutouts), [[]], 'unmarked, one word between two lines stays');
  const { plan, played } = markedRun(three, words, markOf(words, 6));
  assert.equal(played, '');
  assert.equal(plan.pieces.length, 1);
  assert.deepEqual(plan.pieces[0].cutouts.map((c) => [c.text, c.start, c.end, c.why]), [['bakwas', words[6].s, words[6].e, MARKED_WHY]]);
});

test('choose: a line whose last word was not heard is never run on into a word he marked', () => {
  const words = heardFrom(`aaj hum docker seekhenge aaram gadbad ${lineTwo} ${lineThree}`, 0);
  const free = chooseStory(scriptLines({ scenes: three }), [{ id: 'take', words }]);
  assert.equal(free.lines[0].end, words[5].e, 'unmarked, that word is taken for the misheard last one');
  const { plan, played } = markedRun(three, words, markOf(words, 5));
  assert.equal(played, '');
  assert.deepEqual([plan.lines[0].status, plan.lines[0].end], ['kept', words[4].e]);
});

test('choose: a line marked everywhere it was said is missing, and nothing marked plays', () => {
  const words = heardFrom(`${lineOne} ${lineTwo} ${lineTwo} ${lineThree}`, 0);
  const { plan, played } = markedRun(three, words, markOf(words, 6, 12), markOf(words, 13, 19));
  assert.equal(played, '');
  assert.deepEqual(plan.lines.map((l) => l.status), ['kept', 'missing', 'kept']);
});

test('join: the cut made on his sound leaves every marked word out, each way it got in before', () => {
  const cases = [
    [`${lineOne} yeh container matlab woh cheez hota ${lineThree}`, 6, 11],
    [`${lineOne} yeh container matlab woh cheez hota rehta ${lineThree}`, 8, 8],
    [`${lineOne} bakwas ${lineTwo} ${lineThree}`, 6, 6],
    [`aaj hum docker seekhenge aaram gadbad ${lineTwo} ${lineThree}`, 5, 5],
  ];
  for (const [said, first, last] of cases) {
    const words = heardFrom(said, 0);
    const mark = markOf(words, first, last);
    const plan = chooseStory(scriptLines({ scenes: three }), [{ id: 'take', words, exclude: [mark] }]);
    // As takeLevels measures it: his voice on the words, silence elsewhere and on the part he marked.
    const levels = Float64Array.from({ length: Math.ceil(words.at(-1).e * 100) + 100 }, (_, i) => (words.some((w) => i / 100 >= w.s && i / 100 < w.e) && !(i / 100 >= mark.from && i / 100 < mark.to) ? -20 : -70));
    const edit = buildEdit({ plan, takes: { take: { words: words.map((w) => ({ text: w.t, start: w.s, end: w.e })), offset: 0, levels } }, sceneOrder: ['p'] });
    const into = edit.segments.filter((s) => s.in < mark.to - 0.001 && s.out > mark.from + 0.001);
    assert.deepEqual(into.map((s) => [s.in, s.out]), [], said);
    assert.ok(edit.segments.length > 0);
  }
});

test('choose: a trim made in Edit is not a "do not use" mark: the line with no other telling keeps playing, as before', () => {
  const words = heardFrom(`${lineOne} ${lineTwo} ${lineThree}`, 0);
  const trim = markOf(words, 6, 7);
  const plan = chooseStory(scriptLines({ scenes: three }), [{ id: 'take', words, exclude: [trim], marked: [] }]);
  assert.deepEqual(plan.pieces.flatMap((p) => p.cutouts), []);
});

test('choose: a line pinned to the sixth time he said a small word is found there, not reported missing', () => {
  // A pause leaves "और" alone; the search stops at the first 4 places a word is said, and the pinned one is later.
  const words = Array.from({ length: 6 }, (_, i) => ({ t: 'aur', s: i * 4, e: i * 4 + 0.3 }));
  const one = scriptLines({ scenes: [{ id: 'hook', narration: 'Aur.' }] });
  const plan = chooseStory(one, [{ id: 'take1', words }], { choices: [{ lineId: one[0].id, takeId: 'take1', start: 20, end: 20.3 }] });
  assert.deepEqual(plan.lines.map((l) => [l.status, l.start, l.end]), [['kept', 20, 20.3]]);
  assert.deepEqual(plan.pieces.map((p) => [p.start, p.end]), [[20, 20.3]]);
});
