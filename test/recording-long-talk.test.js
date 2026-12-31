// Room for a long talk: a video made from his recording holds 1,600 letters in a point and a 2,400 delivery cue; every
// other video keeps 400 and 700. Made-up words only.
import { defaultSettings, freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { packageFromRecording, packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { validatePackage } from '../src/content/package-schema.js';
import { autoCue, withDelivery } from '../src/content/delivery.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { mergeRetakes, sentencesFromWords } from '../src/edit/transcript-sentences.js';
import { buildInputs } from '../src/content/edit-propose/inputs.js';
import { makeCtx, makeProject } from './edit-propose-fixture.js';
import { take } from './first-edit-helpers.js';

const settings = Object.freeze(defaultSettings());
const placeholder = () => placeholderPackage({ title: 'My recording', language: 'hinglish', settings });
const keep = { use: true, reason: null, sameAs: null };
const VOCAB = ['dukaan', 'invoice', 'printer', 'grahak', 'paisa', 'report', 'bill', 'safai', 'subah', 'shaam', 'offer', 'stock', 'camera', 'phone', 'message', 'register', 'galla', 'counter', 'rasid', 'udhaar'];
// Every sentence has its own words, so none reads as another telling.
const sentence = (i, n = 11) => Array.from({ length: n }, (_, j) => `${VOCAB[(i * 7 + j * 3) % VOCAB.length]}${String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26), 97 + j)}`).join(' ');
const talk = (count, n) => take('a', Array.from({ length: count }, (_, i) => sentence(i, n)));
const lengths = (pkg) => pkg.scenes.map((s) => s.narration.length);
const saves = (pkg) => {
  const check = validatePackage(withDelivery(pkg));
  assert.ok(check.ok, JSON.stringify(check.issues?.slice(0, 5)));
  return check.value;
};
const fromRecording = (t) => packageFromRecording(placeholder(), { takeId: t.id, words: t.words, sentences: mergeRetakes(sentencesFromWords(t.words), t.words) });

/** A valid package whose second point says `letters` letters, with the delivery cue of `cueLetters` if given. */
function withPoint(method, letters, cueLetters = 0) {
  const base = withDelivery(placeholder());
  const narration = 'ab '.repeat(Math.ceil(letters / 3)).slice(0, letters - 1) + 'c';
  const cue = cueLetters ? narration + ' /'.repeat(Math.ceil((cueLetters - letters) / 2)) : autoCue(narration);
  const scenes = base.scenes.map((s, i) => (i === 1 ? { ...s, narration, delivery: { ...s.delivery, cue } } : s));
  return { ...base, scenes, generation: { ...base.generation, method, provider: method === 'manual' ? 'recording' : 'gemini' } };
}
const paths = (pkg) => (validatePackage(pkg).issues ?? []).map((i) => i.path);

test('in a video made from his recording one point can hold the whole talk: 16,500 letters, and a cue of 25,000', () => {
  assert.deepEqual(paths(withPoint('manual', 16500)), []);
  assert.ok(paths(withPoint('manual', 16501)).includes('scenes.1.narration'));
  assert.ok(withPoint('manual', 16000, 24000).scenes[1].delivery.cue.length > 23000);
  assert.deepEqual(paths(withPoint('manual', 16000, 24000)), []);
  assert.ok(paths(withPoint('manual', 16000, 25200)).includes('scenes.1.delivery.cue'));
});

test('every other video keeps 400 letters in a point and a cue of 700', () => {
  assert.deepEqual(paths(withPoint('ai', 400)), []);
  assert.deepEqual(paths(withPoint('ai', 401)), ['scenes.1.narration']);
  assert.deepEqual(paths(withPoint('template', 401)), ['scenes.1.narration']);
  assert.deepEqual(paths(withPoint('ai', 400, 702)), ['scenes.1.delivery.cue']);
});

test('a long talk becomes a package: today\'s points where they fit, else points of up to 1,600 letters', () => {
  const long = talk(90, 9);
  assert.ok(long.words.map((w) => w.text).join(' ').length > 4000, 'more than 10 points of 400 letters hold');
  const pkg = saves(fromRecording(long));
  assert.ok(pkg.scenes.length >= 3 && pkg.scenes.length <= 10);
  assert.ok(lengths(pkg).every((n) => n <= 1600), lengths(pkg).join(','));
  assert.equal(pkg.takePlan.lines.filter((l) => l.status === 'kept').length, 90);
  assert.ok(lengths(saves(fromRecording(talk(30, 9)))).every((n) => n <= 400), 'a talk that fits is cut as before');
});

test('a long first edit is saved as a version, and saved again after every asked line is cut', () => {
  const takes = [talk(80, 10)];
  const answer = Array.from({ length: 80 }, (_, i) => (i % 9 === 4 ? { use: false, reason: 'aside', sameAs: null } : keep));
  const pkg = packageFromTakes(placeholder(), { takes, edit: firstEdit({ takes, answer }) });
  assert.ok(pkg.takePlan.marks.length >= 8, `${pkg.takePlan.marks.length} asked`);
  assert.ok(Math.max(...lengths(pkg)) > 400);
  const db = freshDb();
  const item = createContentItem(db, { title: pkg.topic.title, series: pkg.topic.series, pillar: pkg.topic.pillar });
  addVersion(db, item.id, pkg, { createdBy: 'recording' });
  const saved = currentVersion(db, item.id).package;
  const cut = saved.takePlan.marks.reduce((project, m) => applyEditorCommand(project, { type: 'line.decision', lineId: m.lineId, decision: 'drop' }).project, createEditProject(saved)).package;
  addVersion(db, item.id, cut, { createdBy: 'you' });
  const after = currentVersion(db, item.id);
  assert.equal(after.version_no, 2);
  assert.ok(cut.takePlan.marks.every((m) => after.package.takePlan.lines.find((l) => l.id === m.lineId).decision === 'drop'));
});

test('a change suggestion reads the whole point of a recording, and 400 letters of any other video', () => {
  const read = (method, provider) => {
    const project = structuredClone(makeProject());
    project.package.generation = { ...project.package.generation, method, provider };
    const scene = project.package.scenes[0];
    scene.narration = 'long '.repeat(300).trim();
    // What a recording says is read from the heard words of its kept sentences: here the point is one long one.
    const line = project.package.takePlan.lines.find((l) => l.sceneId === scene.id);
    project.package.takePlan = { ...project.package.takePlan, wordCuts: [], lines: [{ ...line, status: 'kept', text: scene.narration }] };
    const step = (line.end - line.start) / 300;
    const words = Array.from({ length: 300 }, (_, i) => ({ text: 'long', start: line.start + i * step, end: line.start + (i + 1) * step }));
    const ctx = makeCtx();
    return buildInputs(project, { ...ctx, takes: { ...ctx.takes, [line.takeId]: { ...ctx.takes[line.takeId], words } } }, 'cut the slips in point 1').points[0].narration.length;
  };
  assert.equal(read('manual', 'recording'), 1499);
  assert.ok(read('ai', 'gemini') <= 400);
});
