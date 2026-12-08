// Riso reels made from a video's script.
//   POST /api/riso/from-content          { contentId } queue the reel of the video's script (laptop only)
//   GET  /api/riso/steps/:id/sheet.jpg   the contact sheet of a finished stills step
import path from 'node:path';
import { z } from 'zod';
import { AppError, invalid, notFound } from '../core/errors.js';
import { paths } from '../config.js';
import { getActivePack } from '../riso/engine/pack.js';
import { assertReelsRoot } from '../riso/from-content/folder.js';
import { startFromContent } from '../riso/from-content/start.js';
import { getEpisodeById, getStepById } from '../riso/steps-store.js';
import { ok, readJson, serveFile } from './http.js';

const BodySchema = z.object({ contentId: z.string().min(1).max(120) }).strict();

/** Mounted by registerRiso with its own guards; root() = the reels folder. */
export function registerRisoContent(router, { db, requireEnabled, laptopOnly, root }) {
  router.post('/api/riso/from-content', async (req, res) => {
    requireEnabled();
    laptopOnly(req);
    const body = BodySchema.safeParse(await readJson(req));
    if (!body.success) throw invalid('contentId is required');
    const pack = getActivePack(paths.data);
    if (!pack) throw new AppError('riso_no_engine', 'No Riso engine is active yet. Choose one in Settings.', { status: 409 });
    assertReelsRoot(root());
    ok(res, startFromContent(db, body.data.contentId, pack.sha12));
  });

  router.get('/api/riso/steps/:id/sheet.jpg', async (req, res, params) => {
    requireEnabled();
    const step = getStepById(db, params.id);
    if (step?.kind !== 'stills' || !['done', 'accepted'].includes(step.status)) throw notFound('Stills sheet');
    const { reel_rel: reelRel } = getEpisodeById(db, step.episode_id);
    serveFile(req, res, path.join(root(), reelRel, 'app', 'stills', step.id, 'sheet.jpg'), root());
  });
}
