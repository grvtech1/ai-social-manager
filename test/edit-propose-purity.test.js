// R5 P3a: the propose core is pure and never throws on garbage (src/content/edit-propose/*).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-purity.test.js
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEditorCommand } from '../src/content/edit-project.js';
import { aliasOf, aliasesFor, realId, resolveCommand } from '../src/content/edit-propose/aliases.js';
import { buildInputs } from '../src/content/edit-propose/inputs.js';
import { buildPrompt } from '../src/content/edit-propose/prompt.js';
import { AI_KINDS } from '../src/content/edit-propose/schema.js';
import { isPlainCaption, isSpellingOnly, plainText, scrub, unsafeKind, withoutAddresses } from '../src/content/edit-propose/text.js';
import { validateProposal } from '../src/content/edit-propose/validate.js';
import { deepFreeze, item, makeCtx, makeProject, proposal, seeded } from './edit-propose-fixture.js';

const DIR = path.join(import.meta.dirname, '..', 'src', 'content', 'edit-propose');
// The job side (R5 P3b) reaches the database, the queue and the AI on purpose; its own allow-lists are in edit-propose-job-static.test.js.
const JOB_SIDE = new Set(['propose.js', 'accept.js', 'context.js', 'job.js']);
const FILES = fs.readdirSync(DIR).filter((f) => f.endsWith('.js') && !JOB_SIDE.has(f));
const REQUEST = 'cut the slips in point 2 and fix caption spelling';

test('the propose core imports only the editor schemas, errors, util, the zero-import prompt wrapper, what a recording still says (pure) and itself', () => {
  const allowed = new Set(['zod', '../edit-project.js', '../said-words.js', '../../core/errors.js', '../../core/util.js', '../../ai/untrusted.js']);
  assert.ok(FILES.length >= 7, FILES.join());
  for (const file of FILES) {
    const source = fs.readFileSync(path.join(DIR, file), 'utf8');
    for (const [, spec] of source.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.ok(allowed.has(spec) || /^\.\/[a-z-]+\.js$/.test(spec), `${file} imports ${spec}`);
    }
  }
});

const importsOf = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
const UNTRUSTED_FILE = path.join(DIR, '..', '..', 'ai', 'untrusted.js');

test('prompt.js imports only its policy limits and the zero-import untrusted wrapper, not the 25-module llm.js', async () => {
  assert.deepEqual(importsOf(path.join(DIR, 'prompt.js')).sort(), ['../../ai/untrusted.js', './policy.js']);
  assert.deepEqual(importsOf(UNTRUSTED_FILE), [], 'untrusted.js imports nothing');
  assert.ok(!FILES.some((f) => importsOf(path.join(DIR, f)).includes('../../ai/llm.js')), 'no propose file reaches llm.js');
  const wrapper = await import('../src/ai/untrusted.js');
  const llm = await import('../src/ai/llm.js');
  assert.equal(llm.untrusted, wrapper.untrusted, 'llm.js re-exports the same function');
  assert.equal(llm.UNTRUSTED_RULE, wrapper.UNTRUSTED_RULE, 'llm.js re-exports the same rule text');
});

test('the propose core has no clock, randomness, disk, network, process, console or dynamic code', () => {
  const banned = /\bDate\b|Math\.random|crypto|node:|require\(|import\(|\bfetch\b|XMLHttpRequest|process\.|console\.|\beval\b|new Function|setTimeout|setInterval|\bdb\b/;
  for (const file of FILES) {
    const code = fs.readFileSync(path.join(DIR, file), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.ok(!banned.test(code), `${file}: ${code.match(banned)?.[0]}`);
  }
});

test('the propose core can neither apply, version, approve nor publish: it names none of them', () => {
  const never = /applyEditorDraft|addVersion|commandEditorDraft|restoreEditorVersion|approv|publish|enqueue|queue\.js|store\.js|edit-drafts|presenter-actions|structuredCall/;
  for (const file of FILES) {
    const code = fs.readFileSync(path.join(DIR, file), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l) && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');
    const hits = [...code.matchAll(new RegExp(never, 'g'))].map((m) => m[0]);
    // The words approve/publish appear only as refused names and in the prompt's "never" rule.
    assert.deepEqual(hits.filter((h) => !/approv|publish/.test(h)), [], file);
  }
});

test('frozen arguments go through every step, and the same arguments give the same results', () => {
  const project = deepFreeze(makeProject());
  const ctx = deepFreeze(makeCtx());
  const raw = deepFreeze(proposal(item({ type: 'take.exclude', takeId: 't1', firstWord: 25, lastWord: 26 }), item({ type: 'pace.set', speed: 1.03 })));
  const before = JSON.stringify([project, ctx, raw]);
  const once = () => {
    const inputs = buildInputs(project, ctx, REQUEST);
    return { inputs, prompt: buildPrompt(inputs, { attempt: 2 }), verdict: validateProposal(raw, project, ctx) };
  };
  const [a, b] = [once(), once()];
  assert.equal(a.verdict.accepted.length, 2);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify([project, ctx, raw]), before, 'the arguments are as they were');
});

// Property-style garbage with a fixed seed: the same cases on every run.
const KEYS = ['type', 'cmd', 'why', 'items', 'reply', 'sceneId', 'lineId', 'takeId', 'toIndex', 'speed', 'text', 'cueIndex', 'firstWord', 'lastWord', 'side', 'decision', 'layout', 'volumeDb', 'face', 'broll', 'enabled', 'sceneIndex', 'wordIndex', '__proto__', 'constructor', 'prototype', 'publish', 'assetId', 'startMs', 'pointOrderFixed', 'moveAllowed'];
const ZW = String.fromCharCode(0x200b);
const STRINGS = [`sk-${ZW}abcd1234EFGH5678`, `h${ZW}ttps:${ZW}//a`, `C${ZW}:\\Users\\x`, 'evil.ru', 'file:///C:/Users/a b/c.mp4', 'Bearer x.y.z', '+91 98765 43210', 'Gemni -> Gemini 5k','', ' ', 'p1', 'p9', 'l3', 't1', 'drop', 'face', 'start', 'pace.set', 'publish', 'asset.relink', '__proto__', '<script>alert(1)</script>', 'https://evil.example/x', 'C:\\Users\\x\\y.mp4', 'a@b.org', '\u0000\u202E', 'x'.repeat(5000), 'word '.repeat(300), '{\\an8}', '\uD83D\uDE00', 'Gemini is the free AI'];
const NUMBERS = [0, -0, 1, 1.03, -1, 0.5, 9, 10, 25, 26, 119, 120, 12000, 12001, 1e308, -1e308, Number.MIN_VALUE, NaN, Infinity, -Infinity, 2 ** 53];

function garbage(rand, depth = 0) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const roll = rand();
  if (roll < 0.1) return null;
  if (roll < 0.15) return undefined;
  if (roll < 0.2) return rand() < 0.5;
  if (roll < 0.35) return pick(NUMBERS);
  if (roll < 0.55) return pick(STRINGS);
  if (depth > 5) return pick(STRINGS);
  if (roll < 0.7) return Array.from({ length: Math.floor(rand() * 5) }, () => garbage(rand, depth + 1));
  return Object.fromEntries(Array.from({ length: Math.floor(rand() * 6) }, () => [pick(KEYS), garbage(rand, depth + 1)]));
}

const VALID_ITEMS = [
  item({ type: 'line.decision', lineId: 'l3', decision: 'drop' }), item({ type: 'take.exclude', takeId: 't1', firstWord: 25, lastWord: 26 }),
  item({ type: 'trim.atWord', sceneIndex: 1, wordIndex: 25, side: 'start' }), item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' }),
  item({ type: 'scene.layout', sceneId: 'p2', layout: 'face' }), item({ type: 'pace.set', speed: 1.03 }), item({ type: 'pauses.set', face: 0.9 }),
  item({ type: 'music.set', volumeDb: -26 }), item({ type: 'sfx.set', enabled: false }), item({ type: 'point.move', sceneId: 'p3', toIndex: 3 }),
];

/** A valid item with one random spot replaced, removed or added to: most of these reach the deep checks. */
function mutate(rand, value, depth = 0) {
  if (value === null || typeof value !== 'object' || (depth > 0 && rand() < 0.3)) return garbage(rand, 4);
  const entries = Object.entries(value);
  const at = Math.floor(rand() * (entries.length + 1));
  if (at === entries.length) return { ...value, [KEYS[Math.floor(rand() * KEYS.length)]]: garbage(rand, 4) };
  const [key, child] = entries[at];
  const rest = Object.fromEntries(entries.filter(([k]) => k !== key));
  return rand() < 0.25 ? rest : { ...rest, [key]: mutate(rand, child, depth + 1) };
}

test('garbage answers never throw and nothing unsafe is ever accepted (2,400 seeded cases)', () => {
  const rand = seeded(20261124);
  const project = deepFreeze(makeProject());
  const ctx = deepFreeze(makeCtx());
  const failures = [];
  let accepted = 0;
  for (let i = 0; i < 2400; i += 1) {
    const raw = i % 2 === 0 ? garbage(rand) : proposal(...Array.from({ length: 1 + Math.floor(rand() * 4) }, () => mutate(rand, VALID_ITEMS[Math.floor(rand() * VALID_ITEMS.length)])));
    let result;
    try {
      result = validateProposal(raw, project, ctx);
    } catch (err) {
      failures.push(`${i}: threw ${err?.message}`);
      continue;
    }
    if (!Array.isArray(result.accepted) || !Array.isArray(result.rejected) || typeof result.reply !== 'string') failures.push(`${i}: bad shape`);
    let moved = false;
    for (const a of result.accepted) {
      accepted += 1;
      moved = moved || a.command.type === 'point.move';
      if (moved && a.command.type === 'trim.atWord') failures.push(`${i}: a trim accepted after a move`);
      const ok = [...AI_KINDS, 'words.cut'].includes(a.command.type) && typeof a.index === 'number' && a.why.length > 0 && a.why.length <= 160 && unsafeKind(a.why) === null && !/[<>]/.test(a.why);
      if (!ok) failures.push(`${i}: unsafe accepted ${JSON.stringify(a)}`);
      try { parseEditorCommand(a.command); } catch { failures.push(`${i}: accepted command the editor refuses`); }
      if (a.command.type === 'caption.override' && !isPlainCaption(a.command.text)) failures.push(`${i}: impure caption`);
    }
    for (const r of result.rejected) if (typeof r.reason !== 'string' || r.reason === '' || /[<>]/.test(r.reason) || !(r.index === null || Number.isInteger(r.index))) failures.push(`${i}: bad rejection ${JSON.stringify(r)}`);
  }
  assert.deepEqual(failures.slice(0, 5), []);
  assert.ok(accepted > 50, `only ${accepted} cases reached acceptance: the mutations are not deep enough`);
  assert.equal({}.publish, undefined);
  assert.equal({}.isAdmin, undefined);
});

test('garbage project and context never throw (800 seeded cases)', () => {
  const rand = seeded(7);
  const raw = proposal(...VALID_ITEMS);
  const failures = [];
  for (let i = 0; i < 800; i += 1) {
    const project = i % 3 === 0 ? garbage(rand) : mutate(rand, makeProject());
    const ctx = i % 3 === 1 ? garbage(rand) : mutate(rand, makeCtx());
    try {
      const result = validateProposal(raw, project, ctx);
      if (!Array.isArray(result.accepted)) failures.push(`${i}: shape`);
      const free = ctx !== null && typeof ctx === 'object' && ctx.pointOrderFixed === false;
      if (!free && result.accepted.some((a) => a.command.type === 'point.move')) failures.push(`${i}: a point moved though the order was not known to be free`);
      try {
        const inputs = buildInputs(project, ctx, REQUEST);
        if (inputs.moveAllowed !== free || (!free && /point\.move/.test(buildPrompt(inputs).system))) failures.push(`${i}: move offered though the order was not known to be free`);
      } catch (err) { if (!['validation_failed', 'words_unsure'].includes(err?.code)) failures.push(`${i}: buildInputs threw ${err?.message}`); }
    } catch (err) {
      failures.push(`${i}: threw ${err?.message}`);
    }
  }
  assert.deepEqual(failures.slice(0, 5), []);
});

test('the text and alias helpers never throw on anything', () => {
  const rand = seeded(99);
  const aliases = aliasesFor(makeProject(), ['t']);
  const failures = [];
  for (let i = 0; i < 1500; i += 1) {
    const value = garbage(rand);
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
    try {
      unsafeKind(value); unsafeKind(text); scrub(value, 400); scrub(text, 40); plainText(value, 160); plainText(text, 160); withoutAddresses(value); withoutAddresses(text);
      isSpellingOnly(value, text); isSpellingOnly(text, value); isPlainCaption(value); isPlainCaption(text);
      realId(aliases, 'scene', value); aliasOf(aliases, 'take', value); aliasOf(aliases, value, 'x'); realId(aliases, value, 'p1');
      if (value !== null && typeof value === 'object') resolveCommand(value, aliases);
    } catch (err) {
      failures.push(`${i}: ${err?.message}`);
    }
  }
  assert.deepEqual(failures.slice(0, 5), []);
});
