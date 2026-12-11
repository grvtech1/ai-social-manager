// The harness command (scripts/eval/script-ab.mjs main()) with a fake model: exit codes, the dry run, the free-only refusal.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../scripts/eval/script-ab.mjs';
import { CRAFT_V2_RULES } from '../src/scripting/generate.js';

const settings = {
  brand: { name: 'Demo Channel', promise: 'Short, clear lessons.', tone: 'friendly and plain' },
  audience: { segments: ['beginners'], skillLevel: 'beginner', geography: 'India', language: 'hinglish' },
  production: { durationTargetSeconds: 40, durationMaxSeconds: 60, wordsPerSecond: 2.5 },
  publishing: { instagram: { maxHashtags: 5 } },
};
const scene = (id, role, narration) => ({ id, role, narration, visual: { type: 'title', headline: 'Demo' }, claimIds: [] });
const script = {
  question: 'How do I use the demo widget?', problem: 'Beginners get stuck with the widget.', takeaway: 'Save first, then change settings.',
  hooks: [0, 1, 2].map((i) => ({ text: `Widget hook number ${i}`, angle: 'question', rationale: 'because it asks the question' })),
  recommendedHook: 0, hookRationale: 'It asks the question the viewer has.',
  scenes: [scene('s1', 'hook', 'Aap widget kholte ho aur kaam atak jata hai.'), scene('s2', 'context', 'Pehle settings dekho.'), scene('s3', 'demo', 'Phir save karo.'), scene('s4', 'cta', 'Follow karo. Ab wapas widget wali baat dekho.')],
  claims: [], demo: { required: false, instructions: [] }, cta: { text: 'Follow karo', action: 'follow' }, cover: { text: 'Widget trick' },
  youtube: { title: 'Widget trick for beginners', description: 'A short demo of the widget trick.', tags: ['widget'] },
  instagram: { caption: 'A short demo of the widget trick.', hashtags: ['widget'] }, disclosureNotes: [],
};

const made = [];
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function setup(cases = [{ id: 'c1', title: 'Made-up widget basics' }, { id: 'c2', title: 'Made-up gadget setup' }]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-cli-'));
  made.push(dir);
  const casesFile = path.join(dir, 'cases.json');
  fs.writeFileSync(casesFile, JSON.stringify(cases));
  const io = { out: [], err: [] };
  const base = { stdout: (s) => io.out.push(s), stderr: (s) => io.err.push(s), settings, sleep: async () => {} };
  return { dir, casesFile, outDir: path.join(dir, 'out'), io, base };
}
const boom = () => { throw new Error('the model must not be built or called'); };

test('no arguments: usage and exit 1', async () => {
  const { base, io } = setup();
  assert.equal(await main([], base), 1);
  assert.match(io.err.join('\n'), /usage/i);
});

test('--dry-run prints the cases and models and makes no call', async () => {
  const { casesFile, base, io } = setup();
  const code = await main([casesFile, '--dry-run'], { ...base, makeCall: boom });
  assert.equal(code, 0);
  const text = io.out.join('\n');
  assert.match(text, /2 case/);
  assert.match(text, /:free/);
  assert.match(text, /dry run/i);
});

test('--dry-run notes cases over the cap of 40', async () => {
  const many = Array.from({ length: 45 }, (_, i) => ({ id: `c${i}`, title: `Made-up topic number ${i}` }));
  const { casesFile, base, io } = setup(many);
  assert.equal(await main([casesFile, '--dry-run'], { ...base, makeCall: boom }), 0);
  assert.match(io.out.join('\n'), /40 case/);
  assert.match(io.out.join('\n'), /5 .*(dropped|over)/i);
});

test('a paid leg is refused with exit 2 before any call, even in a dry run', async () => {
  for (const argv of [['--legs=anthropic'], ['--legs=openrouter,github_models'], ['--legs=agentrouter', '--dry-run']]) {
    const { casesFile, base, io, outDir } = setup();
    assert.equal(await main([casesFile, `--out=${outDir}`, ...argv], { ...base, makeCall: boom }), 2);
    assert.match(io.err.join('\n'), /free/i);
    assert.equal(fs.existsSync(outDir), false);
  }
});

test('Gemini needs --gemini-free-key, otherwise exit 2', async () => {
  const { casesFile, base, io } = setup();
  assert.equal(await main([casesFile, '--legs=gemini', '--dry-run'], { ...base, makeCall: boom }), 2);
  assert.match(io.err.join('\n'), /gemini/i);
  assert.equal(await main([casesFile, '--legs=gemini', '--gemini-free-key', '--dry-run'], { ...base, makeCall: boom }), 0);
});

test('a real run needs --out and --secrets-dir (no default location), exit 1 otherwise', async () => {
  const { casesFile, outDir, base, io } = setup();
  assert.equal(await main([casesFile], { ...base, makeCall: boom }), 1);
  assert.match(io.err.join('\n'), /--out/);
  assert.equal(await main([casesFile, `--out=${outDir}`], { ...base }), 1);
  assert.match(io.err.join('\n'), /--secrets-dir/);
  assert.equal(fs.existsSync(outDir), false);
});

test('a bad or missing cases file is exit 1 with a plain message', async () => {
  const { dir, base, io } = setup();
  assert.equal(await main([path.join(dir, 'nope.json'), '--dry-run'], base), 1);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{not json');
  assert.equal(await main([bad, '--dry-run'], base), 1);
  assert.match(io.err.join('\n'), /json|cases/i);
});

test('a full run with a fake model writes report.md and results.json and exits 0', async () => {
  const { casesFile, outDir, base, io } = setup();
  const seen = [];
  const makeCall = ({ plan, secretsDir }) => {
    assert.ok(plan.length >= 1);
    assert.equal(secretsDir, 'SECRETS-PLACEHOLDER');
    return async ({ system, arm }) => { seen.push([arm, system.includes(CRAFT_V2_RULES)]); return { data: script, provider: 'openrouter', model: plan[0].model }; };
  };
  const code = await main([casesFile, `--out=${outDir}`, '--secrets-dir=SECRETS-PLACEHOLDER', '--delay-ms=0'], { ...base, makeCall });
  assert.equal(code, 0);
  assert.deepEqual(seen, [['A', false], ['B', true], ['A', false], ['B', true]]);
  const report = fs.readFileSync(path.join(outDir, 'report.md'), 'utf8');
  assert.match(report, /# Script A\/B report/);
  assert.match(report, /## c1 — Made-up widget basics/);
  const results = JSON.parse(fs.readFileSync(path.join(outDir, 'results.json'), 'utf8'));
  assert.equal(results.cases.length, 2);
  assert.equal(results.summary.paired, 2);
  assert.ok(results.meta.models.every((m) => m.endsWith(':free')));
  assert.doesNotMatch(JSON.stringify(results), /SECRETS-PLACEHOLDER/);
  assert.match(io.out.join('\n'), /report\.md/);
});

test('a run where every call fails still writes the report and exits 3', async () => {
  const { casesFile, outDir, base } = setup([{ id: 'c1', title: 'Made-up widget basics' }]);
  const makeCall = () => async () => { throw Object.assign(new Error('busy'), { status: 503 }); };
  const code = await main([casesFile, `--out=${outDir}`, '--secrets-dir=x', '--delay-ms=0'], { ...base, makeCall });
  assert.equal(code, 3);
  assert.match(fs.readFileSync(path.join(outDir, 'report.md'), 'utf8'), /skipped/);
});

test('a free-only refusal from the model stops the run with exit 2', async () => {
  const { casesFile, outDir, base, io } = setup();
  const makeCall = () => async () => { throw Object.assign(new Error('paid model'), { code: 'free_only_refused' }); };
  assert.equal(await main([casesFile, `--out=${outDir}`, '--secrets-dir=x', '--delay-ms=0'], { ...base, makeCall }), 2);
  assert.match(io.err.join('\n'), /paid model/);
});

test('--max-cases limits the run', async () => {
  const { casesFile, outDir, base } = setup();
  let n = 0;
  const makeCall = () => async () => { n += 1; return { data: script, provider: 'openrouter', model: 'm:free' }; };
  assert.equal(await main([casesFile, `--out=${outDir}`, '--secrets-dir=x', '--delay-ms=0', '--max-cases=1'], { ...base, makeCall }), 0);
  assert.equal(n, 2);
});
