// Tests for src/riso/file/import-def-schema.js and clips-schema.js
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-schemas.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { importDefSchema, checkIgHashtags, checkYtChapters, checkDisclosureNotes, HOOK_ANGLES, SCENE_ROLES, CLAIM_TYPES } from '../src/riso/file/import-def-schema.js';
import { clipsSchema } from '../src/riso/file/clips-schema.js';

// --- Minimal valid import_def.json (the same keys make_import.py uses) ---
const VALID_DEF = {
  NOTE: 'ep12 test fixture',
  TOPIC: { title: 'Thinking mode', pillar: 'AI explainer', series: 'AI andar se' },
  SOURCES: [{ id: 's1', url: 'https://openai.com/index/learning-to-reason-with-llms/', publisher: 'OpenAI' }],
  CLAIMS: [{ id: 'c1', type: 'confirmed_fact', sourceIds: ['s1'], text: 'A thinking model writes intermediate reasoning.' }],
  SCENES: {
    c1: { id: 'hook', role: 'hook', headline: 'AI sochta hai', kicker: 'Thinking mode', claimIds: [] },
    c2: { id: 'ctasc', role: 'cta', headline: 'Comment mein batao', sub: 'like karo', claimIds: [] },
  },
  HOOKS: [
    { text: 'Hook 1', angle: 'question', rationale: "Viewer's own ChatGPT" },
    { text: 'Hook 2', angle: 'outcome', rationale: 'Two-student analogy' },
    { text: 'Hook 3', angle: 'myth', rationale: 'Common myth corrected' },
  ],
  HOOK_RATIONALE: 'Brand-first hook',
  COVER: ['cover', 1.5],
  COVER_TEXT: 'Thinking mode mein AI kya karta hai?',
  IG_CAPTION: ['Thinking mode on karte ho? #AIPopUp #HindiAI #TechHindi #AIAndarSe #ExplainedInHindi'],
  IG_HASHTAGS: ['#AIPopUp', '#HindiAI', '#TechHindi', '#AIAndarSe', '#ExplainedInHindi'],
  YT_TITLE: 'ChatGPT Thinking mode andar kya karta hai?',
  YT_DESCRIPTION: ['About this video.'],
  YT_TAGS: ['ai', 'thinking'],
  STOCK: 'None',
  HOW: 'Made by Claude Code',
  TTS_PROVIDER: 'indicf5-clone',
  VOICE_SOURCE: 'own_clone',
  VOICE_CONSENT: true,
  VOICE_ASSET_NAME: 'AI clone of the creator\'s voice',
  VOICE_LICENSE: 'IndicF5 MIT',
  VOICE_NOTE: 'The narration is an AI clone.',
  MUSIC: 'none',
  SFX: 'none',
  NOTE: 'ai-thinking-ep12',
};

test('valid import_def passes schema', () => {
  const r = importDefSchema.safeParse(VALID_DEF);
  assert.ok(r.success, `expected valid: ${JSON.stringify(r.error?.issues?.slice(0, 3))}`);
});

test('missing TOPIC fails', () => {
  const { TOPIC: _t, ...rest } = VALID_DEF;
  assert.ok(!importDefSchema.safeParse(rest).success, 'missing TOPIC should fail');
});

test('missing SOURCES fails', () => {
  const { SOURCES: _s, ...rest } = VALID_DEF;
  assert.ok(!importDefSchema.safeParse(rest).success, 'missing SOURCES should fail');
});

test('source url must be https', () => {
  const bad = { ...VALID_DEF, SOURCES: [{ ...VALID_DEF.SOURCES[0], url: 'http://example.com' }] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'http URL should fail');
});

test('scene id must match ^[a-z0-9-]{1,12}$', () => {
  const badScenes = { ...VALID_DEF.SCENES, c1: { ...VALID_DEF.SCENES.c1, id: 'UPPERCASE' } };
  assert.ok(!importDefSchema.safeParse({ ...VALID_DEF, SCENES: badScenes }).success, 'uppercase scene id should fail');

  const tooLong = { ...VALID_DEF.SCENES, c1: { ...VALID_DEF.SCENES.c1, id: 'a'.repeat(13) } };
  assert.ok(!importDefSchema.safeParse({ ...VALID_DEF, SCENES: tooLong }).success, '13-char scene id should fail');
});

test('scene role must be in SCENE_ROLES', () => {
  const bad = { ...VALID_DEF.SCENES, c1: { ...VALID_DEF.SCENES.c1, role: 'unknown_role' } };
  assert.ok(!importDefSchema.safeParse({ ...VALID_DEF, SCENES: bad }).success, 'unknown role should fail');
});

test('all valid SCENE_ROLES pass', () => {
  for (const role of SCENE_ROLES) {
    const good = { ...VALID_DEF.SCENES, c1: { ...VALID_DEF.SCENES.c1, role } };
    const r = importDefSchema.safeParse({ ...VALID_DEF, SCENES: good });
    assert.ok(r.success, `role ${role} should pass: ${JSON.stringify(r.error?.issues?.slice(0, 2))}`);
  }
});

test('claim type must be in CLAIM_TYPES', () => {
  const bad = { ...VALID_DEF, CLAIMS: [{ ...VALID_DEF.CLAIMS[0], type: 'fake_type' }] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'fake claim type should fail');
});

test('all valid CLAIM_TYPES pass', () => {
  for (const type of CLAIM_TYPES) {
    const good = { ...VALID_DEF, CLAIMS: [{ ...VALID_DEF.CLAIMS[0], type }] };
    const r = importDefSchema.safeParse(good);
    assert.ok(r.success, `claim type ${type} should pass`);
  }
});

test('exactly 3 hooks required', () => {
  const two = { ...VALID_DEF, HOOKS: VALID_DEF.HOOKS.slice(0, 2) };
  assert.ok(!importDefSchema.safeParse(two).success, '2 hooks should fail');

  const four = { ...VALID_DEF, HOOKS: [...VALID_DEF.HOOKS, VALID_DEF.HOOKS[0]] };
  assert.ok(!importDefSchema.safeParse(four).success, '4 hooks should fail');
});

test('hook angle must be in HOOK_ANGLES', () => {
  const bad = { ...VALID_DEF, HOOKS: [{ ...VALID_DEF.HOOKS[0], angle: 'trick' }, ...VALID_DEF.HOOKS.slice(1)] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'bad angle should fail');
});

test('all valid HOOK_ANGLES pass', () => {
  for (const angle of HOOK_ANGLES) {
    const good = { ...VALID_DEF, HOOKS: [{ ...VALID_DEF.HOOKS[0], angle }, ...VALID_DEF.HOOKS.slice(1)] };
    const r = importDefSchema.safeParse(good);
    assert.ok(r.success, `hook angle ${angle} should pass`);
  }
});

test('hook text over 120 chars fails', () => {
  const bad = { ...VALID_DEF, HOOKS: [{ ...VALID_DEF.HOOKS[0], text: 'a'.repeat(121) }, ...VALID_DEF.HOOKS.slice(1)] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'hook text > 120 should fail');
});

test('hook rationale over 200 chars fails', () => {
  const bad = { ...VALID_DEF, HOOKS: [{ ...VALID_DEF.HOOKS[0], rationale: 'a'.repeat(201) }, ...VALID_DEF.HOOKS.slice(1)] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'hook rationale > 200 should fail');
});

// --- IG hashtag cross-checks ---
test('checkIgHashtags: 6 hashtags in list fails', () => {
  const issues = checkIgHashtags(['#a', '#b', '#c', '#d', '#e', '#f'], '#a #b #c #d #e #f');
  assert.ok(issues.some((i) => i.includes('6')), `expected 6-hashtag failure: ${issues}`);
});

test('checkIgHashtags: hashtag in list but not caption fails', () => {
  const issues = checkIgHashtags(['#missing'], '#other caption text');
  assert.ok(issues.some((i) => i.includes('#missing')), `expected missing-in-caption failure: ${issues}`);
});

test('checkIgHashtags: 5 hashtags all in caption passes', () => {
  const caption = '#AIPopUp #HindiAI #TechHindi #AIAndarSe #ExplainedInHindi';
  const issues = checkIgHashtags(['#AIPopUp', '#HindiAI', '#TechHindi', '#AIAndarSe', '#ExplainedInHindi'], caption);
  assert.deepEqual(issues, []);
});

test('schema: 6 IG hashtags fails', () => {
  const tags = ['#t1', '#t2', '#t3', '#t4', '#t5', '#t6'];
  const caption = tags.join(' ');
  const bad = { ...VALID_DEF, IG_HASHTAGS: tags, IG_CAPTION: [caption] };
  assert.ok(!importDefSchema.safeParse(bad).success, '6 IG hashtags should fail');
});

test('schema: hashtag in list but not in caption fails', () => {
  const bad = { ...VALID_DEF, IG_HASHTAGS: ['#NotInCaption'], IG_CAPTION: ['no tags here'] };
  assert.ok(!importDefSchema.safeParse(bad).success, 'hashtag not in caption should fail');
});

// --- YT chapters cross-checks ---
test('checkYtChapters: chapter starts at 0:00, 3 chapters pass', () => {
  const desc = ['0:00 Intro', '0:30 Section 2', '1:00 Section 3'].join('\n');
  const issues = checkYtChapters(desc, [['0:00', 'Intro']]);
  assert.deepEqual(issues, []);
});

test('checkYtChapters: first chapter not 0:00 fails', () => {
  const desc = ['0:10 Late start', '0:30 S2', '1:00 S3'].join('\n');
  const issues = checkYtChapters(desc, [['0:00', 'Intro']]);
  assert.ok(issues.some((i) => i.includes('0:00')), `expected 0:00 failure: ${issues}`);
});

test('checkYtChapters: chapter gap < 10s fails', () => {
  const desc = ['0:00 Intro', '0:05 Too soon', '0:30 OK'].join('\n');
  const issues = checkYtChapters(desc, [['0:00', 'Intro']]);
  assert.ok(issues.some((i) => i.includes('5 s')), `expected gap failure: ${issues}`);
});

test('checkYtChapters: no chapters in description fails when CHAPTER_STARTS set', () => {
  const issues = checkYtChapters('No timestamps here', [['0:00', 'Intro']]);
  assert.ok(issues.some((i) => i.includes('no chapter')), `expected no-chapters failure: ${issues}`);
});

// --- Disclosure notes ---
test('checkDisclosureNotes: 4 custom + 2 auto = 6 total passes', () => {
  const issues = checkDisclosureNotes(['n1', 'n2', 'n3', 'n4'], null);
  assert.deepEqual(issues, []);
});

test('checkDisclosureNotes: 5 custom notes (7 total) fails', () => {
  const issues = checkDisclosureNotes(['n1', 'n2', 'n3', 'n4', 'n5'], null);
  assert.ok(issues.length > 0, 'expected failure for 7 total notes');
});

// --- clips-schema.js ---
const VALID_CLIPS = {
  clips: { c1: [1, 2, 3], c2: [4, 5], c3: [6, 7, 8] },
  cover: 1.5,
};

test('valid clips.json passes schema', () => {
  const r = clipsSchema.safeParse(VALID_CLIPS);
  assert.ok(r.success, `expected valid: ${JSON.stringify(r.error?.issues)}`);
});

test('clips: cover must be non-negative', () => {
  assert.ok(!clipsSchema.safeParse({ ...VALID_CLIPS, cover: -1 }).success, 'negative cover should fail');
  assert.ok(clipsSchema.safeParse({ ...VALID_CLIPS, cover: 0 }).success, 'zero cover should pass');
});

test('clips: empty clip list fails', () => {
  const bad = { ...VALID_CLIPS, clips: { ...VALID_CLIPS.clips, c1: [] } };
  assert.ok(!clipsSchema.safeParse(bad).success, 'empty clip should fail');
});

test('clips: duplicate line number across clips fails', () => {
  const bad = { ...VALID_CLIPS, clips: { c1: [1, 2], c2: [2, 3] } }; // 2 is in both
  assert.ok(!clipsSchema.safeParse(bad).success, 'duplicate line should fail');
});

test('clips: missing clips field fails', () => {
  const { clips: _c, ...rest } = VALID_CLIPS;
  assert.ok(!clipsSchema.safeParse(rest).success, 'missing clips should fail');
});

test('clips: missing cover field fails', () => {
  const { cover: _cv, ...rest } = VALID_CLIPS;
  assert.ok(!clipsSchema.safeParse(rest).success, 'missing cover should fail');
});

test('an advice claim may have no source (our own example); a factual claim still needs one (4 Dec, real Ep.4 def)', () => {
  const claim = VALID_DEF.CLAIMS[0];
  const withAdvice = { ...VALID_DEF, CLAIMS: [...VALID_DEF.CLAIMS, { ...claim, id: 'c-own', type: 'advice', sourceIds: [] }] };
  assert.ok(importDefSchema.safeParse(withAdvice).success, 'advice without a source passes, as in the app QC');
  const factual = { ...VALID_DEF, CLAIMS: [...VALID_DEF.CLAIMS, { ...claim, id: 'c-bad', type: 'confirmed_fact', sourceIds: [] }] };
  const r = importDefSchema.safeParse(factual);
  assert.ok(!r.success, 'a factual claim without a source is refused');
  assert.match(JSON.stringify(r.error.issues), /needs at least one source/);
});
