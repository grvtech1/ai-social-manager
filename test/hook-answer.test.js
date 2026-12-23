// A6: a hook is chosen by the line that answers it. Pure rules: which line answers a hook (the answer link and its span), whether a figure
// in a hook is backed by a source (A4's matchClaim), the three angles, the recorded choice, and the payoff_deleted flag. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANGLE_OF, NO_EVIDENCE, claimSupported, findAnswer, flagPackage, flagSpec, hookChoiceSchema, hookOffer, makeHookChoice, packageUnits, renewChoice, specUnits,
} from '../src/content/hook-answer.js';

// hinglish-ok: Hinglish test fixtures (spoken words and slide text)
const BOOKING = 'Muse booking se pehle aapse 3 cheezein poochta hai';
const slides = (answer = BOOKING) => [
  { type: 'cover', badge: 'MUSE', hook: '*Booking* se pehle Muse aapse poochta hai?', sub: 'Pehle ye dekho' },
  { type: 'point', heading: 'BOOKING STEP', body: answer, sourceIds: [], teaser: 'Aage' },
  { type: 'cta', headline: 'Save karo', sub: null },
];

test('findAnswer: the slide that answers the hook, and the span of its words; the cover never answers itself', () => {
  const units = specUnits({ slides: slides() });
  assert.deepEqual(units.map((u) => u.id), ['slide-2', 'slide-3']);
  const ref = findAnswer('*Booking* se pehle Muse aapse poochta hai?', units);
  assert.equal(ref.slideId, 'slide-2');
  const text = units[0].text;
  assert.match(text.slice(ref.span[0], ref.span[1]), /^muse booking.*poochta$/i);
});

test('findAnswer: a generic question with no content word in any line has no answer', () => {
  assert.equal(findAnswer('Aapke 3 sawaal hain?', specUnits({ slides: slides() })), null);
  assert.equal(findAnswer('', specUnits({ slides: slides() })), null);
});

test('findAnswer: a one-word hook is answered by that one word, a longer hook needs two', () => {
  const units = specUnits({ slides: slides('Booking confirm hoti hai') });
  assert.ok(findAnswer('*Booking*?', units));
  assert.equal(findAnswer('Booking ke baad account kitna safe rahega?', units), null, 'only one of its words is there');
});

test('packageUnits: the scenes after the hook scene, by scene id', () => {
  const pkg = { scenes: [{ id: 's1', role: 'hook', narration: 'Hook line' }, { id: 's2', role: 'context', narration: 'Booking ka step' }] };
  assert.deepEqual(packageUnits(pkg), [{ key: 'sceneId', id: 's2', text: 'Booking ka step' }]);
  assert.equal(findAnswer('Booking ka step kya hai?', packageUnits(pkg)).sceneId, 's2');
});

test('claimSupported: a hook with no figure or date needs no source; a figure needs a source sentence that says the same thing', () => {
  assert.equal(claimSupported('Booking se pehle Muse aapse poochta hai?', []), true);
  assert.equal(claimSupported('*30 min* ka kaam 30 second mein', []), false);
  assert.equal(claimSupported('Anthropic ne 100 flaws fix kiye', ['Anthropic reported 100 flaws in the review.'], 'en'), false, 'reported is not fixed');
  assert.equal(claimSupported('Anthropic ne 100 flaws fix kiye', ['Anthropic fixed 100 flaws in the review.'], 'en'), true);
});

test('claimSupported: a figure said in words is a claim too (it is not a hook with no figure)', () => {
  assert.equal(claimSupported('Sau bugs fix kiye', ['The team reported 100 bugs in the tool last month.']), false, 'reported is not fixed');
  assert.equal(claimSupported('Claude Code ne sau bugs fix kiye', ['Anthropic reported 100 bugs in Claude Code.']), false);
  assert.equal(claimSupported('Sau bugs fix kiye', []), false, 'no evidence');
  assert.equal(claimSupported('Claude Code ne sau bugs fix kiye', ['Anthropic fixed 100 bugs in Claude Code.']), true, 'sau = 100: translated');
  assert.equal(claimSupported('Twelve bugs fixed in Claude', [], 'en'), false, 'an English number word is a figure in every lang');
  assert.equal(claimSupported('Claude Code ne bugs fix kiye', []), true, 'no figure: no source needed');
});

test('hookOffer: supported means answered AND its figures backed; the id is the same for the same words and angle', () => {
  const units = specUnits({ slides: slides() });
  const answered = hookOffer('Booking se pehle Muse aapse poochta hai?', { units, evidence: [], angle: 'problem' });
  assert.equal(answered.supported, true);
  assert.equal(answered.answerRef.slideId, 'slide-2');
  assert.match(answered.offerId, /^hk_[0-9a-f]{12}$/);
  assert.equal(hookOffer('booking se pehle muse aapse poochta hai', { units, angle: 'problem' }).offerId, answered.offerId);
  const generic = hookOffer('Aapke 3 sawaal hain?', { units, angle: 'problem' });
  assert.deepEqual([generic.supported, generic.answerRef, generic.why], [false, null, 'no_answer']);
  const figure = hookOffer('Booking mein *₹500* bachao', { units: specUnits({ slides: slides('Booking mein 500 rupaye bachao, seedha') }), evidence: [], angle: 'result' });
  assert.deepEqual([figure.supported, figure.why], [false, 'figure_unsupported']);
});

test('angles: the package angle enum maps onto result, problem or contrast', () => {
  assert.deepEqual(['outcome', 'mistake', 'question', 'contrast', 'myth', 'news'].map((a) => ANGLE_OF[a]), ['result', 'problem', 'problem', 'contrast', 'contrast', 'result']);
});

test('makeHookChoice: the recorded fields; the schema accepts it and refuses a bad owner', () => {
  const offer = hookOffer('Booking se pehle Muse aapse poochta hai?', { units: specUnits({ slides: slides() }), angle: 'problem' });
  const choice = makeHookChoice(offer, { chosenBy: 'owner', contentRevision: 4, format: 'image_post' });
  assert.deepEqual(Object.keys(choice).sort(), ['angle', 'answerRef', 'chosenBy', 'contentRevision', 'format', 'offerId', 'text']);
  assert.equal(choice.text, offer.text);
  assert.ok(hookChoiceSchema.safeParse(choice).success);
  assert.ok(!hookChoiceSchema.safeParse({ ...choice, chosenBy: 'robot' }).success);
  assert.ok(hookChoiceSchema.safeParse({ ...choice, answerRef: null, flag: 'payoff_deleted' }).success);
});

test('payoff_deleted: an edit that removes the answer words flags the choice, keeps its text, and an edit that restores them clears it', () => {
  const offer = hookOffer('Booking se pehle Muse aapse poochta hai?', { units: specUnits({ slides: slides() }), angle: 'problem' });
  const choice = makeHookChoice(offer, { chosenBy: 'owner', contentRevision: 1, format: 'image_post' });
  const spec = { slides: slides(), hookChoice: choice };
  assert.equal(flagSpec(spec), spec, 'nothing changed: the same object back');
  const edited = flagSpec({ ...spec, slides: slides('Kuch aur likha hai yahan') });
  assert.equal(edited.hookChoice.flag, 'payoff_deleted');
  assert.equal(edited.hookChoice.text, choice.text, 'never changed for him');
  assert.equal(edited.hookChoice.chosenBy, 'owner');
  assert.equal(spec.hookChoice.flag, undefined, 'the old object is not mutated');
  const back = flagSpec({ ...edited, slides: slides() });
  assert.equal(back.hookChoice.flag, null);
  assert.equal(flagSpec({ slides: slides() }).hookChoice, undefined, 'no choice, nothing to flag');
  const noLink = { ...spec, hookChoice: { ...choice, answerRef: null }, slides: slides('Kuch aur') };
  assert.equal(flagSpec(noLink), noLink, 'a choice that never had an answer has none to lose');
});

test('payoff_deleted works on a video package the same way', () => {
  const pkg = { scenes: [{ id: 's1', role: 'hook', narration: 'Hook' }, { id: 's2', role: 'context', narration: 'Muse booking se pehle aapse poochta hai' }] };
  const offer = hookOffer('Booking se pehle Muse aapse poochta hai?', { units: packageUnits(pkg), angle: 'problem' });
  const hookChoice = makeHookChoice(offer, { chosenBy: 'owner', contentRevision: 2, format: 'video' });
  const gone = flagPackage({ ...pkg, hookChoice, scenes: [pkg.scenes[0], { id: 's2', role: 'context', narration: 'Kuch bhi' }] });
  assert.equal(gone.hookChoice.flag, 'payoff_deleted');
});

test('no evidence: the answer carries the next action and a plain line', () => {
  assert.equal(NO_EVIDENCE.nextAction, 'capture_evidence');
  assert.match(NO_EVIDENCE.line, /source/i);
});

// D-A6-1: the answer link is a sentence that holds the hook's figures, its names and enough of its own words.
// hinglish-ok: Hinglish and Hindi test fixtures (spoken lines)
const LINK_TABLE = [
  ['Aapke 3 sawaal hain?', 'Aapke 3 sawaal hain, jawab abhi dete hain', false],
  ['Booking cancel karne ka sahi tareeka', 'Booking cancel karne ke liye app mein My Trips kholo', true],
  ['Gemini ne 100 flaws report kiye', 'Gemini ne pichle mahine 100 se zyada flaws report kiye.', true],
  ['Gemini ne 100 flaws report kiye', 'Gemini aaj Google ka sabse popular AI hai, report ke hisaab se.', false],
  ['AI se resume kaise banaye?', 'Resume banane ke liye ChatGPT se prompt likho', true],
  ['Free mein AI video kaise banayein?', 'Ye video mein dikhaya gaya hai, free plan sirf 5 din ka hai', false],
  ['Ye AI tool free hai?', 'Tool ka naam Pika hai, aur ye bohot useful hai', false],
  ['Resume mein ye galti mat karo', 'Interview mein galti ho jaye to ghabrao mat', false],
  ['Kya Gemini sach mein free hai?', 'Sach mein sab free nahi hota', false],
  ['Kya Gemini sach mein free hai?', 'Gemini ka free tier hai, lekin limit hai', true],
  ['Ye naya feature sabko chahiye', 'Ye naya feature sabke liye hai', false],
  ['बुकिंग कैंसिल करने का सही तरीका', 'बुकिंग कैंसिल करने के लिए ऐप खोलें', true],
  // the hook's names alone are not an answer: one of its other words must be there too (A6 re-review)
  ['Claude Code ne 12 bugs fix kiye', 'Anthropic ne Claude Code mein 12 bugs fix kiye.', true],
  ['Claude Code ne 12 bugs fix kiye', 'Claude Code mein 12 naye features aaye.', false],
  ['Booking se pehle Muse aapse poochta hai?', 'Booking se pehle Muse aapse 3 sawaal poochta hai.', true],
  ['Gemini Ka Free Plan Kaisa Hai?', 'Gemini ka free plan 15 GB deta hai.', true],
];
for (const [hook, line, linked] of LINK_TABLE) {
  test(`findAnswer link: "${hook}" vs "${line}" -> ${linked ? 'link' : 'no link'}`, () => {
    const ref = findAnswer(hook, [{ key: 'sceneId', id: 's2', text: line }]);
    assert.equal(ref !== null, linked);
  });
}

test('findAnswer: only the sentence that answers is linked, and its span stays inside that sentence', () => {
  const text = 'Pehle chai banao aur baitho. Booking cancel karne ke liye My Trips kholo.';
  const ref = findAnswer('Booking cancel karne ka sahi tareeka', [{ key: 'sceneId', id: 's2', text }]);
  const second = text.indexOf('Booking');
  assert.ok(ref.span[0] >= second && ref.span[1] <= text.length, 'inside the second sentence');
  assert.equal(text.slice(ref.span[0], ref.span[1]), 'Booking cancel');
  const split = 'Booking ka naam yaad rakho. Cancel karne ka raasta alag hai.';
  assert.equal(findAnswer('Booking cancel karne ka sahi tareeka', [{ key: 'sceneId', id: 's2', text: split }]), null, 'two words spread over two sentences are not an answer');
});

// D-A6-4: the record follows the hook on screen. The hook itself is never changed here.
const HOOK_NOW = 'Booking se pehle Muse aapse poochta hai?';
const oldChoice = (chosenBy, text = 'Purana hook jo ab screen par nahi hai') => makeHookChoice(hookOffer(text, { angle: 'problem' }), { chosenBy, contentRevision: 3, format: 'video' }); // hinglish-ok: test fixture
const videoPkg = (extra = {}) => ({
  hooks: [{ text: HOOK_NOW, angle: 'question', rationale: 'r' }, { text: 'Doosra hook', angle: 'outcome', rationale: 'r' }], recommendedHook: 0,
  scenes: [{ id: 's1', role: 'hook', narration: HOOK_NOW }, { id: 's2', role: 'context', narration: 'Muse booking se pehle aapse poochta hai' }], ...extra,
});

test('D-A6-4 video: an owner record follows the hook in use (new text, new answer link); the hook itself is not touched', () => {
  const pkg = videoPkg({ hookChoice: oldChoice('owner') });
  const next = flagPackage(pkg);
  assert.equal(next.hookChoice.chosenBy, 'owner');
  assert.equal(next.hookChoice.text, HOOK_NOW);
  assert.equal(next.hookChoice.contentRevision, 3);
  assert.equal(next.hookChoice.answerRef.sceneId, 's2');
  assert.equal(next.hookChoice.angle, 'problem', 'a question hook is a problem angle');
  assert.equal(next.hooks[0].text, HOOK_NOW);
  assert.equal(next.hooks[0].offerId, next.hookChoice.offerId);
  assert.equal(pkg.hookChoice.text, 'Purana hook jo ab screen par nahi hai', 'the old package is not mutated');
  assert.equal(flagPackage(next), next, 'nothing more to change: the same object back');
});

test('D-A6-4 video: an app record whose hook is no longer on screen is dropped; a package with no hooks is left alone', () => {
  const dropped = flagPackage(videoPkg({ hookChoice: oldChoice('app') }));
  assert.equal(dropped.hookChoice, null);
  assert.equal(dropped.hooks[0].text, HOOK_NOW);
  const bare = { scenes: videoPkg().scenes, hookChoice: oldChoice('owner') };
  assert.equal(flagPackage(bare), bare);
});

test('D-A6-4 image post: an owner record follows the cover hook, with the revision and angle it is given', () => {
  const spec = { slides: slides(), hookChoice: oldChoice('owner') };
  const next = flagSpec(spec, { contentRevision: 'abc123', angleOf: () => 'contrast' });
  assert.deepEqual([next.hookChoice.chosenBy, next.hookChoice.text, next.hookChoice.contentRevision, next.hookChoice.angle], ['owner', slides()[0].hook, 'abc123', 'contrast']);
  assert.equal(next.hookChoice.answerRef.slideId, 'slide-2');
  assert.equal(next.slides[0].hook, slides()[0].hook);
  assert.equal(flagSpec({ ...spec, hookChoice: oldChoice('app') }).hookChoice, null);
  assert.equal(flagSpec(next, { contentRevision: 'zzz' }), next, 'the same hook: the same object back');
});

test('renewChoice: his pick offered against new lines keeps its revision; it is flagged only when a link it had is gone', () => {
  const units = specUnits({ slides: slides() });
  const prior = { ...makeHookChoice(hookOffer(HOOK_NOW, { units, angle: 'problem' }), { chosenBy: 'owner', contentRevision: 7, format: 'image_post' }) };
  const kept = renewChoice(prior, hookOffer(HOOK_NOW, { units, angle: 'problem' }));
  assert.deepEqual([kept.chosenBy, kept.contentRevision, kept.format, kept.flag], ['owner', 7, 'image_post', undefined]);
  const lost = renewChoice(prior, hookOffer(HOOK_NOW, { units: specUnits({ slides: slides('Kuch aur') }), angle: 'problem' }));
  assert.deepEqual([lost.answerRef, lost.flag], [null, 'payoff_deleted']);
  assert.ok(hookChoiceSchema.safeParse(lost).success);
  const never = renewChoice({ ...prior, answerRef: null }, hookOffer(HOOK_NOW, { units: [], angle: 'problem' }));
  assert.equal(never.flag, undefined, 'it never had an answer: nothing to lose');
});

test('payoff_deleted stays honest for a link that was lost at rewrite: an edit that brings the words back clears the flag', () => {
  const flaggedChoice = { ...makeHookChoice(hookOffer(HOOK_NOW, { angle: 'problem' }), { chosenBy: 'owner', contentRevision: 1, format: 'image_post' }), flag: 'payoff_deleted' };
  assert.equal(flagSpec({ slides: slides('Kuch aur'), hookChoice: flaggedChoice }).hookChoice.flag, 'payoff_deleted');
  assert.equal(flagSpec({ slides: slides(), hookChoice: flaggedChoice }).hookChoice.flag, null);
});

test('claimSupported: an "N of M" or a digit list is a figure that needs a source', () => {
  assert.equal(claimSupported('Step 3 of 5 sets up billing', []), false);
  assert.equal(claimSupported('Levels 1,2,3 are now open', []), false);
  assert.equal(claimSupported('Step 3 of 5 sets up billing', ['Step 3 of 5 sets up billing.'], 'en'), true);
});
