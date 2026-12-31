// Which videos start with the paper strip (capfx/new-video.js): a video made from now on, where he has chosen no caption look of his own. A video
// made before keeps what it has, and no setting of his is changed. Also: Word pop knows every word the script's stress rule can pick.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { createRecording } from '../src/content/recording-start.js';
import { packageFromRecording } from '../src/content/recording-package.js';
import { scriptContent } from '../src/scripting/generate.js';
import { skeletonPackage } from '../src/scripting/template.js';
import { STRESS_TIERS } from '../src/content/delivery.js';
import { applyEditorCommand, createEditProject } from '../src/content/edit-project.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { keptOf, useKept } from '../public/v5/features/edit/keep.view.js';
import { choseOwn, hasOwn } from '../public/v5/features/edit/keep.view.js';
import { lookForNewVideo, withCaptionLook } from '../public/v5/features/edit/capfx/new-video.js';
import { NEGATIONS, popIndexes, UNSHOWN } from '../public/v5/features/edit/capfx/important.js';

const NONE = { has: () => false, get: async () => null };
const captionsOf = (db, id) => currentVersion(db, id).package.editSettings?.captions;
const withCaptions = (captions) => ({ production: { captions } });
const scripted = async (db, settings, contentId) => scriptContent({ db, secrets: NONE, settings, contentId, actor: 'owner' });
const newItem = (db) => createContentItem(db, { title: 'A made-up video', series: 'ai-in-30', pillar: 'tutorial', language: 'en', platforms: ['youtube'] });

test('the look of a new video: paper, unless he has said how his captions look', () => {
  for (const given of [undefined, {}, { highlightStyle: 'colour' }, { highlightStyle: 'colour', highlightWord: true, style: 'chunk' }]) {
    assert.equal(lookForNewVideo(withCaptions(given)), 'paper', JSON.stringify(given));
  }
  for (const given of [{ highlightStyle: 'box' }, { highlightStyle: 'none' }, { highlightStyle: 'pop' }, { highlightWord: false }, { style: 'kinetic' }]) {
    assert.equal(lookForNewVideo(withCaptions(given)), null, JSON.stringify(given));
  }
});

test('a first script is stamped; written again it keeps the look, and a video made before is left as it was', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = newItem(db);
  await scripted(db, settings, item.id);
  assert.deepEqual(captionsOf(db, item.id), { highlightStyle: 'paper' });
  const chosen = currentVersion(db, item.id).package;
  addVersion(db, item.id, { ...chosen, editSettings: { ...chosen.editSettings, captions: { highlightStyle: 'box' } } }, { createdBy: 'owner', actor: 'owner' });
  await scripted(db, settings, item.id);
  assert.deepEqual(captionsOf(db, item.id), { highlightStyle: 'box' }, 'his choice stays through a rewrite');

  const old = newItem(db); // stored before the new looks: no look of its own
  addVersion(db, old.id, skeletonPackage('A made-up video', settings, 'ai-in-30'), { createdBy: 'owner', actor: 'owner' });
  await scripted(db, settings, old.id);
  assert.equal(captionsOf(db, old.id), undefined, 'a video made before has no look written into it');
});

test('a new recording starts with the paper strip, keeps it when his words become the lines, and his own look is respected', () => {
  const db = freshDb();
  const made = createRecording(db, settingsFor(db), { title: 'A made-up recording' });
  assert.deepEqual(captionsOf(db, made.contentId), { highlightStyle: 'paper' });
  const words = 'Aaj hum ek nayi cheez dekhenge. Phir usko try karenge. Aakhir mein result bataunga.'.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.35 }));
  const sentences = [[0, 6], [6, 10], [10, 14]].map(([from, to]) => ({ text: words.slice(from, to).map((w) => w.text).join(' '), from, to: to - 1, start: words[from].start, end: words[to - 1].end }));
  const heard = packageFromRecording(currentVersion(db, made.contentId).package, { takeId: 'ast_take1', words, sentences });
  assert.equal(heard.editSettings.captions.highlightStyle, 'paper');

  const own = createRecording(db, settingsFor(db, { production: { captions: { highlightStyle: 'underline' } } }), { title: 'Another' });
  assert.equal(captionsOf(db, own.contentId), undefined);
});

test('a package that names its look keeps it, and nothing is changed in place', () => {
  const pkg = Object.freeze({ editSettings: Object.freeze({ captions: Object.freeze({ fontSize: 91 }) }) });
  const stamped = withCaptionLook(pkg, withCaptions({}), { isNew: true });
  assert.deepEqual(stamped.editSettings.captions, { fontSize: 91, highlightStyle: 'paper' });
  assert.equal(withCaptionLook(stamped, withCaptions({}), { isNew: true }), stamped);
  assert.equal(withCaptionLook(pkg, withCaptions({}), { isNew: false, prior: pkg }), pkg, 'the one before had no look');
});

test('the look every new video starts with is not one he gave it, so what he kept is still offered', () => {
  const stamped = { editSettings: { captions: { highlightStyle: 'paper' } } };
  assert.equal(choseOwn(stamped), false);
  assert.equal(hasOwn(stamped), true, 'it can still be kept under a name');
  assert.equal(choseOwn({ editSettings: { captions: { highlightStyle: 'paper', fontSize: 91 } } }), true);
  assert.equal(choseOwn({ editSettings: { captions: { highlightStyle: 'slide' } } }), true);
  assert.equal(choseOwn({ editSettings: { ...stamped.editSettings, music: { volume: 0.2 } } }), true);
});

test('Word pop knows every word the stress rule of a script can pick: it pops it, or has said it is not one to show', () => {
  const strong = new Set(['kabhi', 'galat', 'wrong', 'stop', 'asli', 'gayab', 'free', 'teen', 'chaar', 'paanch', 'dus']); // words that carry what is said
  const unsorted = STRESS_TIERS.flat().filter((w) => !UNSHOWN.has(w) && !NEGATIONS.has(w) && !strong.has(w));
  assert.deepEqual(unsorted, [], 'a new word of the stress rule must be sorted here too');
  const cued = (cue) => ({ sentences: [{ keys: cue.split(' '), stress: 1 }], onScreen: new Set() });
  assert.deepEqual([...popIndexes(['yeh', 'free', 'hai'], cued('yeh free hai'))], [1]);
  assert.deepEqual([...popIndexes(['yeh', 'sirf', 'hai'], cued('yeh sirf hai'))], []);
});

test('a look he kept from a video that names no style stays Yellow word, or the style of his Setup, on a new video', () => {
  const db = freshDb('looks-kept');
  const base = settingsFor(db, {});
  const made = (captions) => ({ ...packageFromIdea(getIdea('counter-arguments'), base), ...(captions ? { editSettings: { captions } } : {}) });
  const used = (kept, target) => applyEditorCommand(createEditProject(target), useKept({ settings: keptOf(made(kept)).settings })).project.package;
  const older = { fontSize: 91, maxLines: 1 }; // made before the looks: no style named
  for (const [setup, look] of [['colour', 'colour'], ['box', 'box']]) {
    const settings = { ...base, production: { ...base.production, captions: { ...base.production.captions, highlightStyle: setup } } };
    const after = used(older, made({ highlightStyle: 'paper' }));
    assert.equal(captionStyle(after, settings).style, look, `his Setup says ${setup}`);
    assert.equal(after.editSettings.captions.fontSize, 91, 'with the size he kept');
  }
  // opposite: a look that names its style is used as named, and what keeps no captions leaves them alone
  assert.equal(used({ highlightStyle: 'slide' }, made({ highlightStyle: 'paper' })).editSettings.captions.highlightStyle, 'slide');
  const sounds = applyEditorCommand(createEditProject(made({ highlightStyle: 'paper' })), { type: 'preset.apply', editSettings: { music: { volumeDb: -20 } } }).project.package;
  assert.equal(sounds.editSettings.captions.highlightStyle, 'paper');
  assert.equal(used(older, made({ highlightStyle: 'pop' })).editSettings.captions.highlightStyle, 'pop', 'a style he chose on the new video is his, as before');
});
