// What a sentence shows on screen instead of the script's words: the command, what the Edit screen is told, and the words the
// captions are drawn from. It follows cuts and other takes, and nothing but the captions reads it. Words are made up.
import { defaultSettings } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, parseJson } from '../src/core/util.js';
import { metaForCloud, versionForCloud } from '../src/cloud/bundle.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { captionLinesFor, captionsUnplaced } from '../src/content/caption-lines.js';
import { joinedCaptionWords, markedLines, withMarkedLines } from '../src/content/caption-words.js';
import { besideHidden, onScreenWords, quietIn, withChanged } from '../src/edit/captions.js';
import { captionLimits, pointCues, spokenSentenceCues } from '../src/media/captions.js';
import { layoutFrame } from '../src/media/slides.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { forScreen } from '../src/content/caption-anchor-context.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { planStoryJoin, storyPlan } from '../src/content/story-plan.js';
import { miniPackage } from '../src/content/editor-window-preview.js';
import { renderFingerprintInput } from '../src/content/package-schema.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { windowFixture, LINES } from './editor-window-fixture.js';
import { baseProject } from './edit-diff-helpers.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
const textOf = (list) => list.map((w) => w.text).join(' ');
const LIMITS = captionLimits(defaultSettings(), layoutFrame(defaultSettings()));

/** One take saying the points, 0.4 s a word, a pause between sentences. */
function said() {
  let t = 0.5;
  return LINES.join(' ').split(' ').map((text) => {
    const w = { text, start: r3(t), end: r3(t + 0.4) };
    t += /[.?!]$/.test(text) ? 1.2 : 0.5;
    return w;
  });
}
const WORDS = said();
const at = (text) => WORDS.findIndex((w) => w.text === text);
const LEVELS = (() => {
  const levels = new Float64Array(Math.ceil(WORDS.at(-1).end + 2) * 100).fill(-60);
  for (const w of WORDS) levels.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return levels;
})();

function fixture() {
  const standIn = (name) => { fs.mkdirSync(paths.uploads, { recursive: true }); const f = path.join(paths.uploads, `${newId('take')}-${name}.mp4`); fs.writeFileSync(f, 'take'); return f; };
  const f = windowFixture({ files: { a: { file: standIn('a'), words: WORDS, sha: 'sha-a' }, b: { file: standIn('b'), words: WORDS.map((w) => ({ ...w, start: r3(w.start + 3), end: r3(w.end + 3) })), sha: 'sha-b' } } });
  // the plan as Edit has it: every sentence of the script on the first take
  const { package: pkg0 } = currentVersion(f.db, f.item.id);
  const plan = storyPlan({ scenes: pkg0.scenes, takes: [{ id: f.takeA, words: WORDS, exclude: [] }] });
  addVersion(f.db, f.item.id, { ...pkg0, takePlan: { ...pkg0.takePlan, ...plan, engine: 'lines' } }, { createdBy: 'test' });
  f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id); // the draft of the version before
  let draft = getEditorDraft(f.db, f.item.id);
  const send = (command) => { draft = commandEditorDraft(f.db, f.item.id, draft.rev, command); return draft.project.package; };
  const screen = () => forScreen(f.db, f.item.id, draft).captionLines;
  const pkg = () => draft.project.package;
  const lineOf = (start) => pkg().takePlan.lines.find((l) => l.text.startsWith(start));
  return { ...f, send, screen, pkg, lineOf };
}

/** The joined clip of a draft, as the render reads it: its captions' words and its other words. */
async function joined(f, pkg = f.pkg()) {
  const takeRows = Object.fromEntries(f.db.all("SELECT * FROM assets WHERE kind = 'take_video' AND content_id = ?", f.item.id).map((a) => [a.id, { ...a, meta: parseJson(a.meta_json, {}) }]));
  const { edit, shifts, geometry } = await planStoryJoin({ db: f.db, settings: f.settings, pkg, takeRows, transcriptOf: (t) => t.meta.transcript, log: () => {}, levelsOf: async () => LEVELS, shiftOf: async () => 0 });
  const joinedFrom = { engine: 'lines', segments: geometry.segments, shifts, lines: edit.lines };
  return { joinedFrom, edit, words: edit.words, out: joinedCaptionWords({ db: f.db, pkg, joinedFrom, words: edit.words }) };
}
const caption = (out) => textOf((out.onScreen?.map((p) => p.words) ?? out.words).flat());

test('his words are on screen, timed by the voice; everything else keeps the script', async () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko 1 fake tip bhej di.' });
  const { out } = await joined(f);
  assert.ok(caption(out).startsWith('Claude ne police ko 1 fake tip bhej di. July 18'), caption(out));
  assert.ok(textOf(out.words.flat()).startsWith(LINES[0]), 'cards and effects count the words of the script');
  const one = out.onScreen[0].words.find((w) => w.text === '1');
  const ek = out.words[0].find((w) => w.text === 'ek');
  assert.deepEqual([one.start, one.end], [ek.start, ek.end], 'the new word stands where the old one is said');
});

test('a fix stays when words around it are cut, and the cut words leave it', async () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko 1 fake tip bhej di.' });
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [{ firstWord: at('fake'), lastWord: at('fake') }], cut: true });
  const { out } = await joined(f);
  assert.ok(caption(out).startsWith('Claude ne police ko 1 tip bhej di.'), caption(out));
  const [shown] = f.screen().lines;
  assert.deepEqual([shown.text, shown.mark, shown.check], ['Claude ne police ko 1 tip bhej di.', '1', undefined]);
});

test('a word he cut from the voice and types himself stays on screen, also when another word is cut later', async () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  const cut = (word) => f.send({ type: 'words.cut', takeId: f.takeA, ranges: [{ firstWord: at(word), lastWord: at(word) }], cut: true });
  cut('fake');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko ek fake tip bhej di.' });
  assert.deepEqual([f.screen().lines[0].text, f.screen().lines[0].mark], ['Claude ne police ko ek fake tip bhej di.', 'fake']);
  assert.ok(caption((await joined(f)).out).startsWith('Claude ne police ko ek fake tip bhej di.'));
  cut('ko');
  assert.equal(f.screen().lines[0].text, 'Claude ne police ek fake tip bhej di.');
  assert.ok(caption((await joined(f)).out).startsWith('Claude ne police ek fake tip bhej di.'));
});

test('a word he only wrote another way leaves the screen when it is cut, and he is asked to check', () => {
  const f = fixture();
  f.send({ type: 'caption.line', lineId: f.lineOf('Claude ne').id, text: 'Claude ne police ko ek FAKE, tip bhej di.' });
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [{ firstWord: at('fake'), lastWord: at('fake') }], cut: true });
  assert.deepEqual([f.screen().lines[0].text, f.screen().lines[0].check], ['Claude ne police ko ek tip bhej di.', true]);
});

test('when the word he replaced is cut, the screen asks him to check the caption; put back, it does not', () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  const ek = { firstWord: at('ek'), lastWord: at('ek') };
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko 1 fake tip bhej di.' });
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [ek], cut: true });
  assert.equal(f.screen().lines[0].check, true);
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [ek], cut: false });
  assert.equal(f.screen().lines[0].check, undefined);
});

test('a fix made on a sentence with a cut word asks for a check only when that word comes back', () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  const fake = { firstWord: at('fake'), lastWord: at('fake') };
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [fake], cut: true });
  assert.equal(f.screen().lines[0].text, 'Claude ne police ko ek tip bhej di.');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko 1 tip bhej di.' });
  assert.equal(f.screen().lines[0].check, undefined);
  f.send({ type: 'words.cut', takeId: f.takeA, ranges: [fake], cut: false });
  assert.equal(f.screen().lines[0].check, true, '"fake" is said again and the caption does not have it');
});

test('the sentence from another take keeps the fix, timed by that take', async () => {
  const f = fixture();
  const line = f.lineOf('Claude ne');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Claude ne police ko 1 fake tip bhej di.' });
  f.send({ type: 'line.take', lineId: line.id, takeId: f.takeB, firstWord: 0, lastWord: at('di.') });
  assert.equal(f.lineOf('Claude ne').takeId, f.takeB);
  assert.equal(f.screen().lines.find((l) => l.id === line.id).mark, '1');
  const { out } = await joined(f);
  assert.ok(caption(out).startsWith('Claude ne police ko 1 fake tip bhej di.'), caption(out));
});

test('a hidden sentence shows nothing, the ones beside it stay; shown again it is as before', async () => {
  const f = fixture();
  const line = f.lineOf('July 18');
  const before = JSON.stringify(f.pkg());
  f.send({ type: 'caption.line', lineId: line.id, hide: true });
  const { out } = await joined(f);
  assert.ok(caption(out).startsWith(`${LINES[0]} Aur kisi ko`), caption(out));
  assert.equal(f.screen().lines.find((l) => l.id === line.id).hide, true);
  f.send({ type: 'caption.line', lineId: line.id, hide: false });
  assert.equal(JSON.stringify(f.pkg()), before, 'nothing of it is left in the package');
});

test('the caption before a hidden sentence goes when that sentence starts: it does not stand there in its place', () => {
  const narration = 'One two three four. Five six seven eight. Nine ten eleven twelve.';
  const words = narration.split(' ').map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const line = (n, more = {}) => ({ id: `a:${n}`, sceneId: 'a', start: (n - 1) * 2, end: n * 2 - 0.05, ...more });
  const [point] = onScreenWords({ scenes: [{ id: 'a', narration }], lines: [line(1), line(2, { caption: { hide: true } }), line(3)], words });
  const all = pointCues([point.words], LIMITS, 6);
  const cues = quietIn(all, point.changed);
  assert.deepEqual(cues.map((c) => [c.text, c.start, c.end]), [['One two three four.', 0, 2], ['Nine ten eleven twelve.', 4, 6]]);
  assert.equal(quietIn(all, []), all, 'nothing hidden: the same captions');
  assert.equal(quietIn(all), all);
});

test('no caption runs from before a hidden sentence to after it, also when his words before it end without a full stop', () => {
  const narration = 'One two three four. Five six seven eight. Nine ten eleven twelve.';
  const words = narration.split(' ').map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const line = (n, more = {}) => ({ id: `a:${n}`, sceneId: 'a', start: (n - 1) * 2, end: n * 2, ...more });
  const [point] = onScreenWords({ scenes: [{ id: 'a', narration }], lines: [line(1, { caption: { text: 'One two three four more' } }), line(2, { caption: { hide: true } }), line(3)], words });
  const parts = besideHidden(point.words, point.changed);
  assert.deepEqual(parts.map(textOf), ['One two three four more', 'Nine ten eleven twelve.']);
  const cues = quietIn(pointCues(parts, LIMITS, 6), point.changed);
  assert.deepEqual(cues.map((c) => [c.text, c.start, c.end]), [['One two three four more', 0, 2], ['Nine ten eleven twelve.', 4, 6]]);
  assert.deepEqual(spokenSentenceCues(parts).map((c) => [c.text, c.start, c.end]), [['One two three four more', 0, 2], ['Nine ten eleven twelve.', 4, 5.9]], 'the subtitle file too');
  assert.deepEqual(besideHidden(words, []), [words], 'nothing hidden: one piece');
  assert.deepEqual(besideHidden(words), [words]);
});

test('his words come back when a hidden caption is shown again; put back takes the words away', () => {
  const f = fixture();
  const { id } = f.lineOf('Claude ne');
  f.send({ type: 'caption.line', lineId: id, text: 'Claude ne police ko 1 fake tip bhej di.' });
  f.send({ type: 'caption.line', lineId: id, hide: true });
  f.send({ type: 'caption.line', lineId: id, hide: false });
  assert.equal(f.screen().lines[0].mark, '1');
  f.send({ type: 'caption.line', lineId: id, text: null });
  assert.equal(f.pkg().editSettings, undefined);
  assert.equal(f.screen().lines[0].mark, undefined);
});

test('the words of the script typed by him are his words: a video that shows what he was heard saying needs them kept', async () => {
  const f = fixture();
  f.send({ type: 'caption.line', lineId: f.lineOf('Claude ne').id, text: `  ${LINES[0]} ` });
  assert.deepEqual(f.pkg().editSettings.captions.lines.map((l) => l.text), [LINES[0]]);
  const { out } = await joined(f);
  const heard = [{ text: 'cloud', start: out.onScreen[0].changed[0].start + 0.1, end: out.onScreen[0].changed[0].start + 0.3 }];
  assert.ok(textOf(withChanged(heard, out.onScreen[0].changed)).startsWith('Claude ne'));
});

test('two sentences with the same words are changed one at a time', () => {
  const project = baseProject();
  const [a, b] = project.package.takePlan.lines.filter((l) => l.status === 'kept');
  b.text = a.text;
  const { package: pkg } = applyEditorCommand(project, { type: 'caption.line', lineId: a.id, text: 'Something else' }).project;
  const marks = captionLinesFor(pkg).lines.filter((l) => l.mark !== undefined).map((l) => l.id);
  assert.deepEqual(marks, [a.id]);
});

test('a sentence whose script changed does not get the old fix, and the screen is told', () => {
  const project = baseProject();
  const [line] = project.package.takePlan.lines.filter((l) => l.status === 'kept');
  const fixed = applyEditorCommand(project, { type: 'caption.line', lineId: line.id, text: 'My own words' }).project;
  const rewritten = structuredClone(fixed.package);
  rewritten.takePlan.lines.find((l) => l.id === line.id).text = 'A whole new sentence here';
  const told = captionLinesFor(rewritten);
  assert.equal(told.lines.find((l) => l.id === line.id).text, 'A whole new sentence here');
  assert.deepEqual(told.unused, [{ lineId: line.id, text: 'My own words' }]);
  const after = applyEditorCommand({ package: rewritten }, { type: 'caption.line', lineId: line.id, text: null }).project.package;
  assert.equal(captionLinesFor(after).unused, undefined, 'one press puts it away');
  const send = (p, command) => applyEditorCommand({ package: p }, { type: 'caption.line', lineId: line.id, ...command }).project.package;
  const again = send(rewritten, { text: 'Newer words' });
  assert.deepEqual([captionLinesFor(again).lines.find((l) => l.id === line.id).text, captionLinesFor(again).unused], ['Newer words', undefined], 'new words for the sentence take the place of the old ones');
  assert.equal(captionLinesFor(send(again, { text: null })).lines.find((l) => l.id === line.id).text, 'A whole new sentence here', 'put back is about the words that stand there');
});

test('the render says his captions could not be placed only when that is so, not when the changed sentence is left out', () => {
  const project = baseProject();
  const { id } = project.package.takePlan.lines.find((l) => l.status === 'kept');
  const { package: pkg } = applyEditorCommand(project, { type: 'caption.line', lineId: id, text: 'My own words' }).project;
  assert.equal(captionsUnplaced(pkg, { sentenceTiming: 'heard', onScreen: null }), false, 'joined sentence by sentence: the sentence is simply not in the video');
  assert.equal(captionsUnplaced(pkg, { sentenceTiming: 'pauses' }), true);
  assert.equal(captionsUnplaced(pkg, undefined), true);
  assert.equal(captionsUnplaced(project.package, undefined), false, 'nothing was changed');
  assert.equal(captionsUnplaced({ editSettings: { captions: { lines: [{}], cues: [{}] } } }, undefined), false, 'a list made by hand is shown instead');
});

test('refused: an unknown sentence, empty words, and a video with a caption list made by hand', () => {
  const project = baseProject();
  const { id } = project.package.takePlan.lines.find((l) => l.status === 'kept');
  const run = (command, p = project) => () => applyEditorCommand(p, { type: 'caption.line', ...command });
  assert.throws(run({ lineId: 'nope:1', text: 'x' }), /sentence/i);
  assert.throws(run({ lineId: id, text: '   ' }), /./);
  assert.throws(run({ lineId: id }), /invalid/, 'nothing named');
  const byHand = structuredClone(project);
  byHand.package.editSettings = { captions: { cues: [{ start: 0, end: 2, text: 'By hand' }] } };
  assert.throws(run({ lineId: id, text: 'x' }, byHand), /made by hand/);
});

test('the section preview keeps the fix though its lines are numbered again', async () => {
  const f = fixture();
  const line = f.lineOf('Aur kisi');
  f.send({ type: 'caption.line', lineId: line.id, text: 'Aur kisi ko pata nahi chala!!' });
  const { edit, joinedFrom, words } = await joined(f);
  const mine = edit.lines.filter((l) => l.id === line.id);
  const lines = markedLines(f.db, f.pkg(), { ...joinedFrom, lines: mine });
  const mini = miniPackage(f.pkg(), { ...edit, lines });
  assert.equal(mini.lines[0].id, 'ctx:1', 'the second sentence of its point is the first one of the section');
  const out = joinedCaptionWords({ db: f.db, pkg: mini.pkg, joinedFrom: { ...joinedFrom, lines: mini.lines }, words });
  assert.equal(caption(out), 'Aur kisi ko pata nahi chala!!');
});

/** The same video as the cloud makes it, from what it really gets: no takes, no take plan, and the clip's notes without his words. */
async function inTheCloud(f) {
  const { joinedFrom, words, out } = await joined(f);
  const meta = JSON.parse(metaForCloud(withMarkedLines(f.db, f.pkg(), JSON.stringify({ joinedFrom }))));
  const { package_json: sent } = versionForCloud({ package_json: JSON.stringify(f.pkg()) });
  return { here: out, there: joinedCaptionWords({ db: { get: () => undefined }, pkg: JSON.parse(sent), joinedFrom: meta.joinedFrom, words }) };
}

for (const [name, change] of Object.entries({ typed: { text: 'Claude ne police ko 1 fake tip bhej di.' }, hidden: { hide: true }, 'moved earlier': { shift: -3 } })) {
  test(`a caption he changed is the same in a video made in the cloud: ${name}, without and with a cut word`, async () => {
    const f = fixture();
    f.send({ type: 'caption.line', lineId: f.lineOf('Claude ne').id, ...change });
    const whole = await inTheCloud(f);
    assert.ok(whole.here.onScreen);
    assert.deepEqual(whole.there.onScreen, whole.here.onScreen);
    f.send({ type: 'words.cut', takeId: f.takeA, ranges: [{ firstWord: at('fake'), lastWord: at('fake') }], cut: true });
    const cut = await inTheCloud(f);
    assert.ok(!caption(cut.there).includes('fake'), caption(cut.there));
    assert.deepEqual([cut.there.words, cut.there.onScreen], [cut.here.words, cut.here.onScreen]);
  });
}

test('captions of what he was heard saying get the changed sentence in its place', () => {
  const heard = [{ text: 'Hi', start: 0, end: 0.4 }, { text: 'three', start: 1, end: 1.4 }, { text: 'lakh', start: 1.5, end: 1.9 }, { text: 'Bye', start: 2.2, end: 2.6 }];
  const changed = [{ start: 1, end: 2, words: [{ text: '3 lakh', start: 1, end: 1.9 }] }];
  assert.equal(textOf(withChanged(heard, changed)), 'Hi 3 lakh Bye');
  assert.equal(withChanged(heard, []), heard);
});

test('a video without a change is the same video: same words list, same render key, no onScreen', async () => {
  const f = fixture();
  const { out, joinedFrom } = await joined(f);
  assert.equal(out.onScreen, null);
  assert.equal(markedLines(f.db, f.pkg(), joinedFrom), joinedFrom.lines);
  const plain = f.pkg();
  const fixed = f.send({ type: 'caption.line', lineId: f.lineOf('Claude ne').id, hide: true });
  assert.notDeepEqual(renderFingerprintInput(plain, {}), renderFingerprintInput(fixed, {}), 'a changed caption is another render');
  assert.equal('lines' in withEditSettings(f.settings, fixed).production.captions, false, 'it is no setting of the captions');
  assert.equal(currentVersion(f.db, f.item.id).package.editSettings, undefined);
});
