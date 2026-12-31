// Tests for src/riso/file/import-timeline.js and import-package.js
// Golden test: buildImportSpec on ep12 inputs must match the spec that make_import.py produced.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-package.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { convert } from '../src/riso/file/import-timeline.js';
import { buildImportSpec, sceneText, buildEditTimeline } from '../src/riso/file/import-package.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures', 'riso-file');
const readJson = (name) => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));

// --- import-timeline.js ---
test('convert: basic stage timeline + clips → import stage timeline', () => {
  const stage = {
    dur: 10.0,
    lines: [
      { n: 1, s: 0.0, e: 2.5 },
      { n: 2, s: 2.5, e: 5.0 },
      { n: 3, s: 5.0, e: 8.0 },
      { n: 4, s: 8.0, e: 10.0 },
    ],
    words: [
      { w: 'hello', s: 0.1, line: 1 },
      { w: 'world', s: 2.6, line: 2 },
      { w: 'foo', s: 5.1, line: 3 },
      { w: 'bar', s: 8.1, line: 4 },
    ],
  };
  const def = { clips: { c1: [1, 2], c2: [3, 4] }, cover: 1.0 };
  const out = convert(stage, def);

  assert.equal(out.fps, 30);
  assert.equal(out.dur, 10.0);
  assert.deepEqual(Object.keys(out.clips).sort(), ['c1', 'c2']);
  assert.equal(out.clips.c1.a, 0);
  assert.equal(out.clips.c2.a, 5.0);  // start of line 3
  assert.equal(out.clips.c2.b, 10.0); // end = dur
  assert.equal(out.ev.cover, 1.0);
  assert.equal(out.caps.length, 4);
  assert.equal(out.caps[0].words[0].w, 'hello');
});

test('convert: cover outside duration throws', () => {
  const stage = { dur: 5.0, lines: [{ n: 1, s: 0, e: 5 }], words: [{ w: 'x', s: 0.1, line: 1 }] };
  assert.throws(() => convert(stage, { clips: { c1: [1] }, cover: 10.0 }), /cover.*not inside/);
});

test('convert: missing line number throws', () => {
  const stage = { dur: 5.0, lines: [{ n: 1, s: 0, e: 5 }], words: [] };
  assert.throws(() => convert(stage, { clips: { c1: [99] }, cover: 1.0 }), /no line 99/);
});

test('convert: unused line throws', () => {
  const stage = { dur: 5.0, lines: [{ n: 1, s: 0, e: 2.5 }, { n: 2, s: 2.5, e: 5 }], words: [] };
  assert.throws(() => convert(stage, { clips: { c1: [1] }, cover: 1.0 }), /in no clip/);
});

test('convert: duplicate line across clips throws', () => {
  const stage = { dur: 5.0, lines: [{ n: 1, s: 0, e: 2.5 }, { n: 2, s: 2.5, e: 5 }], words: [] };
  assert.throws(() => convert(stage, { clips: { c1: [1, 2], c2: [1] }, cover: 1.0 }), /two clips/);
});

// --- ep12 golden test for convert ---
test('convert ep12: output matches import stage timeline structure', () => {
  // This just checks the structure; the full golden compare is in buildImportSpec below.
  const ep12Stage = {
    dur: 101.26,
    lines: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, s: i * 5, e: (i + 1) * 5 })),
    words: [],
  };
  const clips = { clips: { c1: [1, 2, 3], c2: [4, 5], c3: [6, 7, 8], c4: [9, 10], c5: [11, 12], c6: [13, 14], c7: [15, 16, 17], c8: [18] }, cover: 1.5 };
  const out = convert(ep12Stage, clips);
  assert.equal(Object.keys(out.clips).length, 8);
  assert.equal(out.clips.c1.a, 0);
  assert.equal(out.clips.c8.b, 101.26);
});

// --- sceneText ---
test('sceneText: assigns caption words to correct clips', () => {
  const clips = [['c1', { a: 0, b: 5 }], ['c2', { a: 5, b: 10 }]];
  const captions = [
    { start: 0, end: 2, words: [{ text: 'hello', start: 0.5 }, { text: 'world', start: 1.0 }] },
    { start: 5, end: 7, words: [{ text: 'foo', start: 5.5 }] },
  ];
  const result = sceneText(clips, captions);
  assert.equal(result.c1, 'hello world');
  assert.equal(result.c2, 'foo');
});

// --- buildImportSpec golden test ---
test('buildImportSpec ep12: structure matches golden fixture', () => {
  const def = readJson('ep12-import-def.json');
  const evidenceIds = readJson('ep12-evidence-ids.json');
  const tl = readJson('ep12-stage-timeline.json');
  const golden = readJson('ep12-pkg.json');

  // Inject the known video hash and duration from the fixture (no real video needed)
  const videoSha256 = golden.videoSha256;
  const videoDurationS = golden.durationS;

  const spec = buildImportSpec({
    def,
    evidenceIds,
    tl,
    videoPath: 'C:/test/fake.mp4',
    videoSha256,
    videoDurationS,
    receipt: null,
  });

  // Structure checks
  assert.equal(spec.package.scenes.length, golden.package.scenes_count, 'scene count');
  assert.equal(spec.package.claims.length, golden.package.claims_count, 'claim count');
  assert.equal(spec.package.sources.length, golden.package.sources_count, 'source count');
  assert.equal(spec.package.hooks.length, golden.package.hooks_count, 'hook count');
  assert.equal(spec.package.platforms.instagram.hashtags.length, golden.package.ig_hashtags_count, 'ig hashtags');
  assert.equal(spec.package.platforms.youtube.title, golden.package.yt_title, 'yt title');
  assert.deepEqual(spec.package.scenes.map((s) => s.id), golden.package.scene_ids, 'scene ids');
  assert.deepEqual(spec.package.scenes.map((s) => s.role), golden.package.scene_roles, 'scene roles');
  assert.deepEqual(spec.package.hooks.map((h) => h.angle), golden.package.hook_angles, 'hook angles');

  // Timeline
  assert.equal(spec.timeline.schemaVersion, golden.timeline.schemaVersion, 'timeline schema version');
  assert.equal(spec.timeline.fps, golden.timeline.fps, 'fps');
  assert.equal(spec.timeline.durationS, golden.timeline.durationS, 'durationS');
  assert.equal(spec.timeline.scenes.length, golden.timeline.scene_count, 'timeline scenes');
  assert.equal(spec.timeline.captions.length, golden.timeline.caption_count, 'timeline captions');
  assert.deepEqual(spec.timeline.scenes.map((s) => s.sceneId), golden.timeline.scene_ids, 'timeline scene ids');
  assert.equal(spec.timeline.videoSha256, videoSha256, 'video sha256');

  // Cover
  assert.equal(spec.coverAt, golden.coverAt, 'coverAt');

  // Spoken words count (allow minor variations from word boundary handling)
  const spokenWords = spec.spoken.split(' ').length;
  assert.ok(Math.abs(spokenWords - golden.spoken_words) <= 2, `spoken words: got ${spokenWords}, expected ~${golden.spoken_words}`);

  // All scene narrations are non-empty
  for (const scene of spec.package.scenes) {
    assert.ok(scene.narration && scene.narration.length > 0, `scene ${scene.id} has empty narration`);
  }

  // disclosures always present
  assert.ok(spec.package.disclosures, 'disclosures present');
  assert.equal(spec.package.disclosures.syntheticVoice, true);

  // No contentId (new item)
  assert.ok(!spec.contentId, 'no contentId for new item');
});

test('buildImportSpec: his own recorded voice is not called an AI voice; a clone and a stock voice are', () => {
  const synthetic = (more) => buildImportSpec({
    def: { ...readJson('ep12-import-def.json'), ...more }, evidenceIds: readJson('ep12-evidence-ids.json'), tl: readJson('ep12-stage-timeline.json'),
    videoPath: 'x', videoSha256: 'a'.repeat(64), videoDurationS: 101.26,
  }).package.disclosures.syntheticVoice;
  assert.deepEqual([synthetic({ VOICE_SOURCE: 'own_recording', TTS_PROVIDER: 'upload' }), synthetic({}), synthetic({ VOICE_SOURCE: 'stock' })], [false, true, true]);
});

test('buildImportSpec: missing SCENES entry for a clip throws', () => {
  const def = readJson('ep12-import-def.json');
  const evidenceIds = readJson('ep12-evidence-ids.json');
  const tl = readJson('ep12-stage-timeline.json');

  // Corrupt SCENES by removing c1
  const badDef = { ...def, SCENES: Object.fromEntries(Object.entries(def.SCENES).filter(([k]) => k !== 'c1')) };

  assert.throws(() => buildImportSpec({
    def: badDef, evidenceIds, tl,
    videoPath: 'x', videoSha256: 'a'.repeat(64), videoDurationS: 101.26,
  }), /no SCENES entry/);
});

test('buildImportSpec: claim cites unknown source throws', () => {
  const def = readJson('ep12-import-def.json');
  const badDef = {
    ...def,
    CLAIMS: [...def.CLAIMS, { id: 'cx', type: 'confirmed_fact', sourceIds: ['s_unknown'], text: 'test' }],
  };
  const tl = readJson('ep12-stage-timeline.json');
  assert.throws(() => buildImportSpec({
    def: badDef, evidenceIds: {}, tl,
    videoPath: 'x', videoSha256: 'a'.repeat(64), videoDurationS: 101.26,
  }), /unknown sources/);
});
