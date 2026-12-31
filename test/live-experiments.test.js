// Experiments that run themselves (20 Oct, his ask: "Learn: experiments 0 run, rules 0 — isse kya hoga? karo
// upgrade"). Who spoke and the topic type are read from each video; the hook is given to each new AI script; a likely
// winner suggests its rule, which changes nothing until he says haan; confirmed script rules reach the script writer.
// No network: the AI is a stand-in that records the prompt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { analyzeExperiment } from '../src/analytics/learning.js';
import { confirmRule, scriptPromptLines, listRules, undoRule } from '../src/learning/rules.js';
import { assignExperiment, ensureLiveExperiments, liveSummary, nextAssignedSide, suggestFromResult, LIVE } from '../src/learning/experiments-live.js';
import { createScheduler } from '../src/jobs/scheduler.js';
import { scriptContent } from '../src/scripting/generate.js';
import { createHandlers } from '../src/jobs/handlers.js';

const live = (db, variable) => ensureLiveExperiments(db).find((e) => e.variable === variable);

/** A published Instagram video: who spoke, its topic pillar, and its numbers a day after posting. */
async function video(db, settings, { mode, tts, pillar = 'news', skip, views = 300, at = '2026-10-18T13:00:00Z' }) {
  const item = createContentItem(db, { title: `Video ${newId('t')}`, series: 'ai-in-30', pillar });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, presenter: { ...(pkg.presenter ?? {}), mode } }), v.id);
  db.run('UPDATE renders SET tts_provider = ?, duration_s = 60 WHERE id = ?', tts, renderId);
  db.run('UPDATE content_items SET pillar = ? WHERE id = ?', pillar, item.id);
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  const post = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', ?, 'https://example.com/r', ?, ?, ?)`, post, item.id, v.id, approval.id, `r${post}`, at, at, at);
  for (const [metric, value] of [['views', views], ['reels_skip_rate', skip]]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'instagram', ?, ?, ?, 24, '24h', 'api')", post, metric, value, at);
  }
  return item.id;
}

test('the experiments that run themselves exist once each; one he stopped stays stopped', () => {
  const db = freshDb('live-exp-ensure');
  try {
    const first = ensureLiveExperiments(db);
    assert.deepEqual(first.map((e) => [e.variable, e.status]), [['presenter', 'running'], ['topic_type', 'running'], ['hook_style', 'running']]);
    db.run("UPDATE experiments SET status = 'stopped' WHERE variable = 'topic_type'");
    const again = ensureLiveExperiments(db);
    assert.deepEqual(again.map((e) => e.id), first.map((e) => e.id), 'made once');
    assert.equal(again.find((e) => e.variable === 'topic_type').status, 'stopped');
    assert.equal(db.get('SELECT COUNT(*) n FROM experiments').n, 3);
  } finally {
    db.close();
  }
});

test('his face vs an AI voice is read from each video; a clear lead suggests its rule, which changes nothing until he says haan', async () => {
  const db = freshDb('live-exp-presenter');
  try {
    const settings = settingsFor(db, {});
    for (const skip of [50, 52, 48, 51, 49, 50, 53, 47]) await video(db, settings, { mode: 'camera', tts: 'upload', skip });
    for (const skip of [76, 78, 74, 77, 75, 76, 79, 73]) await video(db, settings, { mode: 'none', tts: 'indicf5-clone', skip });
    await video(db, settings, { mode: 'none', tts: 'upload', skip: 60 }); // his recorded voice, no face: not in this one
    const exp = live(db, 'presenter');
    const result = analyzeExperiment(db, exp.id);
    const ig = result.platforms.instagram;
    assert.deepEqual(ig.arms.map((a) => [a.variant, a.n]), [['chehra', 8], ['ai_awaaz', 8]]);
    assert.equal(ig.verdict.label, 'directional');
    assert.equal(suggestFromResult(db, exp, result), 'presenter.face_more');
    assert.equal(suggestFromResult(db, exp, result), null, 'suggested once');
    assert.deepEqual(listRules(db).map((r) => [r.key, r.status]), [['presenter.face_more', 'candidate']]);
    // His no stands: not suggested again; he can still apply it himself later (Results → Experiments).
    undoRule(db, 'presenter.face_more', { by: 'owner' });
    assert.equal(suggestFromResult(db, exp, result), null);
    assert.equal(confirmRule(db, 'presenter.face_more', { by: 'owner' }).status, 'confirmed');
    db.run("UPDATE learned_rules SET status = 'candidate' WHERE key = 'presenter.face_more'");
    const words = liveSummary(db, db.get('SELECT * FROM experiments WHERE id = ?', exp.id), result);
    assert.match(words.lines[0], /^Instagram: Your face 8 videos \(swipe in the first 3 s 50%\) · AI voice 8 videos \(swipe in the first 3 s 76%\)$/);
    assert.match(words.verdict, /^Instagram: "Your face" did better on skips .*typical video 50% against 76% \(8 and 8 videos\)/);
    assert.equal(words.next, null, 'read from the videos: nothing to hand out');
    const short = { ...result, platforms: { instagram: { ...result.platforms.instagram, leftOut: 2 } } };
    assert.match(liveSummary(db, { ...exp, compare_at_hours: 48 }, short).lines[0], / · 2 not counted: no number from about 48 hours after posting$/);
  } finally {
    db.close();
  }
});

test('too few videos: it says so and suggests nothing', async () => {
  const db = freshDb('live-exp-few');
  try {
    const settings = settingsFor(db, {});
    await video(db, settings, { mode: 'camera', tts: 'upload', skip: 50 });
    await video(db, settings, { mode: 'none', tts: 'indicf5-clone', skip: 78 });
    const exp = live(db, 'presenter');
    const result = analyzeExperiment(db, exp.id);
    assert.equal(result.platforms.instagram.verdict.label, 'insufficient');
    assert.equal(suggestFromResult(db, exp, result), null);
    assert.match(liveSummary(db, exp, result).verdict, /^Too early to tell: it takes 8 different videos on each side/);
  } finally {
    db.close();
  }
});

test('the hook: each new AI script gets the side with fewer videos, a video keeps its side, a confirmed hook rule ends it', () => {
  const db = freshDb('live-exp-hook');
  try {
    const settings = settingsFor(db, {});
    const exp = live(db, 'hook_style');
    const withSide = (variant) => {
      const item = createContentItem(db, { title: `Hook ${variant}`, series: 'ai-in-30', pillar: 'news' });
      addVersion(db, item.id, { ...packageFromIdea(getIdea('agents-explained'), settings), experiment: { id: exp.id, variable: 'hook_style', variant } }, { createdBy: 'test' });
      return item.id;
    };
    const fresh = createContentItem(db, { title: 'New one', series: 'ai-in-30', pillar: 'news' }).id;
    const first = assignExperiment(db, fresh);
    assert.deepEqual([first.id, first.variable, first.variant], [exp.id, 'hook_style', 'fayda'], 'a tie: the first side');
    assert.equal(first.instruction, LIVE.hook_style.instruction.fayda);
    const a = withSide('fayda');
    assert.equal(assignExperiment(db, fresh).variant, 'hairani', 'the side with fewer videos');
    assert.equal(assignExperiment(db, a).variant, 'fayda', 'a regenerated script keeps its side');
    // A video he rejected (or cancelled, or that expired) no longer counts: the sides stay even among the live ones.
    const b = withSide('hairani');
    db.run("UPDATE content_items SET state = 'rejected' WHERE id = ?", b);
    assert.equal(assignExperiment(db, fresh).variant, 'hairani', 'the rejected hairani video is not counted');
    confirmRule(db, 'hook.benefit_first', { by: 'owner' });
    assert.equal(assignExperiment(db, fresh), null, 'a hook rule he confirmed ends the handing out');
    assert.equal(liveSummary(db, exp, { platforms: {} }).next, null);
  } finally {
    db.close();
  }
});

test('confirmed script rules reach the script writer; editor rules stay with the editor', () => {
  const db = freshDb('live-exp-rules');
  try {
    confirmRule(db, 'cuts.clean', { by: 'owner' });
    assert.deepEqual(scriptPromptLines(db), []);
    confirmRule(db, 'hook.surprise_first', { by: 'owner' });
    confirmRule(db, 'presenter.face_more', { by: 'owner' }); // a note: shown, never a prompt line
    assert.deepEqual(scriptPromptLines(db), ['Open with the most surprising true fact of the story, in 8 words or fewer; names of companies or models come only after that.']);
  } finally {
    db.close();
  }
});

test('the script writer is told this video\'s side of the experiment and the rules he confirmed', async (t) => {
  const db = freshDb('live-exp-prompt');
  try {
    const settings = settingsFor(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'test', baseUrl: 'http://127.0.0.1:9977/v1', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false } });
    const secrets = { has: (name) => name === 'openai_api_key', async get(name) { return name === 'openai_api_key' ? 'sk-test' : null; } };
    confirmRule(db, 'hook.short', { by: 'owner' });
    const item = createContentItem(db, { title: 'ChatGPT ko baar baar intro?', series: 'ai-in-30', pillar: 'tutorial' });
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      sent.push(JSON.parse(opts?.body ?? '{}'));
      return new Response(JSON.stringify({ error: { message: 'test stop' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    });
    await assert.rejects(scriptContent({ db, secrets, settings, contentId: item.id }));
    const prompt = JSON.stringify(sent.at(-1)?.messages ?? sent.at(-1) ?? '');
    assert.match(prompt, /EXPERIMENT for this video: vary \\"hook_style\\" → \\"fayda\\"\. The first line says what the viewer gains/);
    assert.match(prompt, /RULES THE CHANNEL CONFIRMED FROM ITS OWN RESULTS:\\n- Keep the hook line to 10 words or fewer/);
  } finally {
    db.close();
  }
});

test('the scheduler makes the experiments on its first tick; the brief only reads them', () => {
  const db = freshDb('live-exp-scheduler');
  try {
    const settings = settingsFor(db, {});
    assert.equal(nextAssignedSide(db), null, 'nothing made yet, and reading makes nothing');
    assert.equal(db.get('SELECT COUNT(*) n FROM experiments').n, 0);
    createScheduler({ db, getSettings: () => settings, log: { info() {}, warn() {}, error() {} } }).tick();
    assert.equal(db.get('SELECT COUNT(*) n FROM experiments').n, 3);
    assert.equal(nextAssignedSide(db).label, 'Hook: your gain');
  } finally {
    db.close();
  }
});

test('the daily experiments job makes the experiments and suggests a winner\'s rule', async () => {
  const db = freshDb('live-exp-job');
  try {
    const settings = settingsFor(db, {});
    for (const skip of [50, 52, 48, 51, 49, 50, 53, 47]) await video(db, settings, { mode: 'camera', tts: 'upload', skip });
    for (const skip of [76, 78, 74, 77, 75, 76, 79, 73]) await video(db, settings, { mode: 'none', tts: 'indicf5-clone', skip });
    const handlers = createHandlers({ db, secrets: { has: () => false, async get() { return null; } }, getSettings: () => settings });
    const r = handlers['experiments.analyze']();
    assert.ok(r.analyzed >= 3);
    assert.deepEqual(r.suggested, ['presenter.face_more']);
  } finally {
    db.close();
  }
});
