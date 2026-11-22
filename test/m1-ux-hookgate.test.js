// M1 Lane C — A2: Hook gate before recording.
// Tests the pure server-side function scriptHookVerdicts(pkg, settings).
// No network, no AI, no DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptHookVerdicts } from '../src/qc/hook-gate.js';
import { hookChecksFor, openingValueCheck, earlyValueIn, DEFER_VALUE } from '../src/qc/hook.js';
import { hookTemplateHint, HOOK_TEMPLATES } from '../src/scripting/hooks.js';

// ── Minimal package builders ───────────────────────────────────────────────────

/** A package that should pass all three hook checks. */
function goodPkg() {
  return {
    recommendedHook: 0,
    hooks: [
      { text: 'Aapka data khatam?', angle: 'question', rationale: 'test' },
    ],
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: 'Aap bhi ye galti karte ho? End mein 3 fixes bataunga.',
        visual: { type: 'title', headline: 'Data khatam' },
        broll: null,
        claimIds: [],
      },
      {
        id: 's2',
        role: 'explanation',
        narration: 'Pehle samjho kya hota hai jab data band ho jaata hai.',
        visual: { type: 'bullets', heading: 'Kya hota hai', items: ['slow', 'disconnect'] },
        claimIds: [],
      },
    ],
    cover: { text: 'Data khatam' },
    platforms: {
      youtube: {
        title: 'Data khatam hone par kya karo',
        tags: ['data', 'tips'],
      },
    },
    presenter: { mode: 'camera', assetId: 'asset-1', focusY: 0.4 },
    disclosures: { syntheticVoice: false, aiGeneratedVisuals: false, illustrativeVisuals: false },
  };
}

/** A package that fails the hook formula check (no address to viewer, no loop). */
function badHookPkg() {
  return {
    ...goodPkg(),
    scenes: [
      {
        id: 's1',
        role: 'hook',
        narration: 'OpenAI ne aaj ek naya model release kiya.',
        visual: { type: 'title', headline: 'OpenAI launch' },
        broll: null,
        claimIds: [],
      },
      {
        id: 's2',
        role: 'explanation',
        narration: 'Yeh model pehle se behtar hai.',
        visual: { type: 'bullets', heading: 'Features', items: ['fast', 'smart'] },
        claimIds: [],
      },
    ],
    cover: { text: 'OpenAI launch' },
    hooks: [{ text: 'OpenAI ne model release kiya', angle: 'news', rationale: 'test' }],
  };
}

/** Settings stub: only the fields scriptHookVerdicts reads. */
function minSettings() {
  return {
    production: { motion: 'static' },
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

test('scriptHookVerdicts: returns exactly 3 verdict objects', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  assert.equal(verdicts.length, 3, 'should return 3 verdicts');
});

test('scriptHookVerdicts: each verdict has id, question, status, hint', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  for (const v of verdicts) {
    assert.ok('id' in v,       `verdict missing id: ${JSON.stringify(v)}`);
    assert.ok('question' in v, `verdict missing question: ${JSON.stringify(v)}`);
    assert.ok('status' in v,   `verdict missing status: ${JSON.stringify(v)}`);
    assert.ok('hint' in v,     `verdict missing hint: ${JSON.stringify(v)}`);
    assert.ok(
      v.status === 'pass' || v.status === 'warn',
      `status must be pass or warn, got: ${v.status}`,
    );
  }
});

test('scriptHookVerdicts: questions are in Hinglish (contain Devanagari or Hinglish words)', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  const HINGLISH_WORDS = ['mein', 'ya', 'pehli', 'Frame', 'Title', 'search', 'chehra', 'payoff', 'jaisa', 'karo'];
  for (const v of verdicts) {
    const hasHinglish = HINGLISH_WORDS.some((w) => v.question.toLowerCase().includes(w.toLowerCase()));
    assert.ok(hasHinglish, `question is not Hinglish: "${v.question}"`);
  }
});

test('scriptHookVerdicts: first verdict covers the hook formula (pehli line / problem + payoff)', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  const first = verdicts[0];
  // The Hinglish question about the first line
  assert.ok(
    first.question.toLowerCase().includes('pehli') ||
    first.question.toLowerCase().includes('line') ||
    first.question.toLowerCase().includes('problem'),
    `first verdict question should mention "pehli line": "${first.question}"`,
  );
  assert.equal(first.id, 'hook.formula', 'first verdict id should be hook.formula');
});

test('scriptHookVerdicts: second verdict covers frame 0 (chehra/bada text)', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  const second = verdicts[1];
  assert.ok(
    second.question.toLowerCase().includes('frame') ||
    second.question.toLowerCase().includes('chehra') ||
    second.question.toLowerCase().includes('0'),
    `second verdict question should mention frame 0: "${second.question}"`,
  );
  assert.equal(second.id, 'hook.first_frame', 'second verdict id should be hook.first_frame');
});

test('scriptHookVerdicts: third verdict covers title / search', () => {
  const verdicts = scriptHookVerdicts(goodPkg(), minSettings());
  const third = verdicts[2];
  assert.ok(
    third.question.toLowerCase().includes('title') ||
    third.question.toLowerCase().includes('search'),
    `third verdict question should mention title/search: "${third.question}"`,
  );
  assert.equal(third.id, 'title.keyword', 'third verdict id should be title.keyword');
});

test('scriptHookVerdicts: a bad hook package gets warn status for hook.formula', () => {
  const verdicts = scriptHookVerdicts(badHookPkg(), minSettings());
  const formula = verdicts.find((v) => v.id === 'hook.formula');
  assert.equal(formula.status, 'warn', 'bad hook should produce a warn for hook.formula');
  assert.ok(formula.hint && formula.hint.length > 0, 'warn verdict should include a non-empty hint');
});

test('scriptHookVerdicts: a good package passes or warns but never throws', () => {
  assert.doesNotThrow(() => scriptHookVerdicts(goodPkg(), minSettings()));
});

test('the pre-recording hook and alternative keep the shared continuation in view', () => {
  const pkg = goodPkg();
  const text = 'Aap PDF se sawaal poochhte ho?';
  pkg.recommendedHook = 0;
  pkg.hooks = [{ text }, { text: 'Aapke PDF mein galat page mila?' }];
  pkg.scenes[0].narration = `${text} Fix end mein bataunga.`;
  const before = scriptHookVerdicts(pkg, minSettings())[0];
  assert.equal(before.status, 'warn');
  assert.match(before.detail, /wait for the payoff/);
  assert.match(hookChecksFor(pkg, 1).find((r) => r.id === 'hook.early_value').detail, /wait for the payoff/);
  assert.equal(pkg.scenes[0].narration, `${text} Fix end mein bataunga.`);
});

test('an early planned demo is recognised at the supplied pace and a late demo is flagged', () => {
  const pkg = { scenes: [{ role: 'hook', narration: 'Aap PDF se sawaal poochhte ho aur galat page milta hai?' }, { role: 'demo', narration: 'Page PDF mein kholo.' }] };
  assert.match(openingValueCheck(pkg, { wordsPerSecond: 3 }).detail, /3\.7 s/);
  assert.equal(openingValueCheck(pkg, { wordsPerSecond: 3 }).status, 'pass');
  assert.equal(openingValueCheck(pkg, { wordsPerSecond: 2 }).status, 'warn');
});

test('scriptHookVerdicts: is pure — calling twice gives the same result', () => {
  const pkg = goodPkg();
  const s = minSettings();
  const a = scriptHookVerdicts(pkg, s);
  const b = scriptHookVerdicts(pkg, s);
  assert.deepEqual(a, b, 'scriptHookVerdicts is not deterministic');
});

test('scriptHookVerdicts: does not mutate the package', () => {
  const pkg = goodPkg();
  const before = JSON.stringify(pkg);
  scriptHookVerdicts(pkg, minSettings());
  assert.equal(JSON.stringify(pkg), before, 'scriptHookVerdicts must not mutate the package');
});

// 22 Nov (his choice "Combined"): a loop is fine on top of an early concrete detail; the swipe-file examples stay in the writer prompt
test('an open loop after an early concrete detail passes; a loop as the only early value still warns', () => {
  const withDetail = { scenes: [{ role: 'hook', narration: 'AI ne 30 din bataye. PDF mein 7 din likhe the. Fix end mein bataunga.' }, { role: 'context', narration: 'Pehle samjho.' }] };
  const r = openingValueCheck(withDetail, { wordsPerSecond: 3 });
  assert.equal(r.status, 'pass');
  assert.match(r.detail, /concrete detail comes first \("30 din"\)/);
  const result = { scenes: [{ role: 'hook', narration: 'Ye poori website maine 2 minute mein banayi. Kaise, end mein dikhaunga.' }] };
  assert.equal(openingValueCheck(result, { wordsPerSecond: 3 }).status, 'pass');
  const only = { scenes: [{ role: 'hook', narration: 'Aap PDF se sawaal poochhte ho? Fix end mein bataunga.' }] };
  assert.equal(openingValueCheck(only, { wordsPerSecond: 3 }).status, 'warn', 'the loop alone is not value');
  assert.equal(earlyValueIn('Kya aap jaante ho ek baat'), null, 'no number, no result: no detail');
  // every spelling of "at the end" defers, so the writer never sees it as a loop line (code review, 22 Nov)
  for (const phrase of ['end mein fix dunga', 'end tak dikhaunga', 'aakhir mein bataunga', 'aakhri mein bataunga', 'aakhiri tak dekho']) { // hinglish-ok: spoken delay phrases under test
    assert.ok(DEFER_VALUE.test(phrase), `"${phrase}" defers the payoff`);
  }
  for (const phrase of ['frontend mein ek button', 'spend kam karo', 'aakhri step simple hai']) { // hinglish-ok: spoken phrases under test
    assert.ok(!DEFER_VALUE.test(phrase), `"${phrase}" is not a delay`);
  }
});

test('the writer prompt keeps every swipe-file example hook but never an end-deferring loop line', () => {
  const hint = hookTemplateHint();
  for (const t of HOOK_TEMPLATES) {
    assert.ok(hint.includes(`- ${t.id} (`), t.id);
    if (t.example?.hook) assert.ok(hint.includes(t.example.hook), `example hook of ${t.id} kept`);
  }
  assert.doesNotMatch(hint.split('HOOK TEMPLATES')[1], /end (mein|me|tak)\b/i, 'no "end mein" loop in the template lines');
  const list = HOOK_TEMPLATES.find((t) => t.id === 'list');
  if (list?.example?.loop && !/end (mein|me|tak)/i.test(list.example.loop)) assert.ok(hint.includes(list.example.loop), 'a specific loop line is kept');
  assert.match(hint, /open loop .* allowed only AFTER/i);
});
