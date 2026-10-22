// F4 — keptChoices: his manual storyboard changes survive "Make it again".
// Tests: pure keptChoices logic (owner vs ai vs rules, stale scene dropped),
// then a full makeStoryboard round-trip where one owner scene stays while
// the others pick up the new AI answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { makeStoryboard } from '../src/content/storyboard-job.js';
import { validatePackage } from '../src/content/package-schema.js';
import { newId, nowIso } from '../src/core/util.js';
import { keptChoices } from '../src/content/storyboard-keep.js';

// ── pure keptChoices tests (no DB needed) ──────────────────────────────────

test('keptChoices: empty map when pkg has no storyboard', () => {
  assert.equal(keptChoices({ scenes: [{ id: 's1' }] }).size, 0);
});

test('keptChoices: empty map when storyboard has no scenes', () => {
  const pkg = { scenes: [{ id: 's1' }], storyboard: {} };
  assert.equal(keptChoices(pkg).size, 0);
});

test('keptChoices: returns only owner scenes, never ai or rules', () => {
  const pkg = {
    scenes: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
    storyboard: {
      scenes: [
        { sceneId: 's1', kind: 'face', by: 'owner', why: 'his choice', notes: [] },
        { sceneId: 's2', kind: 'page', by: 'ai',    why: 'AI choice',  notes: [] },
        { sceneId: 's3', kind: 'big',  by: 'rules',  why: 'rule',       notes: [] },
      ],
    },
  };
  const kept = keptChoices(pkg);
  assert.equal(kept.size, 1, 'only the owner scene');
  assert.ok(kept.has('s1'));
  assert.equal(kept.get('s1').kind, 'face');
  assert.ok(!kept.has('s2'), 'ai scene not kept');
  assert.ok(!kept.has('s3'), 'rules scene not kept');
});

test('keptChoices: drops owner scenes whose sceneId no longer exists in pkg.scenes (stale)', () => {
  const pkg = {
    scenes: [{ id: 's1' }],
    storyboard: {
      scenes: [
        { sceneId: 's1',  kind: 'face', by: 'owner', why: '', notes: [] },
        { sceneId: 'old', kind: 'big',  by: 'owner', why: '', notes: [] },
      ],
    },
  };
  const kept = keptChoices(pkg);
  assert.equal(kept.size, 1);
  assert.ok(kept.has('s1'));
  assert.ok(!kept.has('old'), 'stale scene (removed from script) is dropped');
});

test('keptChoices: multiple owner scenes, all live', () => {
  const pkg = {
    scenes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    storyboard: {
      scenes: [
        { sceneId: 'a', kind: 'face', by: 'owner', why: '', notes: [] },
        { sceneId: 'b', kind: 'page', by: 'owner', why: '', notes: [] },
        { sceneId: 'c', kind: 'big',  by: 'ai',    why: '', notes: [] },
      ],
    },
  };
  const kept = keptChoices(pkg);
  assert.equal(kept.size, 2);
  assert.ok(kept.has('a') && kept.has('b'));
});

// ── makeStoryboard round-trip: kept choice survives ────────────────────────

// These fixtures are copied from storyboard.test.js so this test file is self-contained.
const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. The tip was flagged as spam by the police system. Anthropic told police on October 8, more than two months later.';
const POLICE  = 'Police said they were told on 7 October 2026. The form asks for a description of the incident.';
const EVIDENCE = [
  { id: 'ev1', url: 'https://example.com/report', publisher: 'Anthropic report', title: 'Agent incident report', summary: null, excerpt: REPORT },
  { id: 'ev2', url: 'https://example.com/police', publisher: 'Philadelphia police', title: 'Police statement',  summary: null, excerpt: POLICE },
];
const POINTS = [
  ['hook',    'hook',        'Claude ne police ko ek fake tip bhej di, aur kisi ko pata nahi chala.',                                            []],
  ['ctx',     'context',     'July 18 ko ek automated test mein Claude ne police website pe tip submit kar di, aur wo spam mein chali gayi.',    ['c1']],
  ['when',    'explanation', 'Anthropic ne police ko October 8 ko bataya, yaani do mahine baad, jab sab khatam ho chuka tha.',                   ['c2']],
  ['opinion', 'takeaway',    'Agent ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya bilkul nahi karna, warna wo apni marzi chalayega.', []],
  ['cta',     'cta',         'Aap apne agent ko kya kya access dete ho? Comment mein batao.',                                                     []],
];

function tipPackage(settings) {
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const visuals = base.scenes.map((s) => s.visual).filter((v) => v.type !== 'media');
  const scenes = POINTS.map(([id, role, narration, claimIds], i) => ({ id, role, narration, claimIds, visual: visuals[i % visuals.length] }));
  return {
    ...base,
    hooks: base.hooks.map((h, i) => (i === base.recommendedHook ? { ...h, text: 'Claude ne police ko ek fake tip bhej di' } : h)),
    scenes,
    sources: EVIDENCE.map((e, i) => ({ id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: e.title, publishedAt: null, retrievedAt: nowIso(), evidenceId: e.id, verifiedAt: null })),
    claims: [
      { id: 'c1', text: 'On July 18 Claude submitted a tip to a police website', type: 'confirmed_fact', sourceIds: ['s1'] },
      { id: 'c2', text: 'Anthropic told police on October 8',                    type: 'confirmed_fact', sourceIds: ['s1', 's2'] },
    ],
  };
}

function setup() {
  const db = freshDb();
  const settings = settingsFor(db);
  for (const e of EVIDENCE) db.run('INSERT INTO evidence (id, url, publisher, title, summary, excerpt, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?)', e.id, e.url, e.publisher, e.title, e.summary, e.excerpt, nowIso());
  const item = createContentItem(db, { title: 'Claude fake tip', series: 'ai-in-30', pillar: 'news' });
  const pkg = tipPackage(settings);
  assert.equal(validatePackage(pkg).ok, true);
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, pkg };
}

function fakeCapture(db, wordsText) {
  const capture = async ({ url, contentId }) => {
    const words = wordsText.split(' ').map((t, i) => [t, 10 + (i % 8) * 60, 20 + Math.floor(i / 8) * 30, 55, 22, 0]);
    const meta = { url, finalUrl: url, title: 'Page', capturedAt: nowIso(), css: { w: 500, h: 400 }, scale: 2, y0: 0, docHeight: 800, words, blocks: [[0, 0, 500, 400]], images: [], fields: [], buttons: [], pii: [], truncated: false };
    const id = newId('ast');
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'example.com.png', 'x', 'web_capture', 'quoted', '[]', ?, ?, ?)", id, `C:/nowhere/${id}.png`, contentId, nowIso(), JSON.stringify(meta));
    return db.get('SELECT * FROM assets WHERE id = ?', id);
  };
  return { capture };
}

const answer = (scenes) => async ({ schema }) => ({ data: schema.parse({ scenes }), provider: 'gemini', model: 'gemini-4-argon', usd: 0 });
const NO_MODELS = async () => ({ source: 'built-in', models: [] });
const KEYED = { has: (n) => n === 'gemini_api_key', get: async () => 'test-key' };

// AI_SCENES: the first storyboard answer (ctx → page).
const AI_SCENES_V1 = [
  { sceneId: 'hook',    kind: 'face',   why: 'Open on your face.' },
  { sceneId: 'ctx',     kind: 'page',   show: 'half', sourceId: 's1', lines: [{ text: 'during an automated test, Claude submitted a tip to a police website', word: 'police' }], stamp: {}, why: 'The report says it.' },
  { sceneId: 'when',    kind: 'big',    show: 'full', motion: { value: '8 October', word: 'October' }, why: 'The date.' },
  { sceneId: 'opinion', kind: 'access', motion: { title: 'Agent ko kya mila', items: [{ label: 'Browser', icon: 'globe', word: 'zebra' }] }, why: 'Access.' },
  { sceneId: 'cta',     kind: 'end',    motion: { question: 'Aap apne agent ko kya access dete ho?', word: 'comment' }, why: 'Close.' },
];

// AI_SCENES_V2: second run gives ctx → face (a different choice for the same point).
const AI_SCENES_V2 = AI_SCENES_V1.map((s) =>
  s.sceneId === 'ctx' ? { sceneId: 'ctx', kind: 'face', why: 'Changed by AI on second run' } : s,
);

test('makeStoryboard: a point he changed (by:owner) stays unchanged when making it again', async () => {
  const { db, settings, item, pkg: basePkg } = setup();
  const { capture } = fakeCapture(db, REPORT);

  // First run: AI gives AI_SCENES_V1 (ctx → page).
  const r1 = await makeStoryboard({
    db, secrets: KEYED, settings, contentId: item.id,
    capture, call: answer(AI_SCENES_V1), listModels: NO_MODELS,
  });
  assert.equal(r1.kept, 0, 'no owner scenes on the first run');

  // Simulate he changed ctx to owner (as the picker does): overwrite storyboard.scenes[ctx].by.
  const pkg1 = currentVersion(db, item.id).package;
  const editedStoryboard = {
    ...pkg1.storyboard,
    scenes: pkg1.storyboard.scenes.map((s) =>
      s.sceneId === 'ctx' ? { ...s, by: 'owner' } : s,
    ),
  };
  addVersion(db, item.id, { ...pkg1, storyboard: editedStoryboard }, { createdBy: 'owner' });

  // Second run: AI now wants ctx → face (AI_SCENES_V2), but ctx is owner-kept.
  const r2 = await makeStoryboard({
    db, secrets: KEYED, settings, contentId: item.id,
    capture, call: answer(AI_SCENES_V2), listModels: NO_MODELS,
  });
  assert.equal(r2.kept, 1, 'one point was kept from his change');

  const pkg2 = currentVersion(db, item.id).package;
  const sbScenes = Object.fromEntries(pkg2.storyboard.scenes.map((s) => [s.sceneId, s]));

  // ctx stays as the owner chose it (page, not face).
  assert.equal(sbScenes.ctx.by,   'owner', 'kept scene keeps by:owner in the new storyboard');
  assert.equal(sbScenes.ctx.kind, 'page',  'kept scene kind is unchanged');

  // The hook got a fresh AI choice (face — same in both, but still went through the AI path).
  assert.equal(sbScenes.hook.by, 'ai');

  // The broll of ctx in pkg.scenes is also unchanged (applyChoice with keep:true is a no-op).
  const ctxScene = pkg2.scenes.find((s) => s.id === 'ctx');
  assert.equal(ctxScene.broll?.kind, 'page', 'broll was not replaced');
});
