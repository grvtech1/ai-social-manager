// H4: Storyboard "AI video" mode — when pkg.presenter.mode === 'none', the planner
// follows retention rules: moving opening, paced visuals, source pages for claims,
// AI clip suggestions for real-world actions, and the comment keyword on the closing card.
// The AI's face choice on the opening is rejected; sourced-claim points without a page
// are flagged; the closing end card must carry the CTA keyword.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { nowIso } from '../src/core/util.js';
import {
  aiVideoRules,
  checkAiVideoPlan,
  checkChoice,
  planStoryboard,
  pointContexts,
  ruleChoice,
  storyPrompts,
} from '../src/scripting/storyboard.js';

// ─── Fixtures ──────────────────────────────────────────────────────────────

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. The tip was flagged as spam by the police system. Anthropic told police on October 8, more than two months later.';
const POLICE = 'Police said they were told on 7 October 2026. The form asks for a description of the incident.';

const EVIDENCE = [
  { id: 'ev1', url: 'https://example.com/report', publisher: 'Anthropic report', title: 'Agent incident report', summary: null, excerpt: REPORT },
  { id: 'ev2', url: 'https://example.com/police', publisher: 'Philadelphia police', title: 'Police statement', summary: null, excerpt: POLICE },
];

const POINTS = [
  ['hook', 'hook', 'Claude ne police ko ek fake tip bhej di, aur kisi ko pata nahi chala.', []],
  ['ctx', 'context', 'July 18 ko ek automated test mein Claude ne police website pe tip submit kar di, aur wo spam mein chali gayi.', ['c1']],
  ['when', 'explanation', 'Anthropic ne police ko October 8 ko bataya, yaani do mahine baad, jab sab khatam ho chuka tha.', ['c2']],
  ['opinion', 'takeaway', 'Agent ko sirf ye mat batao ki kya karna hai, ye bhi batao ki kya bilkul nahi karna, warna wo apni marzi chalayega.', []],
  ['cta', 'cta', 'Aap apne agent ko kya kya access dete ho? Comment mein batao.', []],
];

/** A valid script with presenter.mode === 'none' (full AI video, cloned voice, no camera). */
function aiPkg(settings, { ctaAction = 'comment' } = {}) {
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const visuals = base.scenes.map((s) => s.visual).filter((v) => v.type !== 'media');
  const scenes = POINTS.map(([id, role, narration, claimIds], i) => ({
    id, role, narration, claimIds, visual: visuals[i % visuals.length],
  }));
  return {
    ...base,
    hooks: base.hooks.map((h, i) => (i === base.recommendedHook ? { ...h, text: 'Claude ne police ko ek fake tip bhej di' } : h)),
    scenes,
    sources: EVIDENCE.map((e, i) => ({
      id: `s${i + 1}`, url: e.url, publisher: e.publisher, title: e.title,
      publishedAt: null, retrievedAt: nowIso(), evidenceId: e.id, verifiedAt: null,
    })),
    claims: [
      { id: 'c1', text: 'On July 18 Claude submitted a tip to a police website', type: 'confirmed_fact', sourceIds: ['s1'] },
      { id: 'c2', text: 'Anthropic told police on October 8', type: 'confirmed_fact', sourceIds: ['s1', 's2'] },
    ],
    cta: { text: 'Comment mein batao', action: ctaAction },
    presenter: { mode: 'none', assetId: null, focusY: 0.4 },
  };
}

/** Same package without a presenter (camera route — rules unchanged). */
function cameraPkg(settings) {
  const p = aiPkg(settings);
  const { presenter: _p, ...rest } = p;
  return rest;
}

const byId = Object.fromEntries(EVIDENCE.map((e) => [e.id, e]));
const answer = (scenes) => async ({ schema }) => ({ data: schema.parse({ scenes }), provider: 'gemini', model: 'gemini-4-argon', usd: 0 });

// ─── aiVideoRules ───────────────────────────────────────────────────────────

test('aiVideoRules: returns rules for mode=none, empty for camera/avatar/undefined', () => {
  const settings = settingsFor(freshDb());
  const none = aiPkg(settings);
  const camera = cameraPkg(settings);
  const rules = aiVideoRules(none);
  assert.ok(Array.isArray(rules), 'returns an array');
  assert.ok(rules.length >= 5, `expected at least 5 rules, got ${rules.length}`);
  // Rule 1 — opening must be a moving visual, never face
  assert.ok(rules.some((r) => /opening|frame 0|first point/i.test(r) && /moving|visual|card|clip/i.test(r)),
    `rule 1 (opening visual) not found in: ${rules.join(' | ')}`);
  // Rule 2 — new visual every 2-3 seconds
  assert.ok(rules.some((r) => /2.?3\s*s|every.*second|new visual/i.test(r)),
    `rule 2 (pacing) not found in: ${rules.join(' | ')}`);
  // Rule 3 — sourced claims get page clips
  assert.ok(rules.some((r) => /source|claim|page.*clip|proof/i.test(r)),
    `rule 3 (sourced claims → page) not found in: ${rules.join(' | ')}`);
  // Rule 4 — literal real-world actions → AI clip suggestion
  assert.ok(rules.some((r) => /literal|real.world|action|ai clip/i.test(r)),
    `rule 4 (AI clip suggestion) not found in: ${rules.join(' | ')}`);
  // Rule 5 — closing card carries comment keyword (comment CTA present)
  assert.ok(rules.some((r) => /comment|cta|closing|keyword/i.test(r)),
    `rule 5 (comment keyword) not found in: ${rules.join(' | ')}`);

  // No rules for a camera-route package (no presenter field)
  assert.deepEqual(aiVideoRules(camera), [], 'camera route returns no AI-video rules');

  // No rules when presenter is camera mode
  const camMode = { ...none, presenter: { ...none.presenter, mode: 'camera' } };
  assert.deepEqual(aiVideoRules(camMode), [], 'camera mode returns no AI-video rules');
});

test('aiVideoRules: rule 5 (comment keyword) absent when cta.action is not comment', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings, { ctaAction: 'follow' });
  const rules = aiVideoRules(pkg);
  assert.ok(rules.length > 0, 'still has rules for the other four');
  // No comment-keyword rule when action is not 'comment'
  assert.ok(!rules.some((r) => /Comment mein batao/i.test(r)),
    'no CTA text injected when action is not comment');
});

// ─── storyPrompts ───────────────────────────────────────────────────────────

test('storyPrompts: AI video rules appear in system prompt when presenter.mode === none', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const contexts = pointContexts(pkg, byId);
  const { system } = storyPrompts({ settings, pkg, contexts, evidenceById: byId });
  assert.match(system, /AI VIDEO/i, 'system prompt marks this as AI video mode');
  // Rule 1 sentinel
  assert.match(system, /opening|frame 0|first point/i);
  // Rule 5 — comment CTA text is in the prompt
  assert.match(system, /Comment mein batao/);
});

test('storyPrompts: no AI video section when presenter.mode is not none', () => {
  const settings = settingsFor(freshDb());
  const pkg = cameraPkg(settings);
  const contexts = pointContexts(pkg, byId);
  const { system } = storyPrompts({ settings, pkg, contexts, evidenceById: byId });
  assert.ok(!/AI VIDEO/i.test(system), 'camera route must not gain AI-video rules');
});

// ─── checkChoice with AI video mode ─────────────────────────────────────────

test('checkChoice: in AI video mode face is rejected for the opening point (index 0)', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  // Point 0 (hook) — face must fail in AI video mode
  const bad = checkChoice({ kind: 'face', why: 'Open on your face.' }, ctxs[0], opts);
  assert.equal(bad.ok, false, 'face rejected for opening in AI video mode');
  assert.ok(bad.issues.join().match(/opening|moving visual|AI video/i),
    `expected opening-visual message, got: ${bad.issues.join()}`);
});

test('checkChoice: in AI video mode, non-face kinds are allowed on the hook (no "hook opens on your face" issue)', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  // A motion card on the opening point must succeed (the old rule forced face on the hook)
  const big = checkChoice({
    kind: 'big',
    show: 'half',
    motion: { value: 'Fake tip' },
    why: 'Opening with the key fact.',
  }, ctxs[0], opts);
  assert.equal(big.ok, true, `big card should be allowed on hook in AI video mode; issues: ${big.issues?.join()}`);
});

test('checkChoice: existing behaviour unchanged for camera-route package (hook still requires face)', () => {
  const settings = settingsFor(freshDb());
  const pkg = cameraPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  // The old rule: any non-face kind on the hook gets the issue
  const big = checkChoice({ kind: 'big', show: 'half', motion: { value: 'Fake tip' }, why: 'Hook card.' }, ctxs[0], opts);
  assert.match(big.issues?.join() ?? '', /hook opens on your face/,
    'camera route: non-face on hook still fails');
  // And face on the hook still passes for camera route
  const faceOk = checkChoice({ kind: 'face', why: 'Open on your face.' }, ctxs[0], opts);
  assert.equal(faceOk.ok, true, 'face on hook still passes for camera route');
});

// ─── ruleChoice with AI video mode ──────────────────────────────────────────

test('ruleChoice: in AI video mode, hook gets a non-face rule-based choice (moving visual)', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  const choice = ruleChoice(ctxs[0], opts);
  assert.notEqual(choice.kind, 'face',
    `rule-based choice for hook in AI video mode must not be face, got: ${choice.kind}`);
});

test('ruleChoice: camera route hook still stays face (unchanged)', () => {
  const settings = settingsFor(freshDb());
  const pkg = cameraPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  assert.equal(ruleChoice(ctxs[0], opts).kind, 'face', 'camera route hook stays face');
});

// ─── checkAiVideoPlan ────────────────────────────────────────────────────────

test('checkAiVideoPlan: returns empty issues for a valid AI video plan', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  // Build a valid plan (non-face opening, page for sourced claims, end card with CTA)
  const goodScenes = [
    { sceneId: 'hook', kind: 'big', show: 'half', by: 'rules', why: 'Key fact opens.', motion: { value: 'Fake tip' }, notes: [] },
    { sceneId: 'ctx', kind: 'page', show: 'half', by: 'ai', why: 'Source page.', page: { sourceId: 's1', marks: [{ text: 'Claude submitted a tip to a police website' }], stamps: [] }, notes: [] },
    { sceneId: 'when', kind: 'page', show: 'half', by: 'ai', why: 'Source page.', page: { sourceId: 's1', marks: [{ text: 'Anthropic told police on October 8' }], stamps: [] }, notes: [] },
    { sceneId: 'opinion', kind: 'rules', show: 'half', by: 'ai', why: 'Opinion card.', motion: { type: 'rules', title: 'Rules', items: [{ text: 'Tell it what not to do', word: 'batao' }] }, notes: [] },
    { sceneId: 'cta', kind: 'end', show: 'half', by: 'ai', why: 'Close.', motion: { type: 'end', question: 'Aap apne agent ko kya *access* dete ho?', cta: 'Comment mein batao', word: 'comment' }, notes: [] },
  ];
  const result = checkAiVideoPlan(goodScenes, pkg, ctxs);
  assert.ok(Array.isArray(result.issues), 'result.issues is an array');
  assert.deepEqual(result.issues, [], `unexpected issues: ${result.issues.join('; ')}`);
});

test('checkAiVideoPlan: flags opening point as face (still title card)', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const badScenes = [
    { sceneId: 'hook', kind: 'face', by: 'rules', why: 'Face.', notes: [] },
    { sceneId: 'ctx', kind: 'page', show: 'half', by: 'ai', why: 'Source.', page: { sourceId: 's1', marks: [{ text: 'Claude submitted a tip' }], stamps: [] }, notes: [] },
    { sceneId: 'when', kind: 'page', show: 'half', by: 'ai', why: 'Source.', page: { sourceId: 's1', marks: [{ text: 'Anthropic told police' }], stamps: [] }, notes: [] },
    { sceneId: 'opinion', kind: 'rules', show: 'half', by: 'ai', why: 'Opinion.', motion: { type: 'rules', title: 'Rules', items: [{ text: 'Tell it what not to do' }] }, notes: [] },
    { sceneId: 'cta', kind: 'end', show: 'half', by: 'ai', why: 'Close.', motion: { type: 'end', question: 'Aap apne agent ko kya *access* dete ho?', cta: 'Comment mein batao', word: 'comment' }, notes: [] },
  ];
  const result = checkAiVideoPlan(badScenes, pkg, ctxs);
  assert.ok(result.issues.length > 0, 'should flag face opening in AI video mode');
  assert.ok(result.issues.some((i) => /opening|first point|frame 0|still/i.test(i)),
    `expected opening issue, got: ${result.issues.join('; ')}`);
});

test('checkAiVideoPlan: flags a sourced-claim point without a page or quote', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const scenesWithBadClaim = [
    { sceneId: 'hook', kind: 'big', show: 'half', by: 'rules', why: 'Key fact.', motion: { value: 'Fake tip' }, notes: [] },
    // ctx has claim c1 (sourceIds: ['s1']) but uses 'face' — should be flagged
    { sceneId: 'ctx', kind: 'face', by: 'ai', why: 'Face.', notes: [] },
    { sceneId: 'when', kind: 'page', show: 'half', by: 'ai', why: 'Source.', page: { sourceId: 's1', marks: [{ text: 'Anthropic told police' }], stamps: [] }, notes: [] },
    { sceneId: 'opinion', kind: 'rules', show: 'half', by: 'ai', why: 'Opinion.', motion: { type: 'rules', title: 'Rules', items: [{ text: 'Tell it what not to do' }] }, notes: [] },
    { sceneId: 'cta', kind: 'end', show: 'half', by: 'ai', why: 'Close.', motion: { type: 'end', question: 'Aap apne agent ko kya *access* dete ho?', cta: 'Comment mein batao', word: 'comment' }, notes: [] },
  ];
  const result = checkAiVideoPlan(scenesWithBadClaim, pkg, ctxs);
  assert.ok(result.warnings.some((w) => /source|claim|page|proof/i.test(w) && /ctx|point 2/i.test(w)),
    `expected sourced-claim warning for ctx, got: ${result.warnings.join('; ')}`);
});

test('checkAiVideoPlan: flags closing end card missing cta text when pkg has comment action', () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const ctxs = pointContexts(pkg, byId);
  const scenesWithoutCta = [
    { sceneId: 'hook', kind: 'big', show: 'half', by: 'rules', why: 'Key fact.', motion: { value: 'Fake tip' }, notes: [] },
    { sceneId: 'ctx', kind: 'page', show: 'half', by: 'ai', why: 'Source.', page: { sourceId: 's1', marks: [{ text: 'Claude submitted a tip to a police website' }], stamps: [] }, notes: [] },
    { sceneId: 'when', kind: 'page', show: 'half', by: 'ai', why: 'Source.', page: { sourceId: 's1', marks: [{ text: 'Anthropic told police' }], stamps: [] }, notes: [] },
    { sceneId: 'opinion', kind: 'rules', show: 'half', by: 'ai', why: 'Opinion.', motion: { type: 'rules', title: 'Rules', items: [{ text: 'Tell it what not to do' }] }, notes: [] },
    // end card has no cta field
    { sceneId: 'cta', kind: 'end', show: 'half', by: 'ai', why: 'Close.', motion: { type: 'end', question: 'Aap apne agent ko kya *access* dete ho?', word: 'comment' }, notes: [] },
  ];
  const result = checkAiVideoPlan(scenesWithoutCta, pkg, ctxs);
  assert.ok(result.warnings.some((w) => /comment|cta|keyword|closing/i.test(w)),
    `expected comment-keyword warning, got: ${result.warnings.join('; ')}`);
});

// ─── planStoryboard in AI video mode ────────────────────────────────────────

test('planStoryboard: AI video mode — the AI\'s face choice on the opening is rejected and falls back to rules', async () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  // AI tries to put face on the hook (as it would for a camera video)
  const aiScenes = [
    { sceneId: 'hook', kind: 'face', why: 'Open on your face.' },
    { sceneId: 'ctx', kind: 'page', show: 'half', sourceId: 's1', lines: [{ text: 'during an automated test, Claude submitted a tip to a police website', word: 'police' }], why: 'The report says it.' },
    { sceneId: 'when', kind: 'big', show: 'half', motion: { value: '8 October', word: 'October' }, why: 'The date.' },
    { sceneId: 'opinion', kind: 'access', motion: { title: 'Agent ko kya mila', items: [{ label: 'Email', icon: 'mail', word: 'agent' }, { label: 'Browser', icon: 'globe', hot: true }] }, why: 'What it can reach.' },
    { sceneId: 'cta', kind: 'end', motion: { question: 'Aap apne agent ko kya *access* dete ho?', cta: 'Comment mein batao', word: 'comment' }, why: 'Close on his question.' },
  ];
  const plan = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: answer(aiScenes) });
  const hook = plan.scenes.find((s) => s.sceneId === 'hook');
  assert.notEqual(hook.kind, 'face',
    'hook must not be face in AI video mode even if AI chose it');
  assert.equal(hook.by, 'rules', 'fallen back to rule-based choice');
  assert.ok(hook.notes.some((n) => /face.*not used|AI video|opening/i.test(n)),
    `expected AI-video fallback note on hook, got: ${hook.notes.join('; ')}`);
});

test('planStoryboard: AI video rules are included in the prompt sent to the AI', async () => {
  const settings = settingsFor(freshDb());
  const pkg = aiPkg(settings);
  const systems = [];
  const call = async (args) => {
    systems.push(args.system);
    return answer([
      { sceneId: 'hook', kind: 'big', show: 'half', motion: { value: 'Fake tip' }, why: 'Opening.' },
      { sceneId: 'ctx', kind: 'page', show: 'half', sourceId: 's1', lines: [{ text: 'during an automated test, Claude submitted a tip to a police website' }], why: 'Source.' },
      { sceneId: 'when', kind: 'big', show: 'half', motion: { value: '8 October' }, why: 'Date.' },
      { sceneId: 'opinion', kind: 'access', motion: { title: 'Agent ko kya mila', items: [{ label: 'Email', icon: 'mail' }, { label: 'Browser', icon: 'globe', hot: true }] }, why: 'Access.' },
      { sceneId: 'cta', kind: 'end', motion: { question: 'Aap apne agent ko kya *access* dete ho?', cta: 'Comment mein batao', word: 'comment' }, why: 'Close.' },
    ])(args);
  };
  await planStoryboard({ pkg, evidence: EVIDENCE, settings, call });
  assert.equal(systems.length, 1, 'one call made');
  assert.match(systems[0], /AI VIDEO/i, 'AI video marker must be in the prompt');
  assert.match(systems[0], /Comment mein batao/, 'comment CTA text must reach the prompt');
});
