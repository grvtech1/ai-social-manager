// "Have I shown this before?" (src/qc/seen.js): what one video is marked by, and what counts as shown before. Pure; made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SEEN, markOf, compare } from '../src/qc/seen.js';

const scene = (id, narration, extra = {}) => ({ id, narration, visual: { type: 'title', headline: 'x' }, ...extra });
const pkg = ({ first = 'Aaj main ek naya tool dikhata hoon', line = 'Free tool for notes', scenes, ...rest } = {}) => ({
  cover: { text: line },
  scenes: scenes ?? [{ ...scene('a', first), visual: { type: 'title', headline: line } }, scene('b', 'Phir hum settings kholte hain')],
  ...rest,
});
const timings = (...ids) => ({ scenes: ids.map((sceneId, i) => ({ sceneId, start: i * 8, end: i * 8 + 8 })) });
const mark = (id, p, t = timings('a', 'b')) => markOf({ contentId: id, title: `Video ${id}`, date: `2026-12-1${id.length}T10:00:00.000Z`, pkg: p, timings: t });
const kinds = (result) => result.findings.map((f) => f.kind);

test('same first words: one finding that names the older video, at 0:00 in both, with the words as he wrote them', () => {
  const mine = mark('me', pkg({ first: 'Ye setting, abhi band karo. GPT-5 aane wala hai', line: 'Notes banao seconds mein' }));
  const older = mark('o1', pkg({ first: 'Ye setting abhi band karo!', line: 'Phone ka chhupa button' }));
  const { findings } = compare(mine, [older]);
  assert.deepEqual(kinds({ findings }), ['start']);
  assert.equal(findings[0].there.contentId, 'o1');
  assert.equal(findings[0].here.at, 0);
  assert.equal(findings[0].there.at, 0);
  assert.equal(findings[0].here.words, 'Ye setting, abhi band karo. GPT-5…');
  assert.equal(findings[0].there.words, 'Ye setting abhi band karo! Phir…');
});

test('three words in a row count, two do not', () => {
  const older = mark('o1', pkg({ first: 'ye setting abhi band karo warna', line: 'Alag line yahan' }));
  assert.deepEqual(kinds(compare(mark('me', pkg({ first: 'ye setting abhi dekho', line: 'kuch aur' })), [older])), ['start']);
  assert.deepEqual(kinds(compare(mark('me', pkg({ first: 'ye setting kabhi mat chhedna', line: 'kuch aur' })), [older])), []);
  assert.deepEqual(kinds(compare(mark('me', pkg({ first: 'ye setting', line: 'kuch aur' })), [older])), []);
});

test('the greeting is taken off before the first words are compared', () => {
  const older = mark('o1', pkg({ first: 'Hello doston, namaste, ye phone slow kyun hai', line: 'Alag line yahan' }));
  const mine = mark('me', pkg({ first: 'Ye phone slow kyun hota hai', line: 'kuch aur' }));
  assert.equal(mine.words.join(' '), 'ye phone slow kyun hota hai');
  assert.deepEqual(kinds(compare(mine, [older])), ['start']);
});

test('Hindi letters are words too', () => {
  const older = mark('o1', pkg({ first: 'नमस्ते, ये फोन धीमा क्यों है', line: 'x y' }));
  const mine = mark('me', pkg({ first: 'ये फोन धीमा क्यों होता', line: 'z w' }));
  assert.deepEqual(kinds(compare(mine, [older])), ['start']);
});

test('the first line on screen: 60 percent of the words is close, less is not, one shared word never is', () => {
  const older = mark('o1', pkg({ first: 'kal ki baat alag thi bhai', line: 'Stop paying for cloud storage' }));
  const at = (line) => kinds(compare(mark('me', pkg({ first: 'aaj kuch aur hi hai', line })), [older]));
  assert.deepEqual(at('Stop paying for storage'), ['title']);
  assert.deepEqual(at('Stop losing your photos today'), []);
  const one = (mine, theirs) => kinds(compare(mark('me', pkg({ first: 'a b c d', line: mine })), [mark('o1', pkg({ first: 'e f g h', line: theirs }))]));
  assert.deepEqual(one('Storage', 'Storage'), ['title'], 'the same line, even of one word');
  assert.deepEqual(one('Storage', 'Battery'), []);
});

test('a number is a word: two parts of a series with a short title are not close', () => {
  const older = mark('o1', pkg({ first: 'a b c d', line: 'Battery trick 3' }));
  assert.deepEqual(compare(mark('me', pkg({ first: 'e f g h', line: 'Battery trick 9' })), [older]).findings, []);
});

test('the same opening and title line in one older video is one finding, not two with the same pictures', () => {
  const both = pkg({ first: 'ye setting abhi band karo', line: 'Ye setting band karo' });
  const { findings } = compare(mark('me', both), [mark('o1', both)]);
  assert.deepEqual(kinds({ findings }), ['start']);
  assert.equal(findings[0].also, 'title');
});

test('several older videos with the same opening: the newest is named, with how many more', () => {
  const p = pkg({ first: 'ye setting abhi band karo', line: 'alag alag line' });
  const older = ['o1', 'o2', 'o3'].map((id, i) => mark(id, pkg({ first: 'ye setting abhi band karo', line: `doosri baat ${i}` })));
  const { findings } = compare(mark('me', p), older);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].there.contentId, 'o1');
  assert.equal(findings[0].more, 2);
});

test('an opening found in 5 or more older videos is his style: no finding, and it is said', () => {
  const p = pkg({ first: 'Ek free tool batata hoon aaj', line: 'Free tool of the day' });
  const older = Array.from({ length: SEEN.style }, (_, i) => mark(`o${i}`, p));
  const out = compare(mark('me', p), older);
  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.usual, [{ kind: 'start', count: 5, words: 'Ek free tool batata hoon aaj…' }, { kind: 'title', count: 5, words: 'Free tool of the day' }]);
  const four = compare(mark('me', p), older.slice(1));
  assert.deepEqual([four.findings.length, four.usual], [1, []]);
});

test('the words he keeps are compared, not the script lines he left out', () => {
  const plan = { engine: 'lines', lines: [
    { id: 'l1', sceneId: 'a', text: 'hello doston swagat hai aapka', status: 'dropped' },
    { id: 'l2', sceneId: 'a', text: 'ye app aapka data padhta hai', status: 'kept', takeId: 't', start: 0, end: 3 },
  ] };
  assert.equal(mark('me', pkg({ takePlan: plan })).said, 'ye app aapka data padhta hai');
});

test('an old or broken package never throws: it is marked with what it has', () => {
  assert.deepEqual(markOf({ contentId: 'o', title: 't', date: null, pkg: { scenes: [{}] }, timings: null }).cards, []);
  assert.deepEqual(markOf({ contentId: 'o', title: 't', date: null, pkg: { scenes: [] }, timings: {} }).words, []);
  assert.equal(markOf({ contentId: 'o', title: 't', date: null, pkg: null, timings: null }), null);
});

test('no render: words and title are compared, with no time', () => {
  const p = pkg({ first: 'ye setting abhi band karo', line: 'kuch bhi' });
  const mine = markOf({ contentId: 'me', title: 't', date: null, pkg: p, timings: null });
  const { findings } = compare(mine, [mark('o1', p)]);
  assert.equal(findings[0].here.at, null);
  assert.equal(findings[0].there.at, 0);
});
