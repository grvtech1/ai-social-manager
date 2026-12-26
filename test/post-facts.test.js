// A number or date in the title, the caption, a card or a page stamp that neither the video nor its sources say is
// pointed at. It only warns. Every line here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { postFacts, postFactsCheck } from '../src/qc/post-facts.js';

const SOURCE = 'Acme says the Pocket 9 costs $99 and lasts 34 hours. 200,000 people use it. It sold 50 lakh units. Launch: 28 September.';
const evidence = [{ id: 'ev_1', title: 'Acme Pocket 9', summary: '', excerpt: SOURCE }];

/** A package whose narration, claim and source say the figures above; `post` changes what is written beside it. */
function pkg(post = {}) {
  const { title = 'Pocket 9', description = 'What is new?', caption = 'A short look.', scenes = [], cover = 'Pocket 9', factPack } = post;
  return {
    topic: { series: 'AI in 30 Seconds' },
    scenes: [{ id: 'hook', narration: 'Battery 34 ghante chalti hai, aur 7 naye features hain.', visual: { type: 'title', headline: 'Pocket 9' } }, ...scenes],
    claims: [{ id: 'c1', text: 'The camera is 48MP.' }],
    sources: [{ id: 's1', evidenceId: 'ev_1', publisher: 'Acme', title: 'Acme Pocket 9' }],
    cover: { text: cover },
    disclosures: { notes: ['Prices checked on 3 March.'] },
    platforms: { youtube: { title, description }, instagram: { caption } },
    factPack,
  };
}
const found = (post) => postFacts(pkg(post), evidence).map((f) => f.text);

test('a number the video and its sources do not say is named with its place', () => {
  assert.deepEqual(found({ caption: 'Ab 60% sasta!' }), ['The Instagram caption says 60%. The video and its sources do not.']);
  assert.deepEqual(found({ title: 'Pocket 9 sirf $149 mein' }), ['The YouTube title says $149. The video and its sources do not.']);
  assert.deepEqual(found({ description: 'Sale 5 अक्टूबर को' }), ['The YouTube description says 5 अक्टूबर. The video and its sources do not.']);
  assert.deepEqual(found({ cover: '90 लाख बिके' }), ['The cover says 90 लाख. The video and its sources do not.']);
});

test('cards and page stamps changed later are read too', () => {
  const scenes = [{ id: 's1', narration: 'Dekho.', visual: { type: 'stat', value: '72%', label: 'faster' }, broll: { kind: 'page', page: { stamps: [{ text: '$250 OFF' }] } } }];
  assert.deepEqual(found({ scenes }), ['A card in part 2 says 72%. The video and its sources do not.', 'A stamp in part 2 says $250. The video and its sources do not.']);
});

test('the same value written another way is not flagged', () => {
  const right = ['200K log use karte hain', '5M units sold', 'Sirf $99!', '34 hours battery', '48MP camera', 'Launch 28 Sept', '२८ सितंबर को', '50 लाख units', '99 डॉलर', '34 घंटे', '3 reasons to try it', 'Top 5 tips', 'In 2026 this matters'];
  for (const caption of right) assert.deepEqual(found({ caption }), [], caption);
});

test('links, the sources list, chapter lines, hashtags, the AI sentence and the series name are not read', () => {
  const description = [
    'Sources:', '• Acme, "Acme Pocket 9": https://acme.example/2026/77-percent', 'More: www.acme.example/88',
    '0:00 Intro', '1:45 Price', '#top10 #100days', 'Some images are AI-generated and labelled on screen.', 'Prices checked on 3 March.',
  ].join('\n');
  assert.deepEqual(found({ description, title: 'Pocket 9 | AI in 30 Seconds' }), []);
});

test('an example prompt on a card, a paper\'s number and the promised length are not facts', () => {
  const scenes = [
    { id: 's1', narration: 'Yeh likho.', visual: { type: 'prompt', label: 'Prompt', text: 'Explain it like I am 12, in under 100 words.' } },
    { id: 's2', narration: 'Paper dekho.', visual: { type: 'title', headline: 'The paper (arXiv 2005.11401)' } },
  ];
  assert.deepEqual(found({ scenes, title: 'RAG in 30 seconds', cover: '60 second mein samjho' }), []);
});

test('the brand line is the app\'s own, and a fact-pack quote backs a number', () => {
  const description = 'Acme Lab: 60 second mein samjho';
  assert.deepEqual(postFacts(pkg({ description }), evidence, { brand: { name: 'Acme Lab', promise: '60 second mein samjho' } }), []);
  const factPack = { facts: [{ quote: 'It weighs 180 grams.', alsoIn: [{ quote: 'A 180 gram body, 12 GB memory.' }] }] };
  assert.deepEqual(found({ factPack, caption: 'Sirf 180 grams, 12 GB.' }), []);
});

test('a number the sources disagree on is pointed at with the words to use', () => {
  const factPack = { facts: [], numberDisagreements: [{ context: 'battery', values: ['34 hours', '30 hours'], useInstead: 'about 30 hours' }] };
  assert.deepEqual(found({ factPack, caption: '34 hours battery' }), ['The Instagram caption says 34 hours. The sources disagree on this number: say "about 30 hours".']);
});

test('the check warns, never fails, and says what to do', () => {
  const warn = postFactsCheck(pkg({ caption: '60% off, 70% off, 80% off, 90% off' }), evidence);
  assert.equal(warn.id, 'post.facts');
  assert.equal(warn.status, 'warn');
  assert.match(warn.detail, /^The Instagram caption says 60%\. The video and its sources do not\. .*1 more\.$/);
  assert.equal(warn.fix, 'Change the number, or add its source.');
  const pass = postFactsCheck(pkg(), evidence);
  assert.deepEqual([pass.status, pass.fix], ['pass', null]);
});
