// The script writer's hook guidance must agree with the app's own hook QC (3 Nov 2026: 35 of 56 QC reports warned on
// hooks because the writer was shown "Please don't…" / "…mat karna" examples of 9–13 words). Every template example is
// checked by the same functions QC runs, and a draft whose recommended hook warns is switched to a sibling that passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { defaultSettings } from '../src/core/settings.js';
import { HOOK_TEMPLATES, HOOK_TEMPLATE_IDS, hookTemplateHint, pickPassingHook } from '../src/scripting/hooks.js';
import { aiScriptSchema, ON_SCREEN_RULE, packageFromAnswer } from '../src/scripting/generate.js';
import { validatePackage } from '../src/content/package-schema.js';
import { hookLengthCheck, hookCheck, hookOpenerStyleCheck, hookTitleWordsCheck, hookRehookCheck } from '../src/qc/hook.js';
import { aiTells } from '../src/qc/human-writing.js';

const ANGLES = ['question', 'outcome', 'myth', 'contrast', 'news', 'mistake'];
// Neutral words after the re-hook so the estimated video passes 15 s (hook.rehook skips shorter ones).
const FILLER = 'Main step by step screen pe dikhata hoon, aap saath mein try karo, aur jo kaam ka lage woh save karke rakho.'; // hinglish-ok: test narration

const examplePkg = (ex) => ({
  hooks: [{ text: ex.hook }], recommendedHook: 0, cover: { text: ex.onScreen },
  scenes: [
    { narration: `${ex.hook} ${ex.loop}`, visual: { type: 'title', headline: ex.onScreen } },
    { narration: `${ex.context} ${ex.rehook} ${FILLER}`, visual: { type: 'broll' } },
  ],
});

test('every hook template example passes the hook checks QC runs, and the AI-sounding phrase check', () => {
  assert.ok(HOOK_TEMPLATES.length >= 10, 'ten templates');
  for (const t of HOOK_TEMPLATES) {
    const pkg = examplePkg(t.example);
    const checks = [hookLengthCheck(pkg), hookCheck(pkg), hookOpenerStyleCheck(pkg), hookTitleWordsCheck(pkg), hookRehookCheck(pkg)];
    for (const c of checks) assert.equal(c?.status, 'pass', `${t.id}: ${c?.id} → ${c?.detail}`);
    const ex = t.example;
    const tells = aiTells([['hook', ex.hook], ['narration', `${ex.loop} ${ex.context} ${ex.rehook}`]], [], { hinglish: true });
    assert.deepEqual(tells, [], `${t.id}: AI-sounding phrase`);
  }
});

test('templates have unique ids and a valid angle each', () => {
  assert.equal(new Set(HOOK_TEMPLATE_IDS).size, HOOK_TEMPLATES.length);
  for (const t of HOOK_TEMPLATES) {
    assert.match(t.id, /^[a-z-]{2,30}$/);
    assert.ok(ANGLES.includes(t.angle), `${t.id} angle ${t.angle}`);
  }
});

test('the writer prompt names every template and the measured hook rules, with no advice-first example', () => {
  const hint = hookTemplateHint();
  for (const id of HOOK_TEMPLATE_IDS) assert.ok(hint.includes(id), `names ${id}`);
  assert.match(hint, /at most 8 words/i);
  assert.match(hint, /company, product or person/i);
  assert.match(hint, /advice or a warning/i);
  assert.match(hint, /version number/i);
  assert.match(hint, /at most 2 numbers/i);
  assert.match(hint, /8–12 seconds.*advance the demo/i);
  assert.match(hint, /five seconds.*show the result/i);
  assert.match(hint, /3–5 words/);
  assert.match(hint, /three different approaches/i);
  assert.doesNotMatch(hint, /please don'?t|mat karna/i, 'no advice-first example left');
});

test('on-screen rule: the hook headline and the cover are 3–5 words', () => {
  assert.match(ON_SCREEN_RULE, /hook scene headline and the cover text.*3–5 words/i);
});

test('the AI answer may name its template; an unknown template id is refused', () => {
  const hookObj = (template) => ({ text: 'Aap ChatGPT galat use kar rahe ho.', angle: 'mistake', rationale: 'Correction opener.', ...(template ? { template } : {}) }); // hinglish-ok: test hook
  const hooksShape = aiScriptSchema.shape.hooks;
  assert.equal(hooksShape.safeParse([hookObj('you-are-wrong'), hookObj(), hookObj('list')]).success, true);
  assert.equal(hooksShape.safeParse([hookObj('bogus'), hookObj(), hookObj()]).success, false);
});

// An AI answer whose recommended hook (0) opens with a brand name and advice; hook 1 passes every check.
const answer = (over = {}) => ({
  question: 'Kya aap ChatGPT sahi use karte ho?', // hinglish-ok: test fixture
  problem: 'Log ek line ka sawaal poochte hain.', // hinglish-ok: test fixture
  takeaway: 'Sawaal mein context do.', // hinglish-ok: test fixture
  hooks: [
    { text: 'ChatGPT ko aise sawaal mat poochna.', angle: 'mistake', rationale: 'Warning opener.', template: 'you-are-wrong' }, // hinglish-ok: test fixture
    { text: 'Aap ChatGPT galat use kar rahe ho.', angle: 'mistake', rationale: 'Correction opener.', template: 'you-are-wrong' }, // hinglish-ok: test fixture
    { text: 'Ye prompt jawab do guna behtar karta hai.', angle: 'outcome', rationale: 'Result opener.', template: 'result-first' }, // hinglish-ok: test fixture
  ],
  recommendedHook: 0,
  hookRationale: 'Warning grabs attention.',
  scenes: [
    { id: 's1', role: 'hook', narration: 'ChatGPT ko aise sawaal mat poochna. Teen galtiyan, teesri sabse common hai.', visual: { type: 'title', headline: 'Aap bhi yahi galti?' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's2', role: 'context', narration: 'Pehli galti, aap ek line ka sawaal poochte ho. Lekin ek problem aur hai.', visual: { type: 'title', headline: 'Ek line ka sawaal' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's3', role: 'explanation', narration: 'Sawaal mein apna kaam, apni zaroorat aur ek example likho.', visual: { type: 'title', headline: 'Context do' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's4', role: 'takeaway', narration: 'Context doge to jawab seedha kaam ka aayega.', visual: { type: 'title', headline: 'Context = accha jawab' }, claimIds: [] }, // hinglish-ok: test fixture
    { id: 's5', role: 'cta', narration: 'Comment karo PROMPT, main template bhej dunga.', visual: { type: 'cta', headline: 'Comment karo PROMPT' }, claimIds: [] }, // hinglish-ok: test fixture
  ],
  claims: [{ id: 'c1', text: 'Sawaal mein context do.', type: 'advice', sourceIds: [] }], // hinglish-ok: test fixture
  demo: { required: false, instructions: [] },
  cta: { text: 'Comment karo PROMPT', action: 'comment' }, // hinglish-ok: test fixture
  cover: { text: 'Aap bhi yahi galti?' }, // hinglish-ok: test fixture
  youtube: { title: 'ChatGPT prompt galti: 3 cheezein', description: 'ChatGPT se better jawab kaise lein.', tags: ['chatgpt prompt'] }, // hinglish-ok: test fixture
  instagram: { caption: 'ChatGPT se better jawab ka tareeka.', hashtags: ['#ChatGPT'] }, // hinglish-ok: test fixture
  disclosureNotes: [],
  ...over,
});

test('pickPassingHook switches a warning hook to a sibling that passes, rewriting scene 1, without mutating input', () => {
  const data = answer();
  const before = JSON.stringify(data);
  const { data: out, swap } = pickPassingHook(data);
  assert.equal(JSON.stringify(data), before, 'input not mutated');
  assert.equal(out.recommendedHook, 1);
  assert.equal(out.scenes[0].narration, 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.'); // hinglish-ok: test expectation
  assert.deepEqual(out.scenes.slice(1), data.scenes.slice(1), 'other scenes untouched');
  assert.equal(swap.from, 0);
  assert.equal(swap.to, 1);
  assert.ok(swap.warned.includes('hook.opener_style') || swap.warned.includes('hook.formula'), `warned: ${swap.warned}`);
  assert.match(out.hookRationale, /hook 2/i);
  assert.ok(out.hookRationale.length <= 300);
  // The filed draft really passes the hook checks QC runs on it.
  for (const c of [hookLengthCheck(out), hookCheck(out), hookOpenerStyleCheck(out)]) assert.equal(c.status, 'pass', `${c.id} → ${c.detail}`);
});

test('pickPassingHook joins the new hook to the rest of scene 1 with one full stop, never two or none', () => {
  // The AI's hook has no full stop but scene 1 adds one; the sibling ends with its own.
  const hooks = answer().hooks.map((h, i) => (i === 0 ? { ...h, text: 'ChatGPT ko aise sawaal mat poochna' } : h)); // hinglish-ok: test fixture
  const { data: out } = pickPassingHook(answer({ hooks }));
  assert.equal(out.scenes[0].narration, 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.'); // hinglish-ok: test expectation
  // The sibling has no full stop of its own: one is added.
  const bare = answer().hooks.map((h, i) => (i === 1 ? { ...h, text: 'Aap ChatGPT galat use kar rahe ho' } : h)); // hinglish-ok: test fixture
  const { data: out2 } = pickPassingHook(answer({ hooks: bare }));
  assert.equal(out2.scenes[0].narration, 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.'); // hinglish-ok: test expectation
});

test('pickPassingHook leaves the draft alone when the hook text stops mid-word in scene 1', () => {
  const hooks = answer().hooks.map((h, i) => (i === 0 ? { ...h, text: 'ChatGPT ko aise saw' } : h)); // hinglish-ok: test fixture
  const { swap } = pickPassingHook(answer({ hooks }));
  assert.equal(swap, null);
});

test('pickPassingHook never switches during a hook-style experiment (the arm would change)', () => {
  const { swap } = pickPassingHook(answer(), { experiment: { variable: 'hook_style', variant: 'fayda' } });
  assert.equal(swap, null);
});

test('pickPassingHook keeps a recommended hook that already passes', () => {
  const data = answer({ recommendedHook: 1, scenes: answer().scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.' } : s)) }); // hinglish-ok: test fixture
  const { data: out, swap } = pickPassingHook(data);
  assert.equal(swap, null);
  assert.equal(out, data, 'same object back when nothing changes');
});

test('pickPassingHook leaves the draft alone when scene 1 does not start with the recommended hook', () => {
  const data = answer({ scenes: answer().scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Kuch aur shuruaat. Teen galtiyan, teesri sabse common hai.' } : s)) }); // hinglish-ok: test fixture
  const { data: out, swap } = pickPassingHook(data);
  assert.equal(swap, null);
  assert.equal(out, data);
});

test('pickPassingHook keeps a hook-angle experiment: only hooks of the same angle are candidates', () => {
  const hooks = answer().hooks.map((h, i) => (i === 1 ? { ...h, angle: 'outcome' } : h));
  const { swap } = pickPassingHook(answer({ hooks }), { experiment: { variable: 'hook_angle', variant: 'mistake' } });
  assert.equal(swap, null, 'the only passing sibling has another angle, so no switch');
});

test('pickPassingHook leaves the draft alone when no hook passes', () => {
  const bad = { text: 'OpenAI ne GPT-6 launch kiya hai dosto aaj.', angle: 'news', rationale: 'News.' }; // hinglish-ok: test fixture
  const { swap } = pickPassingHook(answer({ hooks: [answer().hooks[0], bad, bad] }));
  assert.equal(swap, null);
});

test('packageFromAnswer files the passing hook, keeps the template ids, and the package validates', () => {
  const settings = defaultSettings();
  const draft = { item: { title: 'ChatGPT prompt', pillar: 'tutorial' }, topic: null, series: null, sources: [], joined: null, timeSensitive: false, language: 'hinglish', pack: null };
  const pkg = packageFromAnswer(draft, settings, { data: answer(), provider: 'test', model: 'test' });
  assert.equal(pkg.recommendedHook, 1);
  assert.ok(pkg.scenes[0].narration.startsWith(pkg.hooks[1].text), 'scene 1 opens with the filed hook (hook.matches)');
  assert.ok(pkg.platforms.instagram.caption.includes(pkg.hooks[1].text), 'the caption carries the filed hook');
  const v = validatePackage(pkg);
  assert.equal(v.ok, true, JSON.stringify(v.issues?.slice(0, 3)));
  assert.equal((v.value ?? pkg).hooks[2].template, 'result-first', 'template id survives validation');
});

test('A6: pickPassingHook never replaces a hook the owner chose, even when it warns in QC', () => {
  const hookChoice = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: 'ChatGPT ko aise sawaal mat poochna.', answerRef: null, contentRevision: 2, format: 'video', angle: 'problem' }; // hinglish-ok: test fixture
  const data = answer({ hookChoice });
  const { data: out, swap } = pickPassingHook(data);
  assert.equal(swap, null);
  assert.equal(out, data, 'the same object back: nothing rewritten');
  assert.equal(out.recommendedHook, 0);
  // the app's own earlier choice does not protect a hook
  assert.ok(pickPassingHook(answer({ hookChoice: { ...hookChoice, chosenBy: 'app' } })).swap);
});
