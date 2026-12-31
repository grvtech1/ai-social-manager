// Learning loop, idea inbox verification, YouTube public data, revisits, variants, Instagram
// shortcode resolution. External APIs are SIMULATED (fake fetch / local mock server).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea, loadIdeas, seedIdeaTopics } from '../src/research/ideas.js';
import { recordManualPost } from '../src/publishing/publisher.js';
import { computeLearning, updateLearning, efficiency } from '../src/analytics/learning-loop.js';
import { generateCalendar } from '../src/planning/calendar.js';
import { addIdeaManually, approveDraft, refillIdeas, verifyDraft } from '../src/research/idea-refill.js';
import { applyEvergreenDemand, competitorBoard, createYoutubePublic, parseChannelRef } from '../src/research/youtube-public.js';
import { findRevisits } from '../src/research/revisit.js';
import { createLanguageVariant } from '../src/scripting/variants.js';
import { renderContent } from '../src/media/render.js';
import { generateImage } from '../src/media/imagegen.js';
import { newId, nowIso } from '../src/core/util.js';

let posted = 0;
async function publishedPost(db, settings, ideaId, { views, pct, shares, platform = 'youtube' }) {
  const idea = getIdea(ideaId);
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'], minutesSpent: 20 });
  const post = recordManualPost(db, item.id, { platform, url: `https://www.youtube.com/shorts/${ideaId.replace(/[^a-z]/g, '').slice(0, 8)}${String(posted += 1).padStart(3, '0')}` });
  db.run('UPDATE posts SET published_at = ? WHERE id = ?', new Date(Date.now() - 4 * 86_400_000).toISOString(), post.id);
  for (const [metric, value] of [['views', views], ['averageViewPercentage', pct], ['shares', shares]]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 72, '72h', 'test')", post.id, platform, metric, value, nowIso());
  }
  return { item, post };
}

test('learning loop: series weights need enough posts, are shrunk and capped, and steer the calendar', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 3 } });
  seedIdeaTopics(db, settings);
  const strong = ['token-basics', 'context-window', 'retrieval-practice', 'rag-explained', 'agents-explained', 'temperature-explained', 'next-token', 'counter-arguments']; // ai-in-30
  const weak = ['prompt-clear-format', 'few-shot-examples', 'email-three-tones', 'image-prompt-structure', 'translate-meaning', 'resume-job-match', 'prompt-clear-format', 'few-shot-examples']; // prompt-before-after
  for (const [i, id] of strong.entries()) await publishedPost(db, settings, id, { views: 2000 + i, pct: 80 + i, shares: 30 });
  for (const [i, id] of weak.entries()) await publishedPost(db, settings, id, { views: 900 + i, pct: 40 + i, shares: 2 });

  const st = computeLearning(db, settings);
  assert.equal(st.scoredPosts, 16);
  const w = st.seriesWeights;
  assert.ok(w['ai-in-30'] > 1 && w['ai-in-30'] <= 1.5, `strong weight ${w['ai-in-30']}`);
  assert.ok(w['prompt-before-after'] < 1 && w['prompt-before-after'] >= 0.6, `weak weight ${w['prompt-before-after']}`);

  const few = computeLearning(db, settingsFor(db, { analytics: { minPostsForComparison: 9 } }));
  assert.deepEqual(few.seriesWeights, {}, 'below the minimum, nothing moves');

  settingsFor(db, { analytics: { minPostsForComparison: 3 } });
  updateLearning(db, settingsFor(db));
  const log = db.all('SELECT title FROM learning_log');
  assert.ok(log.some((l) => /prompt-before-after/.test(l.title)), 'clear patterns are logged as hypotheses');
  db.run("UPDATE learning_log SET status = 'refuted'");
  updateLearning(db, settingsFor(db));
  assert.equal(db.all("SELECT id FROM learning_log WHERE status = 'hypothesis'").length, 0, 'your verdict is never overwritten');

  const r = generateCalendar(db, settingsFor(db), { days: 3 });
  assert.ok(r.created > 0);
  const notes = db.all('SELECT notes FROM calendar_slots').map((s) => s.notes).join(' ');
  assert.match(notes, /series weight/);

  const eff = efficiency(db);
  assert.equal(eff.approvedVideos, 16);
  assert.equal(eff.avgMinutesPerVideo, 20);
});

test('idea inbox: claims must quote stored evidence; quotes are re-checked live; approval adds the idea', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const ev = { id: 'ev1', url: 'https://www.ftc.gov/x', publisher: 'FTC', title: 'Scammers use AI', summary: '', excerpt: 'A scammer could use AI to clone the voice of your loved one. All he needs is a short audio clip of your family member\'s voice.' };
  const draft = {
    title: 'Voice-clone scam: the one check', series: 'ai-in-30', pillar: 'tutorial', audience: 'families and students', problem: 'A panicked call sounds exactly like a relative',
    question: 'How do I know a panicked call is really my relative?', takeaway: 'Hang up and call them back on the number you already have.', durationSeconds: 40, viewerAction: 'share', demoRequired: false, demoInstructions: [], cover: 'Is it really them?',
    hooks: [{ text: 'That panicked call might not be your cousin.', angle: 'contrast', rationale: 'Surprising and personal.' }, { text: 'How would you know a call is fake?', angle: 'question', rationale: 'Direct question.' }, { text: 'One habit beats voice-clone scams.', angle: 'outcome', rationale: 'Clear payoff.' }],
    recommendedHook: 0,
    scenes: [
      { role: 'context', narration: 'The US Federal Trade Commission warns that a scammer can clone a loved one\'s voice from a short audio clip.', visual: { type: 'title', headline: 'A short clip is enough' }, claims: ['c1'] },
      { role: 'explanation', narration: 'So a familiar voice alone does not prove who is calling.', visual: { type: 'bullets', heading: 'Do this', items: ['Hang up', 'Call back on a known number'] }, claims: ['c2'] },
      { role: 'takeaway', narration: 'Hang up and call them back on the number you already have.', visual: { type: 'title', kicker: 'Takeaway', headline: 'Call back on a known number' }, claims: ['c2'] },
    ],
    claims: [
      { id: 'c1', text: 'Scammers can clone a voice from a short audio clip, according to the FTC.', type: 'confirmed_fact', evidenceId: 'ev1', supportingQuote: 'All he needs is a short audio clip of your family member\'s voice' },
      { id: 'c2', text: 'Verify by calling back on a number you know.', type: 'advice', evidenceId: null, supportingQuote: null },
    ],
    cta: { text: 'Share this with your family group.', action: 'share' }, tags: ['scam'], hashtags: ['#scamalert'],
  };
  const live = async () => ({ ok: true, title: 'Scammers use AI', description: '', excerpt: ev.excerpt });
  const good = await verifyDraft(draft, { ev1: ev }, settings, { fetcher: live });
  assert.equal(good.ok, true, JSON.stringify(good.problems));
  assert.ok(good.claims.find((c) => c.id === 'c1').live);
  assert.equal(good.idea.sources[0].url, ev.url);
  assert.equal(good.idea.sources[0].verified, null, 'an automatic quote match is not human confirmation');
  const removedQuote = await verifyDraft(draft, { ev1: ev }, settings, { fetcher: async () => ({ ok: true, title: 'Updated article', description: '', excerpt: 'The old wording is no longer on this page.' }) });
  assert.equal(removedQuote.ok, false, 'stored quote cannot override a contradictory live recheck');

  const bad = await verifyDraft({ ...draft, claims: [{ ...draft.claims[0], supportingQuote: 'scammers stole 10 billion dollars from Indian families in 2025' }, draft.claims[1]] }, { ev1: ev }, settings, { fetcher: live });
  assert.equal(bad.ok, false, 'an invented quote is blocked');
  const ghost = await verifyDraft({ ...draft, claims: [{ ...draft.claims[0], evidenceId: 'nope' }, draft.claims[1]] }, { ev1: ev }, settings, { fetcher: live });
  assert.equal(ghost.ok, false, 'evidence that was not provided is blocked');

  assert.match((await refillIdeas({ db, secrets: null, settings })).skipped, /No AI provider/);

  db.run("INSERT INTO idea_drafts (id, idea_json, verification_json, status, origin, created_at) VALUES ('d1', ?, '{}', 'pending', 'ai', ?)", JSON.stringify(good.idea), nowIso());
  const before = loadIdeas().length;
  const added = approveDraft(db, settings, 'd1');
  assert.equal(loadIdeas().length, before + 1);
  assert.ok(db.get("SELECT id FROM topics WHERE idea_id = ? AND origin = 'idea_bank'", added.id), 'approved ideas become calendar-eligible topics');
  assert.throws(() => addIdeaManually(db, settings, { ...good.idea, sources: [{ id: 's1', url: 'javascript:alert(1)', publisher: 'x', title: 'x' }] }), /http\(s\) link/);
});

test('YouTube public data: quota cap, key never leaks, demand bonus keeps its base, competitor outliers', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const key = 'AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY123';
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.pathname.endsWith('/search')) return ok({ items: [{ id: { videoId: 'v1' } }, { id: { videoId: 'v2' } }, { id: { videoId: 'v3' } }] });
    if (u.pathname.endsWith('/videos')) return ok({ items: u.searchParams.get('id').split(',').map((id, i) => ({ id, snippet: { title: `What is a token in AI ${i}`, channelTitle: 'C', publishedAt: new Date(Date.now() - (i + 1) * 86_400_000).toISOString() }, statistics: { viewCount: String([5000, 40000, 900000, 1000, 1200, 1100][i] ?? 1000) }, contentDetails: { duration: 'PT45S' } })) });
    if (u.pathname.endsWith('/channels')) return ok({ items: [{ snippet: { title: 'Rival' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] });
    if (u.pathname.endsWith('/playlistItems')) return ok({ items: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ contentDetails: { videoId: id } })) });
    return { ok: false, status: 403, json: async () => ({ error: { message: `bad key ${key}`, errors: [{ reason: 'forbidden' }] } }) };
  };
  seedIdeaTopics(db, settings);
  const yt = createYoutubePublic({ db, apiKey: key, fetchImpl: fakeFetch });
  const d = await yt.searchDemand('What is a token in AI chat tools');
  assert.equal(d.available, true);
  assert.equal(d.medianViews, 40000);
  const quota = JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'youtube_public_quota'").value_json);
  assert.deepEqual([quota.searches, quota.units], [1, 1], 'search calls are counted in their own bucket');

  const topic = db.get("SELECT id, score FROM topics WHERE idea_id = 'token-basics'");
  const first = applyEvergreenDemand(db, topic.id, d);
  const again = applyEvergreenDemand(db, topic.id, d);
  assert.equal(first, again, 'repeated lookups do not stack the bonus');
  assert.ok(first > topic.score && first <= topic.score + 0.12);

  const up = await yt.channelUploads('@rival');
  assert.equal(up.videos.length, 5);
  const { saveCompetitorVideos } = await import('../src/research/youtube-public.js');
  saveCompetitorVideos(db, up);
  const board = competitorBoard(db);
  assert.equal(board[0].video_id, 'c');
  assert.ok(board[0].outlier, '900k views when the channel usually gets ~1k is an outlier');
  assert.deepEqual(parseChannelRef('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv'), { id: 'UCabcdefghijklmnopqrstuv' });
  assert.equal(parseChannelRef('not a channel'), null);

  const failing = createYoutubePublic({ db, apiKey: key, fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: { message: `API key ${key} not valid`, errors: [{ reason: 'keyInvalid' }] } }) }) });
  const e = await failing.searchDemand('What is a token in AI chat tools').catch((x) => x);
  assert.ok(!e.message.includes(key), 'the API key is scrubbed from errors');

  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('youtube_public_quota', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify({ date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), searches: 60, units: 10 }), nowIso());
  await assert.rejects(yt.searchDemand('What is a token in AI chat tools'), /budget for today is used up/);
});

test('revisits: a changed source suggests an update once; Hinglish needs AI and a capable voice; images are budget-gated', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const evId = newId('ev');
  db.run("INSERT INTO evidence (id, url, publisher, title, retrieved_at, status) VALUES (?, 'https://example.com/a', 'Ex', 'A', ?, 'changed')", evId, nowIso());
  const pkg = packageFromIdea(idea, settings);
  pkg.sources[0].evidenceId = evId;
  const v = addVersion(db, item.id, pkg, { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  recordManualPost(db, item.id, { platform: 'youtube', url: 'https://youtu.be/abcdefghijk' });
  assert.deepEqual(findRevisits(db, settings).suggested, [`Update: ${idea.title}`]);
  assert.deepEqual(findRevisits(db, settings).suggested, [], 'never suggested twice');

  assert.throws(() => createLanguageVariant(db, settings, item.id, 'hinglish'), /needs an AI provider/);

  const hi = createContentItem(db, { title: 'Tokens (Hinglish)', series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  addVersion(db, hi.id, { ...packageFromIdea(idea, settings), language: 'hinglish' }, { createdBy: 'manual' });
  await assert.rejects(renderContent({ db, secrets: null, settings, contentId: hi.id }), /only speaks English/);

  // Image generation (simulated API): budget-gated, recorded as a cost, saved as a labelled asset.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  let sent = null;
  const fakeImages = async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: png.toString('base64') }] }) }; };
  const keyed = { get: async () => 'sk-test', has: () => true };
  const asset = await generateImage({ db, secrets: keyed, settings, prompt: 'flat illustration of a robot reading a book', contentId: item.id, fetchImpl: fakeImages });
  assert.equal(asset.kind, 'generated_image');
  assert.equal(asset.illustrative, 1);
  assert.match(sent.prompt, /no real people/i);
  assert.ok(db.get("SELECT estimated_usd FROM cost_ledger WHERE operation = 'image generation'").estimated_usd > 0);
  const { updateOps } = await import('../src/core/settings.js');
  updateOps(db, { paused: { paidGeneration: true } });
  await assert.rejects(generateImage({ db, secrets: keyed, settings, prompt: 'flat illustration of a robot reading a book', fetchImpl: fakeImages }), /paused/);
});

test('instagram: a post recorded by URL is matched to its media ID through the media list (simulated API)', async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (!u.searchParams.get('after')) return res.end(JSON.stringify({ data: [{ id: '111', shortcode: 'AAA' }], paging: { cursors: { after: 'p2' }, next: 'more' } }));
    return res.end(JSON.stringify({ data: [{ id: '17999', shortcode: 'C9xYz123AbC' }], paging: { cursors: { after: 'p3' } } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.ASM_TEST_IG_GRAPH = `http://127.0.0.1:${server.address().port}`;
  try {
    const { instagramResolveShortcode } = await import(`../src/publishing/instagram.js?shortcode=${Date.now()}`);
    assert.equal(await instagramResolveShortcode({ token: 't', version: 'v26.0', userId: '1', shortcode: 'C9xYz123AbC' }), '17999');
    assert.equal(await instagramResolveShortcode({ token: 't', version: 'v26.0', userId: '1', shortcode: 'ZZZ' }), null);
  } finally {
    server.close();
  }
});

test('monthly recap: three distinct, active stories become one attributed recap topic once a month', async () => {
  const { createMonthlyRecap, isRecapWindow } = await import('../src/research/recap.js');
  const { packageFromRecap } = await import('../src/scripting/template.js');
  const { validatePackage } = await import('../src/content/package-schema.js');
  const { contentChecks } = await import('../src/qc/checks.js');
  const { evidenceByIds } = await import('../src/research/evidence.js');
  assert.equal(isRecapWindow('2026-10-29'), true);
  assert.equal(isRecapWindow('2026-10-20'), false);
  const db = freshDb();
  const settings = settingsFor(db);
  const now = new Date('2026-10-30T10:00:00Z');
  const month = '2026-10';
  for (const [i, pub] of ['OpenAI', 'Google', 'OpenAI', 'Anthropic'].entries()) {
    const ev = newId('ev');
    db.run("INSERT INTO evidence (id, url, publisher, title, retrieved_at, published_at, status, trust_tier, is_vendor, claims_json) VALUES (?, ?, ?, ?, ?, ?, 'active', 'primary', 1, ?)", ev, `https://example.com/${i}`, pub, `${pub} launches feature ${i}`, nowIso(), `${month}-0${i + 2}T00:00:00Z`, JSON.stringify([{ text: `${pub} announced feature ${i}.`, type: 'vendor_claim' }]));
    db.run("INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, created_at, updated_at) VALUES (?, ?, 'news', 'time_sensitive', 'expired', ?, ?, 'research', ?, ?)", newId('top'), `${pub} feature ${i}`, 0.9 - i * 0.1, JSON.stringify([ev]), `${month}-0${i + 2}T00:00:00Z`, nowIso());
  }
  const r = createMonthlyRecap(db, settings, { now });
  assert.equal(r.stories, 3);
  assert.match(createMonthlyRecap(db, settings, { now }).skipped, /already exists/);
  const topic = db.get("SELECT * FROM topics WHERE origin = 'recap'");
  const ev = evidenceByIds(db, JSON.parse(topic.evidence_ids_json));
  assert.deepEqual(ev.map((e) => e.publisher).sort(), ['Anthropic', 'Google', 'OpenAI'], 'one story per publisher');
  const pkg = packageFromRecap(topic, ev, settings);
  assert.ok(validatePackage(pkg).ok);
  assert.deepEqual(contentChecks(pkg, { settings, evidence: ev, now }).filter((c) => c.status === 'fail').map((c) => c.detail), []);
  assert.match(pkg.scenes[1].narration, /says:/, 'every story is attributed');
});
