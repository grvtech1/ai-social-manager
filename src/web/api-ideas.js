// Idea inbox, competitor watch, learning loop, efficiency, variants, scene rewrites, images.
import { readJson, ok } from './http.js';
import { enqueue } from '../jobs/queue.js';
import { addIdeaManually, approveDraft, listDrafts, poolSize, rejectDraft } from '../research/idea-refill.js';
import { competitorBoard } from '../research/youtube-public.js';
import { trendingView } from '../research/trending.js';
import { currentLearning, updateLearning, efficiency } from '../analytics/learning-loop.js';
import { createLanguageVariant } from '../scripting/variants.js';
import { generateImage, imageConfig } from '../media/imagegen.js';
import { invalid, notFound } from '../core/errors.js';
import { newId, nowIso, truncate } from '../core/util.js';

export function registerIdeas(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  router.get('/api/ideas/drafts', (req, res) => ok(res, { drafts: listDrafts(db), pool: poolSize(db), custom: db.get('SELECT COUNT(*) AS n FROM ideas_custom').n }));
  router.post('/api/ideas/refill', (req, res) => ok(res, enqueue(db, { type: 'ideas.refill', payload: { force: true }, idempotencyKey: `manual:ideas:${Date.now()}`, maxAttempts: 1 }), 202));
  router.post('/api/ideas/drafts/:id/approve', (req, res, { id }) => ok(res, approveDraft(db, getSettings(), id)));
  router.post('/api/ideas/drafts/:id/reject', (req, res, { id }) => ok(res, rejectDraft(db, id)));
  router.post('/api/ideas', async (req, res) => {
    const b = await readJson(req, 200_000);
    ok(res, addIdeaManually(db, getSettings(), b.idea, { draftId: b.draftId ?? null }), 201);
  });

  router.get('/api/competitors', (req, res) => ok(res, { videos: competitorBoard(db), channels: getSettings().research.competitors, keyConfigured: secrets.has('youtube_api_key') }));
  router.post('/api/competitors/refresh', (req, res) => ok(res, enqueue(db, { type: 'research.youtube', idempotencyKey: `manual:youtube:${Date.now()}`, maxAttempts: 1 }), 202));
  router.post('/api/competitors/:videoId/topic', (req, res, { videoId }) => {
    const v = db.get('SELECT * FROM competitor_videos WHERE video_id = ?', videoId);
    if (!v) throw notFound('Competitor video');
    const id = newId('top');
    db.run(
      `INSERT INTO topics (id, title, pillar, problem, angle, kind, status, score, score_breakdown_json, label, origin, created_at, updated_at)
       VALUES (?, ?, 'tutorial', ?, ?, 'evergreen', 'candidate', 0.5, '{}', 'editorial_recommendation', 'manual', ?, ?)`,
      id, truncate(`Your angle on: ${v.title}`, 120), truncate(`${v.channel}'s video got ${v.views.toLocaleString('en-IN')} views — people want this. Answer the same question better, in your own words, with your own sources.`, 300), 'Inspired by a competitor (never copy their script or visuals)', nowIso(), nowIso()
    );
    ok(res, db.get('SELECT * FROM topics WHERE id = ?', id), 201);
  });
  // Ideas → Abhi trending: the last snapshot (Google India searches, Google News India tech, YouTube India); a refresh
  // runs the job.
  router.get('/api/research/trending', (req, res) => ok(res, trendingView(db, { settings: getSettings() })));
  router.post('/api/research/trending/refresh', (req, res) => ok(res, enqueue(db, { type: 'research.trending', idempotencyKey: `manual:trending:${Math.floor(Date.now() / 60_000)}`, maxAttempts: 1 }), 202));
  router.post('/api/research/revisit', (req, res) => ok(res, enqueue(db, { type: 'research.revisit', idempotencyKey: `manual:revisit:${Date.now()}`, maxAttempts: 1 }), 202));

  router.get('/api/learning/state', (req, res) => ok(res, currentLearning(db, getSettings())));
  router.post('/api/learning/update', (req, res) => ok(res, updateLearning(db, getSettings())));
  router.get('/api/analytics/efficiency', (req, res, p, url) => ok(res, efficiency(db, { days: Math.min(365, Math.max(7, Number(url.searchParams.get('days')) || 30)) })));

  router.post('/api/content/:id/variant', async (req, res, { id }) => ok(res, createLanguageVariant(db, getSettings(), id, (await readJson(req)).language), 201));
  router.post('/api/content/:id/scenes/:sceneId/regenerate', async (req, res, { id, sceneId }) => {
    const { instructions } = await readJson(req);
    if (!instructions || String(instructions).trim().length < 3) throw invalid('Say what to change in this scene');
    ok(res, enqueue(db, { type: 'content.scene', payload: { contentId: id, sceneId, instructions: String(instructions).slice(0, 500) }, idempotencyKey: `scene:${id}:${sceneId}:${Date.now()}`, maxAttempts: 1 }), 202);
  });

  router.get('/api/images/config', (req, res) => {
    const c = imageConfig();
    ok(res, { model: c.model, size: c.size, quality: c.quality, priced: c.perImage !== null && c.perImage !== undefined, perImage: c.perImage ?? null, keyConfigured: secrets.has('openai_images_api_key') || secrets.has('openai_api_key') });
  });
  router.post('/api/images/generate', async (req, res) => {
    const b = await readJson(req);
    ok(res, await generateImage({ db, secrets, settings: getSettings(), prompt: b.prompt, contentId: b.contentId ?? null }), 201);
  });
}
