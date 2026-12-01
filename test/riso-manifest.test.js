// Phase 1: episode.json schema (Zod). Validates the per-reel manifest Claude writes.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-manifest.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { episodeSchema } from '../src/riso/episode/manifest-schema.js';

const VALID = {
  series: 'AI andar se',
  number: 4,
  title: 'MoE: itna bada model, phir bhi sasta kaise?',
  slug: 'ai-moe-ep4',
  script: 'research/script_v1.md',
  units: 'voice/job-inputs/units_v1.json',
  lineMap: 'voice/job-inputs/line_map.json',
  pick: 'voice/pick.json',
  stage: 'stage/episode.js',
  importDef: 'import/import_def.json',
  clips: 'import/clips.json',
  sources: 'research/sources_v1.md',
  cover: 'COVER-ai-moe-ep4.png',
  credits: 'stage/CREDITS',
};

test('valid episode.json passes schema', () => {
  const result = episodeSchema.safeParse(VALID);
  assert.ok(result.success, `expected valid: ${JSON.stringify(result.error?.issues)}`);
});

test('number must be a positive integer', () => {
  assert.ok(!episodeSchema.safeParse({ ...VALID, number: 0 }).success, 'number 0 should fail');
  assert.ok(!episodeSchema.safeParse({ ...VALID, number: -1 }).success, 'negative should fail');
  assert.ok(!episodeSchema.safeParse({ ...VALID, number: 1.5 }).success, 'float should fail');
  assert.ok(episodeSchema.safeParse({ ...VALID, number: 1 }).success, '1 should pass');
});

test('all path fields reject absolute paths', () => {
  for (const field of ['script', 'units', 'lineMap', 'pick', 'stage', 'importDef', 'clips', 'sources', 'cover', 'credits']) {
    const bad = { ...VALID, [field]: '/absolute/path.json' };
    assert.ok(!episodeSchema.safeParse(bad).success, `${field}: absolute path should fail`);
  }
});

test('all path fields reject path traversal', () => {
  for (const field of ['script', 'units', 'lineMap', 'pick', 'stage', 'importDef', 'clips', 'sources', 'cover', 'credits']) {
    const bad = { ...VALID, [field]: '../escape/path.json' };
    assert.ok(!episodeSchema.safeParse(bad).success, `${field}: traversal should fail`);
  }
});

test('all path fields reject backslash separators', () => {
  for (const field of ['script', 'units']) {
    const bad = { ...VALID, [field]: 'voice\\job-inputs\\units.json' };
    assert.ok(!episodeSchema.safeParse(bad).success, `${field}: backslash path should fail`);
  }
});

test('missing required fields fail', () => {
  for (const field of ['series', 'number', 'title', 'slug', 'script', 'units', 'stage', 'importDef', 'clips']) {
    const { [field]: _dropped, ...rest } = VALID;
    assert.ok(!episodeSchema.safeParse(rest).success, `missing ${field} should fail`);
  }
});

test('optional fields lineMap, pick, sources, cover, credits may be absent', () => {
  const minimal = { series: VALID.series, number: VALID.number, title: VALID.title, slug: VALID.slug, script: VALID.script, units: VALID.units, stage: VALID.stage, importDef: VALID.importDef, clips: VALID.clips };
  const result = episodeSchema.safeParse(minimal);
  assert.ok(result.success, `minimal should pass: ${JSON.stringify(result.error?.issues)}`);
});

test('slug must match reel folder naming rules (lowercase letters, digits, hyphens)', () => {
  assert.ok(episodeSchema.safeParse({ ...VALID, slug: 'ai-moe-ep4' }).success);
  assert.ok(!episodeSchema.safeParse({ ...VALID, slug: 'AI-MOE' }).success, 'uppercase slug should fail');
  assert.ok(!episodeSchema.safeParse({ ...VALID, slug: 'ai moe' }).success, 'space in slug should fail');
  assert.ok(!episodeSchema.safeParse({ ...VALID, slug: '../escape' }).success, 'traversal slug should fail');
});

test('series must be a non-empty string', () => {
  assert.ok(!episodeSchema.safeParse({ ...VALID, series: '' }).success);
  assert.ok(episodeSchema.safeParse({ ...VALID, series: 'AI andar se' }).success);
});

test('path fields reject double-dot segments inside the path', () => {
  const bad = { ...VALID, script: 'research/../../../etc/passwd' };
  assert.ok(!episodeSchema.safeParse(bad).success, 'double-dot inside path should fail');
});

// ---- Finding #6: relPath hardening ----

test('relPath rejects paths over 260 characters', () => {
  const longPath = 'a/' + 'b'.repeat(260);
  const bad = { ...VALID, script: longPath };
  assert.ok(!episodeSchema.safeParse(bad).success, 'path longer than 260 chars should fail');
});

test('relPath rejects paths with a colon', () => {
  const bad = { ...VALID, script: 'C:research/script.md' };
  assert.ok(!episodeSchema.safeParse(bad).success, 'colon in path should fail');
});

test('relPath rejects paths with only a dot segment', () => {
  const bad = { ...VALID, script: 'research/./script.md' };
  assert.ok(!episodeSchema.safeParse(bad).success, 'dot-only segment should fail');
});

test('relPath rejects paths with an empty segment (double slash)', () => {
  const bad = { ...VALID, script: 'research//script.md' };
  assert.ok(!episodeSchema.safeParse(bad).success, 'empty segment (double slash) should fail');
});

test('relPath rejects Windows device names as path segments (con, nul, prn)', () => {
  for (const name of ['con', 'nul', 'prn', 'aux', 'com1', 'lpt1', 'CON', 'NUL.md']) {
    const bad = { ...VALID, script: `research/${name}` };
    assert.ok(!episodeSchema.safeParse(bad).success, `Windows device name '${name}' should fail`);
  }
});

test('relPath still allows valid paths like research/script_v1.md', () => {
  const good = { ...VALID, script: 'research/script_v1.md' };
  assert.ok(episodeSchema.safeParse(good).success, 'valid path should pass');
});
