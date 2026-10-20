// Two QC checks from review 125 (20 Oct 2026): frame one (a face or movement, a promise on screen, no greeting) and
// the YouTube title (the topic in the first 40 characters Shorts show). Both are advice: they warn, never fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { GREETING, firstFrameCheck } from '../src/qc/first-frame.js';
import { mainKeywords, titleKeywordCheck } from '../src/qc/title.js';

const settings = defaultSettings();
const base = () => packageFromIdea(getIdea('agents-explained'), settings);
const opening = (pkg, narration) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, narration } : s)) });
const withMotion = (motion) => ({ ...settings, production: { ...settings.production, motion } });
const titled = (pkg, title, tags = pkg.platforms.youtube.tags) => ({ ...pkg, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, title, tags } } });

test('a greeting first is caught in English, Hinglish and Hindi; a hook that only sounds close is not', () => {
  for (const t of ['Namaste doston, aaj baat karte hain AI ki', 'Hello everyone! Aaj ki baat', 'Hi guys, quick one', 'Toh doston, kya aap jaante ho', 'Welcome back to the channel', 'Aaj ki video mein 3 tricks', 'In this video I show you', 'Guys, ye dekho', 'नमस्ते दोस्तों, आज']) {
    assert.ok(GREETING.test(t), t);
  }
  for (const t of ['Aapka WhatsApp kal se band?', 'Dost ne pucha: ChatGPT free hai?', 'Everyone uses ChatGPT wrong', 'History mein pehli baar', 'Hindi mein bolo', 'Heyday of AI is over']) {
    assert.ok(!GREETING.test(t), t);
  }
});

test('frame one: a greeting, a still card, a missing promise line each warn; a moving card or his face with the line passes', () => {
  const pkg = base();
  const still = firstFrameCheck(pkg, withMotion('subtle'));
  assert.equal(still.status, 'warn');
  assert.match(still.detail, /still card/);
  const moving = firstFrameCheck(pkg, withMotion('dynamic'));
  assert.equal(moving.status, 'pass', moving.detail);
  assert.match(moving.detail, /moving hook card/);
  const greeted = firstFrameCheck(opening(pkg, 'Namaste doston, aaj ek kaam ki baat'), withMotion('dynamic'));
  assert.equal(greeted.status, 'warn');
  assert.match(greeted.detail, /greeting \("Namaste doston/);
  const face = firstFrameCheck({ ...pkg, presenter: { mode: 'camera', assetId: 'ast_x' } }, withMotion('none'));
  assert.equal(face.status, 'pass', 'his face opens the video, whatever the card motion');
  assert.match(face.detail, /your face/);
  const clip = firstFrameCheck({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, broll: { kind: 'page', assetId: 'ast_p' } } : s)) }, withMotion('none'));
  assert.equal(clip.status, 'pass', 'a clip that plays from the start is movement');
  const noLine = firstFrameCheck({ ...pkg, scenes: pkg.scenes.map((s, i) => (i === 0 ? { ...s, visual: { ...s.visual, headline: '' } } : s)) }, withMotion('dynamic'));
  assert.equal(noLine.status, 'warn');
  assert.match(noLine.detail, /no promise line/);
});

test('YouTube title: a topic word in the first 40 characters passes; one only after them warns and names the words', () => {
  const pkg = base();
  assert.ok(mainKeywords(pkg).length > 0);
  const good = titleKeywordCheck(titled(pkg, 'AI agents vs workflows: kaunsa kab use karein?', ['ai agents', 'workflow automation']));
  assert.equal(good.status, 'pass', good.detail);
  assert.match(good.detail, /"agents"/);
  const late = titleKeywordCheck(titled(pkg, 'Ye ek galti 90% log karte hain jab bhi wo AI agents use karte hain', ['ai agents']));
  assert.equal(late.status, 'warn');
  assert.match(late.detail, /Shorts show "Ye ek galti 90% log karte hain jab bhi w…"/, 'the 40 characters Shorts show, cut as they are');
  assert.match(late.detail, /"agents"/);
  assert.match(late.fix, /^Start the title with the topic, e\.g\. "agents …"/);
  const plural = titleKeywordCheck(titled(pkg, 'Agent vs workflow, simple mein', ['ai agents']));
  assert.equal(plural.status, 'pass', '"agents" finds "agent"');
  const hindi = titleKeywordCheck(titled({ ...pkg, topic: { ...pkg.topic, title: 'एजेंट क्या है' } }, 'एजेंट क्या है? 30 सेकंड में', []));
  assert.equal(hindi.status, 'pass', 'Devanagari words stay whole');
  const none = titleKeywordCheck(titled({ ...pkg, topic: { ...pkg.topic, title: 'AI is it?' } }, 'Kuch bhi', []));
  assert.equal(none.status, 'pass');
  assert.match(none.detail, /No topic words/);
});
