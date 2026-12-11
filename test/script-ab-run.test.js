// The A/B runner with a FAKE model: no network, no database, no keys. scripts/eval/script-ab-core.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CASES, parseCases, buildArmPrompts, runAb } from '../scripts/eval/script-ab-core.mjs';
import { CRAFT_V2_RULES } from '../src/scripting/generate.js';

const settings = {
  brand: { name: 'Demo Channel', promise: 'Short, clear lessons.', tone: 'friendly and plain' },
  audience: { segments: ['beginners'], skillLevel: 'beginner', geography: 'India', language: 'hinglish' },
  production: { durationTargetSeconds: 40, durationMaxSeconds: 60, wordsPerSecond: 2.5 },
  publishing: { instagram: { maxHashtags: 5 } },
};

const scene = (id, role, narration) => ({ id, role, narration, visual: { type: 'title', headline: 'Demo' }, claimIds: [] });
const goodScript = (extra = {}) => ({
  question: 'How do I use the demo widget?',
  problem: 'Beginners get stuck with the widget.',
  takeaway: 'Save first, then change settings.',
  hooks: [0, 1, 2].map((i) => ({ text: `Widget hook number ${i}`, angle: 'question', rationale: 'because it asks the question' })),
  recommendedHook: 0,
  hookRationale: 'It asks the question the viewer has.',
  scenes: [scene('s1', 'hook', 'Aap widget kholte ho aur kaam atak jata hai.'), scene('s2', 'context', 'Pehle settings dekho.'), scene('s3', 'demo', 'Phir save karo.'), scene('s4', 'cta', 'Follow karo. Ab wapas widget wali baat dekho.')],
  claims: [],
  demo: { required: false, instructions: [] },
  cta: { text: 'Follow karo', action: 'follow' },
  cover: { text: 'Widget trick' },
  youtube: { title: 'Widget trick for beginners', description: 'A short demo of the widget trick.', tags: ['widget'] },
  instagram: { caption: 'A short demo of the widget trick.', hashtags: ['widget'] },
  disclosureNotes: [],
  ...extra,
});

const cases = [{ id: 'c1', title: 'Made-up widget basics' }, { id: 'c2', title: 'Made-up gadget setup', pillar: 'tools', language: 'hinglish' }];
const noSleep = async () => {};

test('parseCases accepts the documented shape and caps at 40', () => {
  const many = Array.from({ length: 55 }, (_, i) => ({ id: `c${i}`, title: `Made-up topic number ${i}` }));
  const parsed = parseCases(many);
  assert.equal(MAX_CASES, 40);
  assert.equal(parsed.cases.length, 40);
  assert.equal(parsed.dropped, 15);
});

test('parseCases refuses bad input with a plain message', () => {
  assert.throws(() => parseCases({}), /array/i);
  assert.throws(() => parseCases([]), /no cases/i);
  assert.throws(() => parseCases([{ id: 'x' }]), /title/i);
  assert.throws(() => parseCases([{ id: 'a', title: 'Same topic here' }, { id: 'a', title: 'Other topic here' }]), /duplicate/i);
});

test('buildArmPrompts: A is the unchanged prompt, B differs only by the v2 rules', () => {
  const { A, B } = buildArmPrompts(cases[0], settings);
  assert.equal(B.user, A.user);
  assert.equal(B.system, `${A.system}\n${CRAFT_V2_RULES}`);
  assert.match(A.user, /Made-up widget basics/);
});

test('buildArmPrompts does not change its inputs and passes sources through', () => {
  const c = { id: 'c3', title: 'Made-up source topic', sources: [{ publisher: 'Example Docs', title: 'Widget docs', url: 'https://example.invalid/x' }] };
  const frozen = structuredClone(c);
  const { A } = buildArmPrompts(c, settings);
  assert.deepEqual(c, frozen);
  assert.match(A.user, /Example Docs/);
});

test('runAb calls the model once per arm, A then B, and scores both', async () => {
  const calls = [];
  const callModel = async ({ system, arm, caseId }) => {
    calls.push(`${caseId}:${arm}`);
    assert.equal(system.includes(CRAFT_V2_RULES), arm === 'B');
    return { data: goodScript(), provider: 'fake', model: 'fake-model:free' };
  };
  const out = await runAb({ cases, callModel, settings, delayMs: 0, sleep: noSleep });
  assert.deepEqual(calls, ['c1:A', 'c1:B', 'c2:A', 'c2:B']);
  assert.equal(out.cases.length, 2);
  for (const c of out.cases) {
    for (const arm of [c.A, c.B]) {
      assert.equal(arm.status, 'ok');
      assert.equal(arm.model, 'fake-model:free');
      assert.equal(arm.score.features.relate, true);
      assert.equal(arm.score.features.loop, true);
    }
  }
});

test('runAb waits between calls (not before the first)', async () => {
  const sleeps = [];
  await runAb({ cases, callModel: async () => ({ data: goodScript(), provider: 'fake', model: 'm:free' }), settings, delayMs: 250, sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(sleeps.length, 3);
  assert.ok(sleeps.every((ms) => ms === 250));
});

test('an answer that fails the script schema is marked invalid and not scored', async () => {
  const out = await runAb({ cases: [cases[0]], callModel: async () => ({ data: { question: 'x' }, provider: 'fake', model: 'm:free' }), settings, sleep: noSleep });
  assert.equal(out.cases[0].A.status, 'invalid');
  assert.equal(out.cases[0].A.score, null);
  assert.match(out.cases[0].A.error, /schema|invalid/i);
});

test('a 429 is retried a bounded number of times, then the arm is skipped', async () => {
  let n = 0;
  const callModel = async () => { n += 1; const e = new Error('rate limited'); e.status = 429; throw e; };
  const out = await runAb({ cases: [cases[0]], callModel, settings, sleep: noSleep, retries: 2 });
  assert.equal(out.cases[0].A.status, 'skipped');
  assert.equal(out.cases[0].B.status, 'skipped');
  assert.equal(n, 6); // (1 try + 2 retries) x 2 arms
});

test('a 503 that clears on the second try is scored', async () => {
  let n = 0;
  const callModel = async () => {
    n += 1;
    if (n === 1) { const e = new Error('busy'); e.status = 503; throw e; }
    return { data: goodScript(), provider: 'fake', model: 'm:free' };
  };
  const out = await runAb({ cases: [cases[0]], callModel, settings, sleep: noSleep, retries: 2 });
  assert.equal(out.cases[0].A.status, 'ok');
  assert.equal(out.cases[0].A.attempts, 2);
});

test('a non-retryable error skips the arm after one call and the run goes on', async () => {
  let n = 0;
  const callModel = async ({ caseId }) => {
    n += 1;
    if (caseId === 'c1') throw new Error('bad request');
    return { data: goodScript(), provider: 'fake', model: 'm:free' };
  };
  const out = await runAb({ cases, callModel, settings, sleep: noSleep });
  assert.equal(out.cases[0].A.status, 'skipped');
  assert.equal(out.cases[1].A.status, 'ok');
  assert.equal(n, 4);
});

test('a free-only refusal from the model function stops the whole run', async () => {
  const callModel = async () => { const e = new Error('paid model'); e.code = 'free_only_refused'; throw e; };
  await assert.rejects(runAb({ cases, callModel, settings, sleep: noSleep }), (err) => err.code === 'free_only_refused');
});

test('the run stops early after several skipped arms in a row', async () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, title: `Made-up topic number ${i}` }));
  let n = 0;
  const callModel = async () => { n += 1; throw new Error('provider down'); };
  const out = await runAb({ cases: many, callModel, settings, sleep: noSleep, maxConsecutiveSkips: 4 });
  assert.equal(n, 4);
  assert.match(out.meta.stoppedEarly, /4/);
  assert.equal(out.cases.filter((c) => c.A.status === 'not_run').length, out.cases.length - 2);
});

test('runAb does not mutate the cases', async () => {
  const frozen = structuredClone(cases);
  await runAb({ cases, callModel: async () => ({ data: goodScript(), provider: 'fake', model: 'm:free' }), settings, sleep: noSleep });
  assert.deepEqual(cases, frozen);
});
