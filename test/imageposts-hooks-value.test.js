// The cover hook and the value check (17 Oct: "engaging ho, value delivered, better information"): hooks are scored by
// what stops a scroll on a picture (a number, "aap", a question, a stake, few words, no hype, no brand first unless it
// is news), the best of the AI's three is kept and the others offered; the value check says what a post misses and how
// to fix it, with the misses that make a post hollow marked critical. Pure functions, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOOK_PASS, hookLineOk, pickHook, scoreHook } from '../src/imageposts/hooks.js';
import { MAX_SLIDE_WORDS, valueCheck } from '../src/imageposts/value-check.js';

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
  assert.match(byId.example.fix, /asli example/);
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
  assert.match(byId.readable.fix, new RegExp(`${MAX_SLIDE_WORDS + 15 + 1} shabd`));
  assert.equal(byId.teasers.ok, false);
});

test('a still picture cannot "tell you at the end": a video loop gives a hook no bonus', () => {
  const later = scoreHook('Main end mein *bataunga* tareeka', { kind: 'daily' });
  assert.equal(later.has.loop, true);
  assert.equal(later.score, 3, 'only its length and highlight count');
});
