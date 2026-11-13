import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateImagePost, slideText, TEMPLATE_IDS } from '../src/imageposts/spec.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { TEMPLATE_INFO } from '../src/imageposts/templates/index.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const sample = (id) => clone(TEMPLATE_SAMPLES[id]);
const issuesOf = (post) => {
  const r = validateImagePost(post);
  assert.equal(r.ok, false, 'expected the post to be rejected');
  return r.issues.join(' | ');
};

test('templates: every sample post is valid as written, and posts without a template stay classic', () => {
  assert.deepEqual(TEMPLATE_IDS, ['classic', 'breaking', 'newsroom', 'chat', 'quiz', 'mistake', 'top3']);
  for (const [id, post] of Object.entries(TEMPLATE_SAMPLES)) {
    const r = validateImagePost(clone(post));
    assert.equal(r.ok, true, `${id}: ${JSON.stringify(r.issues)}`);
    assert.equal(r.value.template, id);
  }
  const plain = {
    kind: 'news', language: 'hinglish', title: 'Classic post',
    slides: [
      { type: 'cover', badge: 'AI NEWS', hook: 'AI ne police ko *jhoothi* tip bheji', sub: null },
      { type: 'point', heading: 'Kya hua?', body: 'Test mein AI ne police ka tip form bhar diya.', sourceIds: ['s1'] },
      { type: 'steps', heading: 'Kya karein', steps: ['Rules likho', 'Form mat bhejne do'] },
      { type: 'cta', headline: 'Save karo', sub: null },
    ],
    caption: 'AI ne police ko jhoothi tip bheji. Poori baat slides mein.',
    hashtags: ['#AI'],
    sources: [TEMPLATE_SAMPLES.breaking.sources[0]],
  };
  const r = validateImagePost(plain);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(r.value.template, 'classic');
  assert.match(issuesOf({ ...sample('breaking'), template: 'magazine' }), /template/);
});

test('templates: each one is only for the kinds it suits', () => {
  assert.match(issuesOf({ ...sample('breaking'), kind: 'daily', sources: [] }), /breaking.*news/i);
  const chat = sample('chat');
  assert.match(issuesOf({ ...chat, kind: 'news', sources: [TEMPLATE_SAMPLES.breaking.sources[0]] }), /chat.*daily|chat.*work/i);
  assert.match(issuesOf({ ...sample('mistake'), kind: 'news', sources: [TEMPLATE_SAMPLES.breaking.sources[0]] }), /mistake/i);
  assert.equal(validateImagePost({ ...sample('quiz'), kind: 'news' }).ok, true);
});

test('templates: a slide type a template cannot draw is refused, and template slides are not allowed in classic', () => {
  const p = sample('breaking');
  p.slides.splice(2, 0, sample('chat').slides[1]);
  assert.match(issuesOf(p), /breaking.*chat/i);
  const classic = sample('breaking');
  classic.template = 'classic';
  assert.match(issuesOf(classic), /classic.*(quote|timeline|lesson)/i);
});

test('templates: quiz needs 2-4 options on the cover and the answer right after it, naming one of them', () => {
  const noOptions = sample('quiz');
  delete noOptions.slides[0].options;
  assert.match(issuesOf(noOptions), /options/);
  const noAnswer = sample('quiz');
  noAnswer.slides.splice(1, 1);
  noAnswer.slides.splice(1, 0, { type: 'point', heading: 'Jawab', body: 'Argon abhi *paid* hai.', sourceIds: ['s1'] });
  assert.match(issuesOf(noAnswer), /answer/);
  const wrongLetter = sample('quiz');
  wrongLetter.slides[1].answer = 'C';
  assert.match(issuesOf(wrongLetter), /answer.*C/);
  const late = sample('quiz');
  late.slides = [late.slides[0], late.slides[2], late.slides[1], late.slides[3]];
  assert.match(issuesOf(late), /answer.*(second|slide 2)/i);
});

test('templates: top 3 counts down 3, 2, 1', () => {
  const order = sample('top3');
  [order.slides[1], order.slides[3]] = [order.slides[3], order.slides[1]];
  assert.match(issuesOf(order), /3, 2, 1/);
  const short = sample('top3');
  short.slides.splice(2, 1);
  assert.match(issuesOf(short), /3, 2, 1/);
});

test('templates: chat needs the message on the cover, a wrong and a right chat, and the prompt', () => {
  const noContext = sample('chat');
  delete noContext.slides[0].context;
  assert.match(issuesOf(noContext), /context/);
  const oneChat = sample('chat');
  oneChat.slides.splice(3, 1);
  assert.match(issuesOf(oneChat), /2 chat/);
  const noPrompt = sample('chat');
  noPrompt.slides.splice(2, 1);
  assert.match(issuesOf(noPrompt), /prompt/);
});

test('templates: galti vs sahi needs the bad example before the good one, and the prompt', () => {
  const swapped = sample('mistake');
  [swapped.slides[1], swapped.slides[2]] = [swapped.slides[2], swapped.slides[1]];
  assert.match(issuesOf(swapped), /bad.*before.*good|galti/i);
  const noGood = sample('mistake');
  noGood.slides.splice(2, 1);
  assert.match(issuesOf(noGood), /good/);
  const noPrompt = sample('mistake');
  noPrompt.slides.splice(3, 1);
  assert.match(issuesOf(noPrompt), /prompt/);
});

test('templates: news facts in template slides cite their sources', () => {
  const quote = sample('breaking');
  quote.slides[1].sourceIds = [];
  assert.match(issuesOf(quote), /slides\.1.*source/);
  const answer = sample('quiz');
  answer.slides[1].sourceIds = [];
  assert.match(issuesOf(answer), /slides\.1.*source/);
});

test('templates: slide lines keep the slide rules (no emoji, no links) and teasers stay short', () => {
  const emoji = sample('chat');
  emoji.slides[1].messages[1].text = 'Aapko kya 😡';
  assert.match(issuesOf(emoji), /emoji/);
  const link = sample('breaking');
  link.slides[2].events[0].text = 'Dekho https://x.com';
  assert.match(issuesOf(link), /link/);
  const longTeaser = sample('mistake');
  longTeaser.slides[1].teaser = 'Ab dekho sahi reply kaisa hota hai yahan';
  assert.match(issuesOf(longTeaser), /teaser/);
});

test('slide text refuses invisible or broken characters and bare web addresses; captions keep their emoji', () => {
  for (const bad of ['Aapko kya ‮lena-dena', 'Zero​width', 'Broken ￿ char', 'Lone \uD800 half', 'Dekho free-gpt.com/offer abhi']) {
    const p = sample('chat');
    p.slides[1].messages[1].text = bad;
    assert.match(issuesOf(p), /invisible|broken|link/, JSON.stringify(bad));
  }
  const ok = sample('chat');
  ok.slides[1].messages[1].text = 'Node.js/Python dono chalega, 4.5/5 rating';
  assert.equal(validateImagePost(ok).ok, true, 'a dotted name with a slash is not a link');
  const family = sample('chat');
  family.caption = `${family.caption} 👨‍👩‍👧`;
  assert.equal(validateImagePost(family).ok, true, 'a caption emoji built with the zero-width joiner stays allowed');
  const flipped = sample('chat');
  flipped.caption = `${flipped.caption} ‮etis.dab`;
  assert.match(issuesOf(flipped), /caption.*invisible|invisible/);
});

test('templates: every new slide shows its words in previews and search, without the stars', () => {
  const texts = Object.values(TEMPLATE_SAMPLES).flatMap((p) => p.slides.map(slideText)).flat().join(' \n ');
  for (const words of ['Maine kisi ko dekha tha', 'USI RAAT', 'Form submit mat karna', 'Aapko kya lena-dena', 'RISHTA KHARAB', 'NAHI', 'paid users', 'Sorry sorry sir', 'Pakki date aur time', 'CODING, BUGS DHOONDHNA', 'Claude', 'Mehta Traders', 'HAAN']) {
    assert.ok(texts.includes(words), `missing "${words}"`);
  }
  assert.ok(!/\*/.test(texts), 'stars must not show');
});

test('templates: a real photo slide carries its credit', () => {
  const p = sample('breaking');
  p.slides.splice(1, 0, { type: 'shot', assetId: 'ast_0mvphoto01', heading: 'KYA HUA', caption: 'Roadster ulte ramp pe chadhi aur hawa mein *palti* maari.', credit: 'Photo: Steve Jurvetson, CC BY 2.0' });
  const r = validateImagePost(p);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(r.value.slides[1].credit, 'Photo: Steve Jurvetson, CC BY 2.0');
  assert.ok(slideText(r.value.slides[1]).includes('Photo: Steve Jurvetson, CC BY 2.0'));
});

// Real-data preview of wave 4: the template picker (Image posts > More tools, and the Look section of a post) read "Akhbaar jaisa: laal BREAKING patti..." and "Guess Karo (Quiz)".
// The name and the help of a template are labels the owner reads, so they are plain English. (The words a template PUTS ON A SLIDE are the post's content and stay in the
// audience's language: samples.js and the AI prompts are not touched.)
const HINGLISH = /\b(akhbaar|jaisa|laal|patti|kya|hua|kaise|sabak|badi|ke liye|phone ki|galat|galti|galtiyan|sahi|ka sahi|roz|peela|kaala|sawaal|jawab|phir|badhate|har slide|naya|rang|kaunsa|lein|pehle|wala|safed|karo|guess karo)\b/i;

test('templates: the name and the help of every template are plain English (no Hinglish), and each help is one short sentence or two', () => {
  assert.equal(TEMPLATE_INFO.length, 7);
  for (const t of TEMPLATE_INFO) {
    assert.doesNotMatch(t.name, HINGLISH, `${t.id}: the name "${t.name}"`);
    assert.doesNotMatch(t.help, HINGLISH, `${t.id}: the help "${t.help}"`);
    assert.ok(t.help.length >= 20 && t.help.length <= 140, `${t.id}: the help is ${t.help.length} characters`);
  }
  assert.deepEqual(TEMPLATE_INFO.map((t) => t.name), ['Newsroom', 'Breaking News', 'Chat Screenshot', 'Quiz', 'Mistake vs right', 'Top 3 Countdown', 'Classic']);
});
