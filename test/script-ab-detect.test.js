// Heuristic detectors for the script A/B harness (scripts/eval/script-ab-detect.mjs). Made-up Hinglish lines only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptLines, detectRelate, detectMistake, detectLoop, detectBanned, detectMarks, scoreScript } from '../scripts/eval/script-ab-detect.mjs';

const scene = (id, role, narration, extra = {}) => ({ id, role, narration, ...extra });
const pkgOf = (scenes, hookText = 'Widget tool ka ek simple trick') => ({
  hooks: [{ text: hookText }, { text: 'Doosra hook yahan hai' }, { text: 'Teesra hook yahan hai' }],
  recommendedHook: 0,
  scenes,
  cta: { text: 'Follow karo', action: 'follow' },
});

test('scriptLines splits every scene into sentences in order and does not touch the input', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Pehli line hai. Doosri line hai!'), scene('b', 'cta', 'Teesri line? Chauthi line hai.')]);
  const frozen = structuredClone(pkg);
  assert.deepEqual(scriptLines(pkg), ['Pehli line hai.', 'Doosri line hai!', 'Teesri line?', 'Chauthi line hai.']);
  assert.deepEqual(pkg, frozen);
});

test('detectRelate: line 1 or 2 talks to the viewer about their own situation', () => {
  assert.equal(detectRelate(['Aap jab widget khol kar try karte ho, kuch kaam nahi karta.', 'Chalo theek karte hain.']).found, true);
  assert.equal(detectRelate(['Widget ek tool hai.', 'Aapka kaam bar bar atak jata hai, yahi problem hai.']).found, true);
});

test('detectRelate: a plain statement, or a relate line only at line 3, does not count', () => {
  assert.equal(detectRelate(['Widget ek tool hai.', 'Ye files ko sort karta hai.', 'Aapka kaam atak jata hai, problem hai.']).found, false);
  assert.equal(detectRelate([]).found, false);
});

test('detectMistake: names a mistake outside the hook scene', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Widget ka ek trick.'), scene('b', 'explanation', 'Aksar log yahan galti karte hain: pehle save nahi karte.'), scene('c', 'cta', 'Follow karo.')]);
  assert.equal(detectMistake(pkg).found, true);
});

test('detectMistake: ignores the hook scene and scripts without any mistake line', () => {
  const hookOnly = pkgOf([scene('a', 'hook', 'Ye galti mat karo.'), scene('b', 'explanation', 'Widget ko khol kar settings dekho.'), scene('c', 'cta', 'Follow karo.')]);
  assert.equal(detectMistake(hookOnly).found, false);
});

test('detectLoop: a short line after the CTA that reuses a hook word counts', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Widget tool ka ek simple trick.'), scene('b', 'explanation', 'Settings kholo aur save karo.'), scene('c', 'cta', 'Aise aur tips ke liye follow karo. Ab wapas us widget trick ko dekho.')]);
  const r = detectLoop(pkg);
  assert.equal(r.found, true);
  assert.match(r.line, /widget trick/i);
});

test('detectLoop: a loop cue word counts even without a shared word', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Widget tool ka ek simple trick.'), scene('c', 'cta', 'Follow karo. Ab pehli line phir se suno.')]);
  assert.equal(detectLoop(pkg).found, true);
});

test('detectLoop: CTA as the last line, or an unrelated line after it, is not a loop', () => {
  const noLine = pkgOf([scene('a', 'hook', 'Widget tool ka ek simple trick.'), scene('c', 'cta', 'Settings save karo. Follow karo.')]);
  assert.equal(detectLoop(noLine).found, false);
  const unrelated = pkgOf([scene('a', 'hook', 'Widget tool ka ek simple trick.'), scene('c', 'cta', 'Follow karo. Kal milte hain naye video mein.')]);
  assert.equal(detectLoop(unrelated).found, false);
});

test('detectLoop: more than two lines after the CTA is not one short closing line', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Widget tool ka ek simple trick.'), scene('c', 'cta', 'Follow karo. Widget trick yaad rakho. Widget trick phir se try karo. Widget trick bhi dekho.')]);
  assert.equal(detectLoop(pkg).found, false);
});

test('detectBanned finds fear/shock words, hype words and "watch till the end" promises, and reports where', () => {
  const pkg = pkgOf([
    scene('a', 'hook', 'Ye shocking widget secret dekho.'),
    scene('b', 'explanation', 'Video end tak dekho, kaam ki baat aayegi.'),
    scene('c', 'cta', 'Please watch till the end. Ye game-changer hai.'),
  ]);
  const b = detectBanned(pkg);
  assert.ok(b.fear.includes('shocking'));
  assert.ok(b.hype.includes('secret'));
  assert.ok(b.hype.some((w) => /game.changer/i.test(w)));
  assert.equal(b.watchEnd.length, 2);
  assert.equal(b.total, b.fear.length + b.hype.length + b.watchEnd.length);
});

test('detectBanned is quiet on a clean script and does not match inside other words', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Widget kholne ka asaan tareeka.'), scene('b', 'explanation', 'Endpoint ko last mein check karo, secretary se mat poochho.'), scene('c', 'cta', 'Follow karo.')]);
  assert.deepEqual(detectBanned(pkg), { fear: [], hype: [], watchEnd: [], total: 0 });
});

test('scoreScript returns quality, rules, the three features, banned hits, words and seconds', () => {
  const pkg = pkgOf([
    scene('a', 'hook', 'Aap widget kholte ho aur kaam atak jata hai.'),
    scene('b', 'explanation', 'Aksar log galti karte hain, save nahi karte.'),
    scene('c', 'cta', 'Follow karo. Ab wapas widget wali baat dekho.'),
  ]);
  const frozen = structuredClone(pkg);
  const s = scoreScript(pkg, { wordsPerSecond: 2 });
  assert.deepEqual(pkg, frozen);
  assert.equal(typeof s.quality.pass, 'boolean');
  assert.ok(Array.isArray(s.quality.warnings));
  assert.equal(typeof s.rules.pass, 'boolean');
  assert.ok(Array.isArray(s.rules.findings));
  assert.deepEqual(Object.keys(s.features).sort(), ['loop', 'mistake', 'relate']);
  assert.equal(s.features.relate, true);
  assert.equal(s.features.mistake, true);
  assert.equal(s.features.loop, true);
  assert.equal(s.banned.total, 0);
  assert.deepEqual(s.marks, []);
  assert.equal(s.words, 25);
  assert.equal(s.seconds, Math.round(25 / 2));
});

test('detectMarks finds notes and emphasis marks that would be read out: // notes, *word*, [brackets]', () => {
  const pkg = pkgOf([
    scene('a', 'hook', 'Ye 70GB file maine compare kiya // *surprising*.'),
    scene('b', 'explanation', 'Phir [pause] result dekho.'),
    scene('c', 'cta', 'Follow karo.'),
  ]);
  assert.deepEqual(detectMarks(pkg), ['//', '*surprising*', '[pause]']);
  assert.deepEqual(scoreScript(pkg).marks, ['//', '*surprising*', '[pause]']);
});

test('detectMarks is quiet on plain spoken lines (a URL slash, a math star or 2*3 is not a mark)', () => {
  const pkg = pkgOf([scene('a', 'hook', 'Site kholo, 2*3 jitna simple.'), scene('b', 'explanation', 'Settings ke andar jao, phir save karo.'), scene('c', 'cta', 'Follow karo.')]);
  assert.deepEqual(detectMarks(pkg), []);
});
