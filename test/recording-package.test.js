// P1C, PR C1: the package of a recording-first video (src/content/recording-package.js). Before he records it is a
// placeholder: 3 face points, marked as made from his recording, with no "[EDIT]" marks (QC blocks those). After the
// transcription his own sentences become the script: 3 to 10 points cut at his longest pauses, the first sentence the
// hook, and a lines plan that pins every line to exactly where he said it. Pure: new objects, inputs never changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { isRecordingOrigin, packageFromRecording, placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { scriptLines } from '../src/edit/lines.js';
import { mergeRetakes, sentencesFromWords } from '../src/edit/transcript-sentences.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { contentChecks } from '../src/qc/checks.js';
import { getIdea } from '../src/research/ideas.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';
import { missed, take } from './first-edit-helpers.js';

const TAKE = 'ast_take1';
const settings = Object.freeze(defaultSettings());

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
const placeholder = () => deepFreeze(placeholderPackage({ title: 'My recording', language: 'hinglish', settings }));
const valid = (pkg) => {
  const check = validatePackage(withDelivery(pkg));
  assert.ok(check.ok, JSON.stringify(check.issues?.slice(0, 5)));
  return check.value;
};
/** Words said one after another: each [sentence, pause after], 0.3 s a word, 0.1 s between words. */
function spoken(list) {
  const out = [];
  let t = 0.4;
  for (const [sentence, pause] of list) {
    const parts = sentence.split(' ');
    parts.forEach((text, k) => {
      out.push({ text, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 });
      t += 0.3 + (k === parts.length - 1 ? pause : 0.1);
    });
  }
  return deepFreeze(out);
}
const fromWords = (words) => deepFreeze(mergeRetakes(sentencesFromWords(words), words));

test('the placeholder is a valid package: 3 face points, made from his recording, no [EDIT] marks', () => {
  const pkg = placeholder();
  valid(pkg);
  assert.equal(pkg.scenes.length, 3);
  assert.ok(pkg.scenes.every((s) => s.layout === 'face'));
  assert.equal(pkg.scenes[0].role, 'hook');
  assert.deepEqual([pkg.generation.method, pkg.generation.provider], ['manual', 'recording']);
  assert.equal(pkg.language, 'hinglish');
  assert.equal(pkg.topic.title, 'My recording');
  assert.ok(!JSON.stringify(pkg).includes('[EDIT]'));
  assert.equal(pkg.disclosures.syntheticVoice, false, 'his own voice');
  assert.equal(isRecordingOrigin(pkg), true);
  assert.equal(isRecordingOrigin(packageFromIdea(getIdea('counter-arguments'), settings)), false, 'a script video is not one');
  assert.equal(isRecordingOrigin(null), false);
});

test('the 60 s recording: every line kept (coverage >= 0.95), pinned to its sentence, first sentence the hook', () => {
  const sentences = fromWords(FIXTURE_WORDS);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words: FIXTURE_WORDS, sentences }));
  const lines = scriptLines(pkg);
  assert.equal(lines.length, sentences.length, 'one line per sentence');
  assert.deepEqual(lines.map((l) => l.text), sentences.map((s) => s.text));
  const plan = pkg.takePlan;
  assert.equal(plan.engine, 'lines');
  assert.equal(plan.lines.length, sentences.length);
  assert.ok(plan.lines.every((l) => l.status === 'kept' && l.takeId === TAKE && l.coverage >= 0.95), JSON.stringify(plan.lines.filter((l) => l.status !== 'kept' || l.coverage < 0.95)));
  assert.deepEqual(plan.lineChoices, lines.map((l, i) => ({ lineId: l.id, takeId: TAKE, start: sentences[i].start, end: sentences[i].end })));
  assert.equal(pkg.hooks[pkg.recommendedHook].text, sentences[0].text);
  assert.ok(pkg.scenes.every((s) => s.layout === 'face'));
  assert.ok(isRecordingOrigin(pkg), 'still marked as made from his recording');
  assert.ok(plan.leftOut.some((x) => x.takeId === TAKE && x.start < sentences[2].start), 'the false start is left out of the lines');
});

test('points are cut at his longest pauses', () => {
  const sentences = fromWords(FIXTURE_WORDS);
  const pkg = packageFromRecording(placeholder(), { takeId: TAKE, words: FIXTURE_WORDS, sentences });
  assert.ok(pkg.scenes.length >= 3 && pkg.scenes.length <= 5, `${pkg.scenes.length} points for about 900 characters`);
  const sceneOf = new Map(scriptLines(pkg).map((l, i) => [i, l.sceneId]));
  const gaps = sentences.slice(1).map((s, i) => ({ gap: s.start - sentences[i].end, cut: sceneOf.get(i) !== sceneOf.get(i + 1) }));
  const smallestCut = Math.min(...gaps.filter((g) => g.cut).map((g) => g.gap));
  const largestKept = Math.max(...gaps.filter((g) => !g.cut).map((g) => g.gap));
  assert.ok(smallestCut >= largestKept, `${smallestCut} >= ${largestKept}`);
});

test('2 sentences still make 3 points (the longer sentence is cut in two); fewer than 3 words is refused', () => {
  const words = spoken([['Hi dosto aaj ek naya AI tool dekhte hain.', 0.8], ['Link description mein hai.', 0.4]]);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) }));
  assert.equal(pkg.scenes.length, 3);
  assert.equal(scriptLines(pkg).length, 3);
  assert.ok(pkg.takePlan.lines.every((l) => l.status === 'kept'));
  const tiny = spoken([['Hi dosto.', 0.4]]);
  assert.throws(() => packageFromRecording(placeholder(), { takeId: TAKE, words: tiny, sentences: fromWords(tiny) }), (e) => e.status === 422 && /too short/i.test(e.message));
});

// Words of varied sentences: consecutive ones share little, so none reads as a retake of the one before.
const VOCAB = ['aaj', 'tool', 'naya', 'video', 'kaam', 'free', 'step', 'phone', 'laptop', 'jaldi', 'result', 'galti', 'sahi', 'option', 'button', 'screen',
  'prompt', 'answer', 'sawaal', 'jawab', 'chhota', 'bada', 'pehle', 'baad', 'kaafi', 'bilkul', 'shayad', 'zaroor', 'kabhi', 'hamesha', 'seedha', 'ulta'];
const varied = (i, n) => `${Array.from({ length: n }, (_, j) => VOCAB[(i * 11 + j * 5) % VOCAB.length]).join(' ')}.`;

test('60 sentences make at most 10 points and at most 200 lines, each point under 400 characters', () => {
  const list = Array.from({ length: 60 }, (_, i) => [varied(i, 7), i % 7 === 6 ? 1.5 : 0.8]);
  const words = spoken(list);
  const sentences = fromWords(words);
  assert.equal(sentences.length, 60);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words, sentences }));
  assert.ok(pkg.scenes.length >= 3 && pkg.scenes.length <= 10, `${pkg.scenes.length} points`);
  assert.ok(pkg.scenes.every((s) => s.narration.length <= 400));
  assert.ok(pkg.takePlan.lines.length <= 200);
  assert.equal(pkg.takePlan.lineChoices.length, 60);
  assert.ok(pkg.takePlan.lines.every((l) => l.status === 'kept'), 'every line kept');
});

test('a recording too long for 10 points is refused in plain words', () => {
  const list = Array.from({ length: 190 }, (_, i) => [varied(i, 17), 0.8]); // over 10 points of 1,600 letters
  const words = spoken(list);
  assert.equal(fromWords(words).length, 190);
  assert.throws(() => packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) }), (e) => e.status === 422 && /too long/i.test(e.message) && /10 parts/.test(e.message));
});

test('more than 400 sentences is refused with the real limit', () => {
  const list = Array.from({ length: 401 }, (_, i) => [varied(i, 3), 0.8]);
  const words = spoken(list);
  assert.equal(fromWords(words).length, 401);
  assert.throws(() => packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) }), (e) => e.status === 422 && /400 sentences/.test(e.message));
});

test('a first sentence over 120 characters: the hook is cut at a word, with no "…", and passes the QC hook check', () => {
  const first = Array.from({ length: 20 }, (_, i) => `${VOCAB[i]}${i}`).join(' ');
  assert.ok(first.length > 120 && first.length < 200, `${first.length}`);
  const words = spoken([[`${first}.`, 0.8], ['Ab dekhte hain kaise kaam karta hai.', 0.8], ['Follow karna mat bhoolna dosto.', 0.4]]);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) }));
  const hook = pkg.hooks[pkg.recommendedHook].text;
  assert.ok(hook.length <= 120 && !hook.includes('…'), hook);
  assert.ok(first.startsWith(hook) && first[hook.length] === ' ', 'cut at a word boundary');
  assert.ok(pkg.scenes[0].narration.startsWith(hook));
  const qc = contentChecks(pkg, { settings }).filter((c) => c.id === 'hook.matches');
  assert.ok(qc.length && qc.every((c) => c.status !== 'fail'), JSON.stringify(qc));
});

test('points never go over 400 characters, even when his pauses fall badly', () => {
  // Three long sentences said close together, then nine short ones with long pauses: cutting only at the longest
  // pauses would leave the three long ones in one point (over 400 characters).
  const long = (i) => `${Array.from({ length: 19 }, (_, j) => `${VOCAB[(i * 7 + j) % VOCAB.length]}${i}x${j}`).join(' ')}.`;
  const list = [[long(1), 0.75], [long(2), 0.75], [long(3), 2.5], ...Array.from({ length: 9 }, (_, i) => [`Chhota ${VOCAB[i]} line${i}.`, 2 + i / 10])];
  const words = spoken(list);
  const sentences = fromWords(words);
  assert.equal(sentences.length, 12);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words, sentences }));
  assert.ok(pkg.scenes.length >= 3 && pkg.scenes.every((s) => s.narration.length <= 400), pkg.scenes.map((s) => s.narration.length).join(','));
});

test('what nobody understood is a line at its place here too, left out and asked about; no point is made of it alone', () => {
  const said = ['aaj dukaan ke ek kaam ki baat', 'printer subah saaf karna zaroori hai', 'grahak ko bill turant milta', 'agle hafte phir milenge dosto'];
  const { words } = take(TAKE, [missed(3), said[0], said[1], missed(14), missed(2), said[2], said[3], missed(5)]);
  const pkg = valid(packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) }));
  const { lines, marks, lineChoices } = pkg.takePlan;
  const out = lines.filter((l) => l.status === 'dropped');
  assert.deepEqual(lines.map((l) => l.text), ['(not understood)', said[0], said[1], '(not understood)', '(not understood)', said[2], said[3], '(not understood)'].map((s) => `${s}.`));
  assert.deepEqual([out.length, out.every((l) => l.text === '(not understood).' && l.decision === 'drop')], [4, true]);
  assert.deepEqual(marks, out.map((l) => ({ lineId: l.id, ask: 'unheard' })));
  assert.deepEqual(lineChoices.map((c) => c.start), [0, 1, 8, 14, 15, 16, 21, 26].map((i) => words[i].start));
  assert.ok(pkg.scenes.every((s) => lines.some((l) => l.sceneId === s.id && l.status === 'kept')));
  assert.ok(pkg.hooks[0].text.startsWith(said[0]) && pkg.scenes.slice(1).every((s) => !s.visual.headline.includes('understood')));
});

test('a sentence the lines plan cannot find in the recording is refused early, in plain words', () => {
  const words = spoken([['Hi dosto aaj ek naya tool.', 0.8], ['Ye bilkul free hai.', 0.8], ['Follow karna mat bhoolna.', 0.4]]);
  const sentences = fromWords(words);
  const wrong = deepFreeze(sentences.map((s, i) => (i === 1 ? { ...s, text: 'Kuch aur hi bola gaya tha yahan pe.' } : s)));
  assert.throws(() => packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: wrong }), (e) => e.status === 422 && /could not be found in your recording/.test(e.message));
});

test('inputs are never changed and the result is a new object', () => {
  const base = placeholder();
  const sentences = fromWords(FIXTURE_WORDS);
  const before = JSON.stringify([base, sentences, FIXTURE_WORDS]);
  const pkg = packageFromRecording(base, { takeId: TAKE, words: FIXTURE_WORDS, sentences });
  assert.notEqual(pkg, base);
  assert.equal(JSON.stringify([base, sentences, FIXTURE_WORDS]), before);
});

test('a recording with six sentences of one small word is not refused: each is found where it was said', () => {
  const others = ['dukaan ka invoice nikalta', 'grahak ko paisa milta', 'subah printer saaf karo', 'agle hafte phir milenge', 'naya stock aa gaya', 'phone par message bhejo'];
  const words = spoken(others.flatMap((sentence) => [['lekin.', 1.5], [`${sentence}.`, 1.5]]));
  const pkg = packageFromRecording(placeholder(), { takeId: TAKE, words, sentences: fromWords(words) });
  const alone = pkg.takePlan.lines.filter((l) => l.text === 'lekin.');
  assert.equal(alone.length, 6);
  assert.ok(pkg.takePlan.lines.every((l) => l.status === 'kept'));
  assert.deepEqual(alone.map((l) => l.start), words.filter((w) => w.text === 'lekin.').map((w) => w.start));
});
