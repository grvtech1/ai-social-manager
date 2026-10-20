// The storyboard (AI Edit plan, stage 2): each point gets a scene from the catalog — the AI's
// choice when it passes every check, else the rule-based one; pages are captured one at a time and
// their lines checked on the capture, a quote card standing in when a page cannot be shown; it is
// saved as a version without a render, and approved only after the pages' privacy look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { checkChoice, figureChoice, highlightLine, planStoryboard, pointContexts, ruleChoice, storyPrompts, unsupportedFacts } from '../src/scripting/storyboard.js';
import { applyChoice, approveStoryboard, makeStoryboard, resolvePage, typingField } from '../src/content/storyboard-job.js';
import { validatePackage } from '../src/content/package-schema.js';
import { AppError } from '../src/core/errors.js';
import { newId, nowIso } from '../src/core/util.js';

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

/** A valid script about the fake tip, its two sources linked to saved evidence. */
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
      { id: 'c2', text: 'Anthropic told police on October 8', type: 'confirmed_fact', sourceIds: ['s1', 's2'] },
    ],
  };
}

const byId = Object.fromEntries(EVIDENCE.map((e) => [e.id, e]));
const answer = (scenes) => async ({ schema }) => ({ data: schema.parse({ scenes }), provider: 'gemini', model: 'gemini-4-argon', usd: 0 });
const AI_SCENES = [
  { sceneId: 'hook', kind: 'face', why: 'Open on your face.' },
  { sceneId: 'ctx', kind: 'page', show: 'half', sourceId: 's1', lines: [{ text: 'during an automated test, Claude submitted a tip to a police website', word: 'police' }], stamp: { text: 'Flagged as spam', kind: 'warn' }, why: 'The report says it.' },
  { sceneId: 'when', kind: 'big', show: 'full', motion: { value: '9 October', sub: 'do mahine baad' }, why: 'The date, big.' },
  { sceneId: 'opinion', kind: 'access', motion: { title: 'Agent ko kya mila', items: [{ label: 'Email', icon: 'mail', word: 'agent' }, { label: 'Browser', icon: 'globe', word: 'zebra', hot: true }] }, why: 'What it can reach.' },
  { sceneId: 'cta', kind: 'end', motion: { question: 'Aap apne agent ko kya *access* dete ho?', word: 'comment' }, why: 'Close on his question.' },
];

function setup() {
  const db = freshDb();
  const settings = settingsFor(db);
  for (const e of EVIDENCE) db.run('INSERT INTO evidence (id, url, publisher, title, summary, excerpt, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?)', e.id, e.url, e.publisher, e.title, e.summary, e.excerpt, nowIso());
  const item = createContentItem(db, { title: 'Claude fake tip', series: 'ai-in-30', pillar: 'news' });
  const pkg = tipPackage(settings);
  assert.equal(validatePackage(pkg).ok, true, JSON.stringify(validatePackage(pkg).issues));
  addVersion(db, item.id, pkg, { createdBy: 'test' });
  return { db, settings, item, pkg };
}

/** A capture of `url` holding `words` (no picture: the storyboard reads only the word map). */
function fakeCapture(db, wordsText, { fields = [], buttons = [] } = {}) {
  const calls = [];
  const capture = async ({ url, contentId, top }) => {
    calls.push({ url, top });
    const words = wordsText.split(' ').map((t, i) => [t, 10 + (i % 8) * 60, 20 + Math.floor(i / 8) * 30, 55, 22, 0]);
    const meta = { url, finalUrl: url, title: 'Page', capturedAt: nowIso(), css: { w: 500, h: 400 }, scale: 2, y0: 0, docHeight: 800, words, blocks: [[0, 0, 500, 400]], images: [], fields, buttons, pii: [], truncated: false };
    const id = newId('ast');
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'example.com (2026-10-15).png', 'x', 'web_capture', 'quoted', '[]', ?, ?, ?)", id, `C:/nowhere/${id}.png`, contentId, nowIso(), JSON.stringify(meta));
    return db.get('SELECT * FROM assets WHERE id = ?', id);
  };
  return { capture, calls };
}

const NO_MODELS = async () => ({ source: 'built-in', models: [] });
// A free Gemini key is in Secrets here (the AI answers through the fake call).
const KEYED = { has: (n) => n === 'gemini_api_key', get: async () => 'test-key' };

test('unsupportedFacts and highlightLine: figures and dates must be said or sourced; long sentences are cut round the fact', () => {
  assert.deepEqual(unsupportedFacts(['9 October', '23,000 log'], 'Anthropic told police on October 8; 23000 merchants'), ['9 October']);
  assert.deepEqual(unsupportedFacts(['8 Oct'], 'told police on October 8'), []);
  const long = 'Several weeks of quiet passed in the company and then on October 8 Anthropic finally told the police department about the fake tip it had found in its logs';
  const line = highlightLine(long, ['October 8']);
  assert.equal(line.split(' ').length, 18);
  assert.ok(line.includes('October 8') && long.includes(line));
  assert.equal(highlightLine('Too short', []), null);
});

test('checkChoice: a page line must be in the source word for word; the hook keeps the face; motion facts must be sourced', () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  const page = checkChoice({ kind: 'page', sourceId: 's1', lines: [{ text: 'Claude submitted a tip to a police website', word: 'police' }, { text: 'Claude sent a fake tip' }] }, ctxs[1], opts);
  assert.equal(page.ok, true);
  assert.deepEqual(page.choice.page.marks, [{ text: 'Claude submitted a tip to a police website', word: 'police' }]);
  assert.match(page.choice.notes[0], /not in Anthropic report's text word for word/);
  assert.equal(checkChoice({ kind: 'page', sourceId: 's1', lines: [{ text: 'Claude sent a fake tip' }] }, ctxs[1], opts).ok, false);
  assert.equal(checkChoice({ kind: 'page', sourceId: 's9', lines: [{ text: 'Claude submitted a tip' }] }, ctxs[1], opts).ok, false, 'only the script\'s sources');
  assert.match(checkChoice({ kind: 'big', motion: { value: 'Fake tip' } }, ctxs[0], opts).issues.join(), /hook opens on your face/);
  const big = checkChoice({ kind: 'big', motion: { value: '9 October' } }, ctxs[2], opts);
  assert.match(big.issues.join(), /9 October, which his narration and the sources do not say/);
  assert.equal(checkChoice({ kind: 'big', motion: { value: '8 October', word: 'October' } }, ctxs[2], opts).ok, true);
  const unsaid = checkChoice({ kind: 'big', motion: { value: '8 October', word: 'zebra' } }, ctxs[2], opts);
  assert.equal(unsaid.ok, true);
  assert.equal(unsaid.choice.motion.word, undefined, 'a word he does not say is dropped, not guessed');
  assert.equal(checkChoice({ kind: 'quote', sourceId: 's2', quote: 'Police said they were told on 7 October 2026.' }, ctxs[2], opts).ok, true);
  assert.equal(checkChoice({ kind: 'quote', sourceId: 's2', quote: 'Police said they were told on 8 October 2026.' }, ctxs[2], opts).ok, false);
  assert.match(checkChoice({ kind: 'end', motion: { question: 'Kya?' } }, ctxs[2], opts).issues.join(), /last point/);
  assert.equal(checkChoice({ kind: 'end', motion: { question: 'Aap kya karte ho?' } }, ctxs[4], opts).ok, true);
});

test('ruleChoice: face for the hook, the ask and short points; a quoted fact shows its page; else the face', () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  assert.equal(ruleChoice(ctxs[0], opts).kind, 'face');
  const page = ruleChoice(ctxs[1], opts);
  assert.equal(page.kind, 'page');
  assert.equal(page.page.sourceId, 's1');
  assert.match(page.page.marks[0].text, /On July 18, during an automated test, Claude submitted a tip to a police website/);
  assert.equal(ruleChoice(ctxs[3], opts).kind, 'face', 'an opinion stays on his face');
  assert.equal(ruleChoice(ctxs[4], opts).kind, 'face');
});

test('planStoryboard: the AI\'s good choices are kept; a failing one falls back to the rules with the reason', async () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const plan = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: answer(AI_SCENES) });
  assert.equal(plan.by, 'ai:gemini/gemini-4-argon');
  const kinds = Object.fromEntries(plan.scenes.map((s) => [s.sceneId, s]));
  assert.deepEqual(Object.values(kinds).map((s) => s.kind), ['face', 'page', 'page', 'access', 'end']);
  assert.equal(kinds.when.by, 'rules');
  assert.match(kinds.when.notes[0], /the AI's big was not used: .*9 October/);
  assert.equal(kinds.opinion.motion.items[1].word, undefined, 'zebra is not said');
  assert.equal(kinds.ctx.page.stamps[0].text, 'Flagged as spam');
});

test('planStoryboard: the AI down means the rule-based storyboard, never a failed job', async () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const plan = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: async () => { throw new AppError('ai_unavailable', 'Gemini 503'); } });
  assert.equal(plan.by, 'rules');
  assert.equal(plan.aiError, 'Gemini 503');
  assert.deepEqual(plan.scenes.map((s) => s.kind), ['face', 'page', 'page', 'face', 'face']);
});

test('storyPrompts: the catalog, his preferences, and the sources wrapped as untrusted text', () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const { system, user } = storyPrompts({ settings, pkg, contexts: pointContexts(pkg, byId), evidenceById: byId, preferences: ['No metaphor B-roll: show the real thing'] });
  assert.match(system, /FIXED catalog/);
  assert.match(system, /No metaphor B-roll/);
  assert.match(user, /POINT 2 sceneId=ctx role=context/);
  assert.match(user, /quoted by s1: <untrusted_quote source="s1">\nOn July 18, during an automated test/, 'a source quote stays inside its untrusted wrapper');
  assert.match(user, /<untrusted_source id="s1" publisher="Anthropic report"/);
  assert.match(user, /TEXT \(title first\): Agent incident report\nOn July 18/);
});

test('typingField and applyChoice: the biggest text box; half is split, full is a cutaway, face drops the clip', () => {
  assert.equal(typingField({ fields: [[0, 0, 300, 30, 'input', false], [0, 40, 200, 90, 'textarea', false], [0, 0, 20, 20, 'select', false]] }), 1);
  assert.equal(typingField({ fields: [[0, 0, 300, 30, 'input', false], [0, 40, 100, 30, 'input', false]] }), 0);
  assert.equal(typingField({ fields: [] }), null);
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const card = { type: 'big', value: '8 October' };
  const full = applyChoice(pkg, { sceneId: 'when', kind: 'big', show: 'full', motion: card });
  assert.deepEqual([full.scenes[2].layout, full.scenes[2].shot, full.scenes[2].broll.kind], ['face', 'cutaway', 'motion']);
  const half = applyChoice(full, { sceneId: 'when', kind: 'big', show: 'half', motion: card });
  assert.deepEqual([half.scenes[2].layout, half.scenes[2].shot], ['split', undefined]);
  const face = applyChoice(half, { sceneId: 'when', kind: 'face', show: null });
  assert.deepEqual([face.scenes[2].layout, face.scenes[2].broll], ['face', undefined]);
  assert.equal(applyChoice(face, { sceneId: 'when', kind: 'face', keep: true }), face, 'his own footage is left as it is');
});

test('makeStoryboard: pages captured and checked, saved as a version with its reasons, nothing rendered', async () => {
  const { db, settings, item } = setup();
  const { capture, calls } = fakeCapture(db, REPORT);
  const r = await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture, call: answer(AI_SCENES), listModels: NO_MODELS });
  assert.equal(r.by, 'ai:gemini/gemini-4-argon');
  assert.equal(calls.length, 1, 'one capture for the one page source');
  assert.match(calls[0].top, /^during an automated test/, 'the capture starts at the line');
  const pkg = currentVersion(db, item.id).package;
  const scene = (id) => pkg.scenes.find((s) => s.id === id);
  assert.equal(scene('ctx').broll.kind, 'page');
  assert.equal(scene('ctx').layout, 'split');
  assert.equal(scene('hook').layout, 'face');
  assert.equal(scene('cta').broll.motion.type, 'end');
  assert.equal(pkg.storyboard.approvedAt, null);
  assert.deepEqual(pkg.storyboard.scenes.map((s) => s.kind), ['face', 'page', 'page', 'access', 'end']);
  assert.deepEqual(r.pagesToCheck.length, 2, 'both page points need his look (one capture, shown twice)');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0, 'nothing renders before he approves');
  // A second storyboard uses the same capture again (its lines are on it).
  await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture, call: answer(AI_SCENES), listModels: NO_MODELS });
  assert.equal(calls.length, 1, 'no second capture');
});

test('makeStoryboard: a page that cannot be captured, or whose line is not on it, becomes a quote card of the same line', async () => {
  const { db, settings, item } = setup();
  const failing = async () => { throw new AppError('capture_failed', 'the site blocked the capture'); };
  await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture: failing, call: answer(AI_SCENES), listModels: NO_MODELS });
  let pkg = currentVersion(db, item.id).package;
  const ctx = pkg.scenes.find((s) => s.id === 'ctx');
  assert.deepEqual([ctx.broll.kind, ctx.broll.motion.type, ctx.broll.motion.text, ctx.broll.motion.sourceId], ['motion', 'quote', 'during an automated test, Claude submitted a tip to a police website', 's1']);
  assert.match(pkg.storyboard.scenes[1].notes.join(), /could not be captured \(the site did not let the capture through\): a quote card/);
  assert.ok(!pkg.storyboard.scenes[1].notes.join().includes('blocked the capture'), 'the raw error stays in the log');
  const other = fakeCapture(db, 'A page about something else entirely with none of the words');
  await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture: other.capture, call: answer(AI_SCENES), listModels: NO_MODELS });
  pkg = currentVersion(db, item.id).package;
  assert.equal(pkg.scenes.find((s) => s.id === 'ctx').broll.motion.type, 'quote');
  assert.match(pkg.storyboard.scenes[1].notes.join(), /not on the captured page/);
});

test('approveStoryboard: only after the captured pages\' privacy look; then approved in a new version', async () => {
  const { db, settings, item } = setup();
  assert.throws(() => approveStoryboard(db, settings, item.id), /no storyboard yet/);
  const { capture } = fakeCapture(db, REPORT);
  await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture, call: answer(AI_SCENES), listModels: NO_MODELS });
  assert.throws(() => approveStoryboard(db, settings, item.id), /Look over the captured page first/);
  db.run("UPDATE assets SET privacy_checked = 1 WHERE kind = 'page_still'");
  const r = approveStoryboard(db, settings, item.id);
  assert.ok(r.versionNo > 2);
  assert.ok(currentVersion(db, item.id).package.storyboard.approvedAt);
  assert.deepEqual(approveStoryboard(db, settings, item.id), { already: true });
});

test('review fixes: the AI writes no source label, stamps use known words, quotes stand alone and hold no private details, dates keep their year', () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const ctxs = pointContexts(pkg, byId);
  const opts = { pkg, evidenceById: byId };
  const big = checkChoice({ kind: 'big', motion: { value: '8 October', chip: 'Reuters, 99% confirmed' } }, ctxs[2], opts);
  assert.equal(big.ok, true);
  assert.equal(big.choice.motion.chip, undefined, 'the label under a card comes from its source, not the AI');
  const stamped = checkChoice({ kind: 'page', sourceId: 's1', lines: [{ text: 'Claude submitted a tip to a police website' }], stamp: { text: 'FAKE NEWS', kind: 'no' } }, ctxs[1], opts);
  assert.deepEqual(stamped.choice.page.stamps, [], 'a stamp of words nobody said is left out');
  assert.match(stamped.choice.notes.join(), /stamp "FAKE NEWS" is left out/);
  const fragment = checkChoice({ kind: 'quote', sourceId: 's2', quote: 'told on 7 October 2026' }, ctxs[2], opts);
  assert.match(fragment.issues.join(), /only a part of its sentence/);
  const across = checkChoice({ kind: 'quote', sourceId: 's2', quote: 'on 7 October 2026 The form asks for' }, ctxs[2], opts);
  assert.match(across.issues.join(), /across two sentences/);
  assert.match(unsupportedFacts(['8 October 2025'], 'Anthropic told police on 8 October 2026').join(), /2025/, 'the wrong year is not the same date');
  assert.deepEqual(unsupportedFacts(['8 October'], 'told police on 8 October 2026'), []);
});

test('review fixes: a private detail never reaches a quote card; an untrusted link is not opened (a quote card instead)', () => {
  const settings = settingsFor(freshDb());
  const leaky = { ...byId, ev2: { ...byId.ev2, excerpt: 'Write to the officer at jane.doe@example.org about the tip right now. Police said they were told on 7 October 2026.' } };
  const pkg = tipPackage(settings);
  const opts = { pkg, evidenceById: leaky };
  const ctxs = pointContexts(pkg, leaky);
  assert.match(checkChoice({ kind: 'quote', sourceId: 's2', quote: 'Write to the officer at jane.doe@example.org about the tip right now.' }, ctxs[2], opts).issues.join(), /email address/);
  const untrusted = { ...pkg, sources: pkg.sources.map((s) => (s.id === 's1' ? { ...s, linkTrusted: false } : s)) };
  const uctx = pointContexts(untrusted, byId);
  const page = checkChoice({ kind: 'page', sourceId: 's1', lines: [{ text: 'Claude submitted a tip to a police website' }] }, uctx[1], { pkg: untrusted, evidenceById: byId });
  assert.match(page.issues.join(), /not on its own site/);
  const rule = ruleChoice(uctx[1], { pkg: untrusted, evidenceById: byId });
  assert.deepEqual([rule.kind, rule.motion.type, rule.motion.sourceId], ['quote', 'quote', 's1'], 'the saved words as a quote card');
});

test('review fixes: a storyboard made while he changed the script is not saved over his change; fields past 199 are not typed into', async () => {
  const { db, settings, item, pkg } = setup();
  const capture = async (args) => {
    addVersion(db, item.id, { ...pkg, cover: { text: 'His new cover' } }, { createdBy: 'owner' });
    return fakeCapture(db, REPORT).capture(args);
  };
  await assert.rejects(makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture, call: answer(AI_SCENES), listModels: NO_MODELS }), /script changed while the storyboard was being made/);
  assert.equal(currentVersion(db, item.id).package.cover.text, 'His new cover');
  const fields = Array.from({ length: 251 }, (_, i) => [0, i, 10, 10, 'input', false]);
  fields[250] = [0, 0, 500, 300, 'textarea', false];
  assert.equal(typingField({ fields }), 0, 'the big text box at 250 is past what a page clip can name');
});

test('review fixes: QC reads what the clips draw — a card with an email address fails the privacy check', async () => {
  const { contentChecks } = await import('../src/qc/checks.js');
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const card = { kind: 'motion', motion: { type: 'quote', text: 'Mail victim.jane@gmail.com or call now', sourceId: 's2' } };
  const withCard = { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 2 ? { ...s, broll: card } : s)) };
  const privacy = (p) => contentChecks(p, { settings, evidence: EVIDENCE }).find((c) => c.id === 'privacy.text');
  assert.equal(privacy(pkg).status, 'pass');
  assert.equal(privacy(withCard).status, 'fail');
  assert.match(privacy(withCard).detail, /email address/);
});

test('QC facts.onscreen: a sourced fact said over a stock clip shows no source; a card or page does', async () => {
  const { contentChecks } = await import('../src/qc/checks.js');
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const onscreen = (p) => contentChecks(p, { settings, evidence: EVIDENCE }).find((c) => c.id === 'facts.onscreen');
  assert.equal(onscreen(pkg).status, 'pass');
  const stock = { ...pkg, scenes: pkg.scenes.map((s) => (s.id === 'when' ? { ...s, broll: { kind: 'stock', assetId: 'ast_stock' } } : s)) };
  const warned = onscreen(stock);
  assert.equal(warned.status, 'warn');
  assert.match(warned.detail, /Point\(s\) 3 state a sourced fact over a stock clip/);
});

test('planStoryboard: a point whose answer failed a check gets one second try, told what failed', async () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const asked = [];
  const fixed = AI_SCENES.filter((s) => s.sceneId === 'when').map((s) => ({ ...s, motion: { value: '8 October', word: 'October' } }));
  const call = async (args) => {
    asked.push(args.user);
    return answer(asked.length === 1 ? AI_SCENES : fixed)(args);
  };
  const plan = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call });
  assert.equal(asked.length, 2);
  assert.match(asked[1], /SECOND TRY[\s\S]*- POINT 3 sceneId=when: your big failed: .*9 October/);
  assert.ok(!/sceneId=ctx: your/.test(asked[1]), 'only the failed points are asked again');
  const when = plan.scenes.find((s) => s.sceneId === 'when');
  assert.deepEqual([when.kind, when.by, when.motion.value], ['big', 'ai', '8 October']);
  assert.match(when.notes.join(), /on the second try \(the AI's big was not used/);
  assert.equal(plan.retried, 1);
  assert.equal(plan.by, 'ai:gemini/gemini-4-argon');
});

test('planStoryboard: no second try when every answer passes; a second failure or a down AI keeps the rule-based choice', async () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  let n = 0;
  const good = AI_SCENES.map((s) => (s.sceneId === 'when' ? { ...s, motion: { value: '8 October' } } : s));
  const once = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: async (a) => { n += 1; return answer(good)(a); } });
  assert.equal(n, 1, 'one call when nothing failed');
  assert.equal(once.retried, 0);
  n = 0;
  const twice = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: async (a) => { n += 1; return answer(AI_SCENES)(a); } });
  assert.equal(n, 2);
  const when = twice.scenes.find((s) => s.sceneId === 'when');
  assert.equal(when.by, 'rules');
  assert.match(when.notes[0], /the AI's big was not used: .*9 October/);
  assert.match(when.notes[1], /not used on the second try/);
  n = 0;
  const down = await planStoryboard({ pkg, evidence: EVIDENCE, settings, call: async (a) => { n += 1; if (n > 1) throw new AppError('ai_unavailable', 'Gemini 503'); return answer(AI_SCENES)(a); } });
  assert.equal(down.scenes.find((s) => s.sceneId === 'when').by, 'rules');
  assert.equal(down.aiError, null, 'the first answer stands; only the second try was lost');
});

test('storyPrompts: with the clip on top, a scene for every point after the hook; face first keeps the old catalog', () => {
  const settings = settingsFor(freshDb());
  const pkg = tipPackage(settings);
  const contexts = pointContexts(pkg, byId);
  const top = storyPrompts({ settings, pkg, contexts, evidenceById: byId, splitOrder: 'clipTop' }).system;
  assert.match(top, /LAYOUT: on a half screen the scene plays on the TOP half and his face below it/);
  assert.match(top, /- face: his face only\. Point 1 \(the hook\) and any point under about 2 seconds\./);
  assert.match(top, /"half" \(the scene on top, his face below; the default\)/);
  assert.ok(!top.includes('most opinion points stay on his face'));
  const faceTop = storyPrompts({ settings, pkg, contexts, evidenceById: byId }).system;
  assert.ok(faceTop.includes('most opinion points stay on his face') && faceTop.includes('his face on top, the scene below'));
  assert.ok(!faceTop.includes('LAYOUT:'));
});

test('makeStoryboard: the video\'s own half-screen order reaches the prompt', async () => {
  const { db, settings, item, pkg } = setup();
  addVersion(db, item.id, { ...pkg, presenter: { mode: 'none', assetId: null, focusY: 0.4, ...pkg.presenter, splitOrder: 'clipTop' } }, { createdBy: 'test' });
  const systems = [];
  const call = async (args) => { systems.push(args.system); return answer(AI_SCENES.map((s) => (s.sceneId === 'when' ? { ...s, motion: { value: '8 October' } } : s)))(args); };
  await makeStoryboard({ db, secrets: KEYED, settings, contentId: item.id, capture: fakeCapture(db, REPORT).capture, call, listModels: NO_MODELS });
  assert.equal(systems.length, 1);
  assert.match(systems[0], /LAYOUT: on a half screen the scene plays on the TOP half/);
});

test('resolvePage: a page that cannot be shown and whose line cannot stand alone becomes its figure card before his face', async () => {
  const { db, settings, item } = setup();
  const ev = { ...byId, ev1: { ...byId.ev1, excerpt: `${REPORT} The review took 70 days.` } };
  const base = tipPackage(settings);
  const pkg = { ...base, scenes: base.scenes.map((s) => (s.id === 'when' ? { ...s, narration: 'Anthropic ne police ko 70 din baad bataya, October 8 ko, jab sab khatam ho chuka tha.' } : s)) };
  assert.equal(figureChoice(pkg, ev, 'when').motion.value, '70');
  assert.equal(figureChoice(pkg, ev, 'hook'), null, 'never on the hook');
  const blocked = async () => { throw new AppError('capture_blocked', 'This site does not let automated browsers in'); };
  const choice = { sceneId: 'when', kind: 'page', show: 'half', by: 'ai', why: 'The report says it.', notes: [], page: { sourceId: 's1', marks: [{ text: 'during an automated test' }], stamps: [] } };
  const out = await resolvePage({ db, pkg, contentId: item.id, capture: blocked, log: () => {}, evidenceById: ev }, choice);
  assert.deepEqual([out.kind, out.motion.value], ['big', '70']);
  assert.match(out.notes.join(), /a bot check instead of the article\); the line cannot stand alone as a quote .*: the figure it says, big, instead/);
  const noFigure = await resolvePage({ db, pkg: base, contentId: item.id, capture: blocked, log: () => {}, evidenceById: byId }, choice);
  assert.equal(noFigure.kind, 'face', 'no figure: his face, as before');
});
