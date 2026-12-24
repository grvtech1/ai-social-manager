// Studio → Cover: make cover candidates for a render (a job), list them, choose one, or go back to the automatic one.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { readJson, ok, mediaUrl } from './http.js';
import { enqueue } from '../jobs/queue.js';
import { AppError } from '../core/errors.js';
import { insideDir } from '../core/safe-paths.js';
import { RUN_NAME, coverRequest } from '../media/covers.js';
import { chooseCover, clearCover, coverRuns } from '../media/cover-choice.js';

export function registerCovers(router, ctx) {
  const { db } = ctx;
  // The render folder and cover files come back as real paths (cover-choice resolves links), so links are made
  // against the real data folder too: else a data folder reached through a junction, subst drive or short name
  // would give every picture a null link.
  const dataRoot = () => {
    try { return fs.realpathSync.native(paths.data); } catch { return paths.data; }
  };
  // A cover's own file sits in its run; an edge check may sit in the run whose frames it drew on.
  const fileUrl = (dir, run, file) => (file ? mediaUrl(dataRoot(), path.join(dir, 'covers', run, path.basename(file))) : null);
  const coversUrl = (dir, rel) => {
    const file = rel ? path.resolve(dir, 'covers', String(rel)) : null;
    return file && insideDir(path.join(dir, 'covers'), file) ? mediaUrl(dataRoot(), file) : null;
  };

  router.post('/api/renders/:id/covers', async (req, res, { id }) => {
    const body = await readJson(req, 10_000);
    // Crops are a design tool: while the switch is off the key is ignored, as if it had not been sent.
    const request = coverRequest(body?.crops === true && ctx.getSettings().imagePosts?.designTools !== true ? { ...body, crops: false } : body);
    // `from`: new words on the frames of that earlier run (seconds), instead of new frames from his clip (minutes).
    const from = body?.from ?? null;
    if (from !== null && !RUN_NAME.test(String(from))) throw new AppError('validation_failed', 'Unknown set of covers', { status: 422 });
    const { contentId, runs } = coverRuns(db, id); // the render exists and is finished
    if (from && !runs.some((r) => r.run === from)) throw new AppError('not_found', 'Those covers are gone', { status: 404, hint: 'Make new covers.' });
    // A job still running for this render answers a repeat of the same request; a different request is refused, not quietly answered with the old job.
    const running = db.get("SELECT payload_json FROM jobs WHERE type = 'content.covers' AND status IN ('queued', 'running') AND idempotency_key = ?", `covers:${id}`);
    if (running) {
      const was = JSON.parse(running.payload_json);
      if (JSON.stringify(was.request) !== JSON.stringify(request) || (was.from ?? null) !== from) throw new AppError('conflict', 'Covers are still being made for this video.', { status: 409, hint: 'Wait until they are ready, then try again with the new words or look.' });
    }
    // One run at a time per render: a second click while it runs gets the same job. contentId: Studio shows it working.
    ok(res, enqueue(db, { type: 'content.covers', payload: { contentId, renderId: id, request, from }, idempotencyKey: `covers:${id}`, allowRepeat: true, maxAttempts: 1 }), 202);
  });

  router.get('/api/renders/:id/covers', (req, res, { id }) => {
    const { dir, runs, chosen, chosenBy } = coverRuns(db, id);
    const carriedFromId = db.get('SELECT cover_carried_from FROM renders WHERE id = ?', id)?.cover_carried_from ?? null;
    const carriedFromVersion = carriedFromId
      ? (db.get('SELECT v.version_no FROM renders r JOIN versions v ON v.id = r.version_id WHERE r.id = ?', carriedFromId)?.version_no ?? null)
      : null;
    ok(res, {
      renderId: id,
      chosen: chosen ? { run: chosen.run, id: chosen.id, look: chosen.look, line: chosen.line, chosenAt: chosen.chosenAt, url: fileUrl(dir, chosen.run, chosen.file) } : null,
      chosenBy, // 'ai' | 'owner' | null: the v5 Post screen shows its AI PICK note (with Undo) only for the AI's choice

      carriedFrom: carriedFromId ? { renderId: carriedFromId, versionNo: carriedFromVersion } : null,
      runs: runs.map((r) => ({
        run: r.run, line: r.line, badge: r.badge, prop: r.prop, take: r.take, avatar: Boolean(r.avatar), createdAt: r.createdAt,
        from: r.from ?? null,
        // New words on these frames need the frames kept with the run (covers made from 14 Oct on).
        reusable: Array.isArray(r.frames) && r.frames.length > 0 && r.frames.every((f) => typeof f?.still === 'string'),
        candidates: r.candidates.map((c) => ({ id: c.id, look: c.look, t: c.t, issues: c.issues ?? [], url: fileUrl(dir, r.run, c.file), edgesUrl: coversUrl(dir, c.edges), ...(c.crop ? { crop: c.crop, checks: c.checks ?? null } : {}) })),
      })),
    });
  });

  router.put('/api/renders/:id/cover', async (req, res, { id }) => {
    const { run, id: cover } = await readJson(req, 2_000);
    const choice = chooseCover(db, id, { run, id: cover });
    ok(res, { run: choice.run, id: choice.id, look: choice.look, chosenAt: choice.chosenAt });
  });

  router.del('/api/renders/:id/cover', (req, res, { id }) => ok(res, clearCover(db, id)));
}
