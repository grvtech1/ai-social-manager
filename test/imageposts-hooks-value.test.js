// The cover hook and the value check (17 Oct: "engaging ho, value delivered, better information"): hooks are scored by
// what stops a scroll on a picture (a number, "aap", a question, a stake, few words, no hype, no brand first unless it
// is news), the best of the AI's three is kept and the others offered; the value check says what a post misses and how
// to fix it, with the misses that make a post hollow marked critical. Pure functions, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOOK_PASS, hookLineOk, pickHook, pickHookByAnswer, scoreHook } from '../src/imageposts/hooks.js';
import { MAX_SLIDE_WORDS, valueCheck } from '../src/imageposts/value-check.js';
import { GUIDE, NEWS_GUIDE, NOT_A_CAVEAT, SENTENCES, replaceAt } from './imageposts-guide-helpers.js';

test('a hook that only names the topic scores low; a number, "aap", a question or a stake lifts it', () => {
  const flat = scoreHook('Meeting ke notes se *crisp summary*', { kind: 'work' });
  assert.ok(flat.score < HOOK_PASS, `flat hook scored ${flat.score}`);
  assert.match(flat.notes.join(' '), /no number, "aap", question or stake/);

  const numbers = scoreHook('*30 min* ka kaam 30 second mein', { kind: 'work' });
  assert.ok(numbers.score >= HOOK_PASS);
  assert.equal(numbers.has.number, true);
  assert.equal(numbers.has.stakes, true);

  const you = scoreHook('Aap bhi ye *galti* karte ho?', { kind: 'daily' });
  assert.deepEqual([you.has.address, you.has.question, you.has.stakes], [true, true, true]);
  assert.ok(you.score > numbers.score - 1);

  // the Hinglish "do" (give) and "ek" (a) are not numbers
  assert.equal(scoreHook('Reply *bhej do* ek baar', { kind: 'daily' }).has.number, false);
});

test('hook rules: too many words, no or two highlights, hype, a brand first (not for news), empty', () => {
  const long = scoreHook('Ek bahut lamba hook jo kai shabdon mein *kuch* bhi kehta hai bina ruke', { kind: 'daily', template: 'chat' });
  assert.match(long.notes.join(' '), /words \(the cover shows 7 big\)/);
  assert.match(scoreHook('Aap ye galti karte ho?').notes.join(' '), /no highlighted key word/);
  assert.match(scoreHook('*Aap* ye *galti* karte ho?').notes.join(' '), /more than one highlighted phrase/);
  const hype = scoreHook('Ye *trick* insane hai', { kind: 'daily' });
  assert.match(hype.notes.join(' '), /hype word/);
  const brand = scoreHook('ChatGPT ka naya *feature* aaya', { kind: 'daily' });
  assert.match(brand.notes.join(' '), /starts with a brand/);
  const news = scoreHook('Tesla ki car ab *udegi*?', { kind: 'news', template: 'breaking' });
  assert.doesNotMatch(news.notes.join(' '), /starts with a brand/, 'news may lead with the name people know');
  assert.ok(news.score >= HOOK_PASS);
  assert.equal(scoreHook('', {}).score, -10);
});

test('pickHook keeps the best of the three (a tie keeps the cover\'s own) and offers the others, clean and unique', () => {
  const weak = 'Meeting ke notes se *crisp summary*';
  const strong = 'Boss ko *2 line* ka summary chahiye?';
  const mid = 'Notes ka *summary* kaise banayein?';
  const picked = pickHook(weak, [strong, mid], { kind: 'work' });
  assert.equal(picked.hook, strong);
  assert.deepEqual(picked.options, [weak, mid]);

  const tie = pickHook('Aap ye *galti* karte ho?', ['Kya aap ye *galti* karte ho?'], { kind: 'daily' });
  assert.equal(tie.hook, 'Aap ye *galti* karte ho?', 'same score: the cover keeps its own');

  const messy = pickHook('Aap bhi ye *galti* karte ho?', [
    'aap bhi ye galti karte ho?',                      // the same words, other case and no stars
    'Free course: https://x.example/a *abhi*',         // a link
    'Ye *trick* 🔥',                                    // an emoji
    `${'lamba '.repeat(15)}*hook*`,                    // longer than the cover holds
    42, null, '  ',
    '*3 prompts* jo har din kaam aayenge', 'Kya aapka *boss* bhi aisa hai?', 'Bina *gussa* kiye mana karo', 'Ek aur *option*',
  ], { kind: 'daily' });
  assert.ok(messy.options.every(hookLineOk));
  assert.equal(messy.options.length, 3, 'at most 3 others');
  assert.ok(!messy.options.some((o) => /https|🔥/.test(o)));
  assert.ok(!messy.options.includes('aap bhi ye galti karte ho?'), 'a repeat is not offered twice');

  assert.deepEqual(pickHook('Sirf *ek* hook', null, {}), { hook: 'Sirf *ek* hook', options: [] });
});

const cover = (extra = {}) => ({ type: 'cover', badge: 'AI TRICK', hook: '*30 min* ka kaam 30 second mein', sub: 'Copy-paste prompt andar', ...extra });
const cta = { type: 'cta', headline: 'Aap kaunsa message sabse mushkil paate ho?', sub: null };
const prompt = { type: 'prompt', label: 'Copy karo', prompt: 'Mere [relation] ko [message] ka polite reply likho.', note: null, teaser: 'Copy karo' };

test('value check, use-case post: a real example and a fill-in prompt are critical, the rest is advice with the fix', () => {
  const told = valueCheck({ kind: 'daily', template: 'classic', slides: [cover(), { type: 'steps', heading: 'Kaise', steps: ['Tool kholo', 'Likho'] }, { ...prompt, prompt: 'Ek polite reply likho.' }, cta] });
  const byId = Object.fromEntries(told.items.map((i) => [i.id, i]));
  assert.equal(byId.example.ok, false);
  assert.equal(byId.example.critical, true);
  assert.match(byId.example.fix, /real example/);
  assert.equal(byId.prompt.ok, false, 'a prompt with nothing to fill in');
  assert.deepEqual(told.critical.map((c) => c.id).sort(), ['example', 'prompt']);
  assert.equal(byId.hook.ok, true);
  assert.equal(byId.comments.ok, true);

  const shown = valueCheck({ kind: 'daily', template: 'classic', slides: [cover(), { type: 'compare', before: 'Gusse mein reply', after: 'Polite *mana*' }, prompt, cta] });
  assert.equal(shown.critical.length, 0);
  assert.equal(shown.passed, shown.total);
});

test('value check follows the look: a quiz asks no prompt and has its comment line; top 3 asks neither example nor prompt', () => {
  const quiz = valueCheck({ kind: 'daily', template: 'quiz', slides: [cover({ options: ['HAAN', 'NAHI'] }), { type: 'answer', answer: 'A', word: 'HAAN', body: 'Kyunki…', teaser: 'Aur jaano' }, { type: 'cta', headline: 'Aapne *sahi* guess kiya', sub: null }] });
  const ids = quiz.items.map((i) => i.id);
  assert.ok(!ids.includes('prompt'));
  assert.equal(quiz.items.find((i) => i.id === 'comments').ok, true);
  assert.equal(quiz.items.find((i) => i.id === 'example').ok, true, 'the answer slide shows it');

  const top3 = valueCheck({ kind: 'work', template: 'top3', slides: [cover(), { type: 'rank', rank: 3, kicker: 'K', name: 'N', why: 'W', teaser: '#2' }, cta] });
  assert.ok(!top3.items.some((i) => ['example', 'prompt'].includes(i.id)));
  assert.equal(top3.critical.length, 0);
});

test('value check, news: "aapke liye" is critical, a sourced number and a second source are advice', () => {
  const base = { kind: 'news', template: 'breaking', sources: [{ id: 's1' }] };
  const bare = valueCheck({ ...base, slides: [cover({ badge: 'AI NEWS', hook: 'Tesla ki car ab *udegi*?' }), { type: 'point', heading: 'KYA HUA', body: 'Ek naya Roadster dikhaya gaya.', sourceIds: ['s1'], teaser: 'Kaise?' }, { type: 'cta', headline: 'Save karo', sub: null }] });
  const byId = Object.fromEntries(bare.items.map((i) => [i.id, i]));
  assert.equal(byId.forYou.ok, false);
  assert.equal(byId.forYou.critical, true);
  assert.equal(byId.number.ok, false);
  assert.equal(byId.number.critical, false);
  assert.equal(byId.sources.ok, false);
  assert.equal(byId.comments.ok, false);

  const full = valueCheck({ ...base, sources: [{ id: 's1' }, { id: 's2' }], slides: [
    cover({ badge: 'AI NEWS', hook: 'Tesla ki car ab *udegi*?' }),
    { type: 'timeline', heading: 'KAISE HUA', events: [{ when: '15 OCT', text: 'Reveal' }, { when: 'USI DIN', text: 'Video' }, { when: 'AAJ', text: 'Charcha' }], sourceIds: ['s1'], teaser: 'Sabak' },
    { type: 'lesson', heading: 'AAPKE LIYE SABAK', statement: 'Hype se pehle *sach* dekho', items: ['Date dekho', 'Source dekho'], sourceIds: ['s2'], teaser: 'Save' },
    { type: 'cta', headline: 'Aap kya sochte ho? Comment karo', sub: null },
  ] });
  assert.equal(full.critical.length, 0);
  assert.equal(full.passed, full.total);
});

test('value check: a slide too long to read and a missing teaser are named with the fix', () => {
  const long = Array.from({ length: MAX_SLIDE_WORDS + 15 }, (_, i) => `shabd${i}`).join(' ');
  const r = valueCheck({ kind: 'work', template: 'chat', slides: [cover({ context: { type: 'chat', from: 'Boss', text: 'Kal tak?' } }), { type: 'point', heading: 'Lamba', body: long }, prompt, cta] });
  const byId = Object.fromEntries(r.items.map((i) => [i.id, i]));
  assert.equal(byId.readable.ok, false);
  assert.match(byId.readable.fix, new RegExp(`${MAX_SLIDE_WORDS + 15 + 1} words`));
  assert.equal(byId.teasers.ok, false);
});

test('a still picture cannot "tell you at the end": a video loop gives a hook no bonus', () => {
  const later = scoreHook('Main end mein *bataunga* tareeka', { kind: 'daily' });
  assert.equal(later.has.loop, true);
  assert.equal(later.score, 3, 'only its length and highlight count');
});

// ---- A6 (T6): the hook is chosen by the line that answers it, not by its score alone ----
// hinglish-ok: Hinglish test fixtures (slide text and hooks)
const T6_GENERIC = 'Aapke *3 sawaal* hain?';
const T6_BOOKING = '*Booking* se pehle Muse aapse poochta hai?';
const t6Slides = () => [
  cover({ hook: T6_GENERIC }),
  { type: 'point', heading: 'BOOKING STEP', body: 'Muse booking se pehle aapse 3 cheezein poochta hai', sourceIds: [], teaser: 'Aage' },
  { type: 'cta', headline: 'Save karo', sub: null },
];

test('T6: the generic 7-point question does not displace the answer-linked booking hook on score alone', () => {
  assert.ok(scoreHook(T6_GENERIC, { kind: 'daily' }).score > scoreHook(T6_BOOKING, { kind: 'daily' }).score, 'on score alone the generic one wins');
  assert.equal(pickHook(T6_GENERIC, [T6_BOOKING], { kind: 'daily' }).hook, T6_GENERIC, 'the old pick');
  const picked = pickHookByAnswer(T6_GENERIC, [T6_BOOKING], { kind: 'daily' }, { slides: t6Slides() });
  assert.equal(picked.hook, T6_BOOKING);
  assert.equal(picked.nextAction, null);
  assert.deepEqual(picked.offers.map((o) => o.text), [T6_BOOKING], 'the unanswered one is not offered');
  assert.equal(picked.offers[0].answerRef.slideId, 'slide-2');
  assert.equal(picked.hookChoice.chosenBy, 'app');
  assert.equal(picked.hookChoice.offerId, picked.offers[0].offerId);
  assert.equal(picked.hookChoice.format, 'image_post');
});

test('T6: an explicit creator pick survives a re-pick, even a generic one; the others stay offered', () => {
  const owner = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: T6_GENERIC, answerRef: null, contentRevision: 3, format: 'image_post', angle: 'problem' };
  const picked = pickHookByAnswer(T6_BOOKING, [T6_GENERIC], { kind: 'daily' }, { slides: t6Slides(), ownerChoice: owner });
  assert.equal(picked.hook, T6_GENERIC);
  assert.deepEqual([picked.hookChoice.chosenBy, picked.hookChoice.text, picked.hookChoice.contentRevision, picked.hookChoice.answerRef], ['owner', T6_GENERIC, 3, null], 'his pick, his revision; its offer is made again for these slides');
  assert.ok(picked.options.includes(T6_BOOKING), 'the supported one is still offered');
});

// D-A6-3: his pick is offered again against the new slides, and with his pick standing there is no "add a source" next step.
test('D-A6-3 his pick is rebuilt against the new slides (new answer link) and keeps its revision', () => {
  const owner = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: T6_BOOKING, answerRef: { slideId: 'slide-9', span: [0, 3] }, contentRevision: 3, format: 'image_post', angle: 'problem' };
  const picked = pickHookByAnswer(T6_GENERIC, [], { kind: 'daily' }, { slides: t6Slides(), ownerChoice: owner, contentRevision: 'new-hash' });
  assert.equal(picked.hook, T6_BOOKING);
  assert.equal(picked.hookChoice.answerRef.slideId, 'slide-2');
  assert.notEqual(picked.hookChoice.offerId, owner.offerId);
  assert.deepEqual([picked.hookChoice.chosenBy, picked.hookChoice.contentRevision, picked.hookChoice.flag], ['owner', 3, undefined]);
});

test('D-A6-3 his pick that the new slides no longer answer is flagged payoff_deleted, never changed, and asks for no source', () => {
  const owner = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: T6_BOOKING, answerRef: { slideId: 'slide-2', span: [0, 3] }, contentRevision: 3, format: 'image_post', angle: 'problem' };
  const picked = pickHookByAnswer(T6_GENERIC, [], { kind: 'daily' }, { slides: [cover(), { type: 'cta', headline: 'Save', sub: null }], ownerChoice: owner });
  assert.equal(picked.hook, T6_BOOKING);
  assert.deepEqual([picked.hookChoice.answerRef, picked.hookChoice.flag], [null, 'payoff_deleted']);
  assert.deepEqual([picked.nextAction, picked.line], [null, null], 'he chose it himself: no "add a source"');
});

// D-A6-6: with no supported hook the cover takes the best answered hook, else the best hook without a figure, else the top score.
const plainSlides = (body) => [cover(), { type: 'point', heading: 'Booking', body, sourceIds: [], teaser: 'Aage' }, { type: 'cta', headline: 'Save', sub: null }];

test('D-A6-6 no supported hook: the best answered hook covers the post, and the next step is still to add a source', () => {
  const answeredFigure = 'Booking mein *₹500* bachao';
  const picked = pickHookByAnswer(T6_GENERIC, [answeredFigure], { kind: 'daily' }, { slides: plainSlides('Booking mein 500 rupaye bachao, seedha') });
  assert.equal(picked.offers.length, 0);
  assert.equal(picked.hook, answeredFigure, 'a slide answers it, only its figure has no source');
  assert.equal(picked.nextAction, 'capture_evidence');
  assert.equal(picked.hookChoice, null);
});

test('D-A6-6 no supported hook and none answered: the best hook with no figure covers the post', () => {
  const figure = '*30 min* ka kaam 30 second mein';
  const picked = pickHookByAnswer(figure, ['Ye *trick* sab karte hain'], { kind: 'daily' }, { slides: plainSlides('Kuch bilkul aur likha hai') });
  assert.equal(picked.hook, 'Ye *trick* sab karte hain', 'the other one carries a figure that has no source');
  assert.equal(picked.nextAction, 'capture_evidence');
});

test('D-A6-6 every hook has a figure and none is answered: the top score covers the post', () => {
  const both = ['*30 min* ka kaam 30 second mein', '*45 min* ka kaam 10 second mein'];
  const picked = pickHookByAnswer(both[0], [both[1]], { kind: 'daily' }, { slides: plainSlides('Kuch bilkul aur likha hai') });
  assert.equal(picked.hook, pickHook(both[0], [both[1]], { kind: 'daily' }).hook);
});

test('three offers, one per angle where possible: a result, a problem and a contrast, each linked to its answer', () => {
  const slides = [
    cover(),
    { type: 'point', heading: 'Reply', body: 'Gmail mein Gemini button reply likhta hai, boss ko 2 line ka summary deta hai', sourceIds: [], teaser: 'Aage' },
    { type: 'point', heading: 'Galti', body: 'Log reply mein context nahi dete, ye galti jawab bigaadti hai', sourceIds: [], teaser: 'Aage' },
    { type: 'cta', headline: 'Save karo', sub: null },
  ];
  const hooks = ['Gemini se reply *2 line* mein?', 'Reply mein ye *galti* karte ho?', 'Gemini button vs *haath* ka reply'];
  const picked = pickHookByAnswer('Kuch *aur* hi hook', hooks, { kind: 'daily' }, { slides });
  assert.equal(picked.offers.length, 3);
  assert.deepEqual(picked.offers.map((o) => o.angle).sort(), ['contrast', 'problem', 'result']);
  assert.ok(picked.offers.every((o) => o.answerRef && o.supported));
});

test('an unsupported hook is filtered out of the offers: a figure with no source, or no answering line', () => {
  const slides = [cover(), { type: 'point', heading: 'Booking', body: 'Booking mein 500 paise bachao, seedha', sourceIds: [], teaser: 'Aage' }, { type: 'cta', headline: 'Save', sub: null }];
  const picked = pickHookByAnswer('Booking mein *₹500* bachao', ['Booking mein *paise* bachao'], { kind: 'daily' }, { slides });
  assert.deepEqual(picked.offers.map((o) => o.text), ['Booking mein *paise* bachao']);
  assert.equal(pickHookByAnswer('Booking mein *₹500* bachao', [], { kind: 'daily' }, { slides, evidence: ['Booking mein ₹500 bachao.'] }).offers.length, 1, 'a source that says it backs the figure');
});

test('no option has evidence: no offers, the cover keeps its best hook, and the answer says what to do next in plain words', () => {
  const picked = pickHookByAnswer(T6_GENERIC, ['Ye *trick* sab karte hain'], { kind: 'daily' }, { slides: [cover(), { type: 'cta', headline: 'Save', sub: null }] });
  assert.equal(picked.nextAction, 'capture_evidence');
  assert.match(picked.line, /source/i);
  assert.deepEqual(picked.options, []);
  assert.equal(picked.hook, T6_GENERIC, 'the post still has a cover hook');
  assert.equal(picked.hookChoice, null);
});

// ---- Phase 09 step 3b (D2): the outline of a short guide is part of the checks (server-hard, so critical) ----

const guideItems = (check) => check.items.filter((i) => i.id.startsWith('guide-'));

test('guard (green before and after) 3b: a post without the guide marker gets no guide item', () => {
  const { guide: _g, ...plain } = GUIDE;
  assert.deepEqual(guideItems(valueCheck(plain)), []);
});

test('RED 3b: a guide lists its five outline items, all ok when the outline is whole; a guide asks for no copy-paste prompt', () => {
  for (const spec of [GUIDE, NEWS_GUIDE]) {
    const check = valueCheck(spec);
    assert.deepEqual(guideItems(check).map((i) => i.id), ['guide-count', 'guide-caveat', 'guide-examples', 'guide-source', 'guide-cta']);
    assert.ok(guideItems(check).every((i) => i.ok && i.critical && i.fix === null));
    assert.equal(check.items.some((i) => i.id === 'prompt'), false, 'a guide has no prompt slide');
    assert.deepEqual(check.critical, [], 'nothing critical is missing');
  }
});

test('RED 3b: a broken outline shows the plain sentence as the fix of its item, and the item is critical (the AI is sent back once)', () => {
  const check = valueCheck(replaceAt(GUIDE, 4, NOT_A_CAVEAT));
  const caveat = guideItems(check).find((i) => i.id === 'guide-caveat');
  assert.equal(caveat.ok, false);
  assert.equal(caveat.fix, SENTENCES.caveat);
  assert.deepEqual(check.critical.map((i) => i.id), ['guide-caveat']);
});
