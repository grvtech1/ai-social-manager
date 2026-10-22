// Hook comparison API: lets the Studio show all hook options side by side so the creator
// can pick the strongest opening before the video is rendered.
//
// GET  /api/content/:id/hooks         — all hook options with checks and estimated read time
// POST /api/content/:id/hooks/choose  — a new version that says the chosen hook (src/content/hook-choice.js),
//                                        rendered as after an edit in Script
//
// Laptop-only for POST: the phone can read the list but cannot change the hook, because the next render will need
// his attention at the laptop.

import { AppError, invalid, notFound } from '../core/errors.js';
import { chooseHook, opensWithChosenHook } from '../content/hook-choice.js';
import { holdIfWaiting } from '../content/presenter-actions.js';
import { addVersion, currentVersion, getItem } from '../content/store.js';
import { enqueue } from '../jobs/queue.js';
import { hookChecksFor } from '../qc/hook.js';
import { ok, readJson } from './http.js';

// His natural speaking pace (src/media/takes.js PACE, src/qc/hook.js WORDS_PER_SECOND).
const WORDS_PER_SECOND = 2.6;
// A hook that takes more than this to say will likely lose viewers before it finishes.
const HOOK_WARN_SECONDS = 3;

const wordCount = (t) => String(t ?? '').split(/\s+/).filter(Boolean).length;

export function registerHooks(router, ctx) {
  const { db, getSettings, log } = ctx;

  // All hook options for a content item: text, word count, estimated read time, QC checks.
  router.get('/api/content/:id/hooks', async (req, res, params) => {
    const version = currentVersion(db, params.id);
    if (!version) throw notFound('Content version');
    const pkg = version.package;
    // Whether "Use this hook" can rewrite the opening line (false once he wrote his own).
    const rewritable = opensWithChosenHook(pkg);
    const hooks = (pkg.hooks ?? []).map((h, i) => {
      const n = wordCount(h.text);
      const secs = Math.round((n / WORDS_PER_SECOND) * 10) / 10;
      const checks = hookChecksFor(pkg, i);
      return {
        text: h.text,
        angle: h.angle ?? null,
        wordCount: n,
        estimatedSeconds: secs,
        overTime: secs > HOOK_WARN_SECONDS,
        checks,
        chosen: i === (pkg.recommendedHook ?? 0),
        rewritable,
      };
    });
    ok(res, hooks);
  });

  // Choose a hook: a new version that says it, rendered now or when his recording arrives (as after an edit in Script).
  // Laptop-only: the phone can view comparisons but cannot commit a choice.
  router.post('/api/content/:id/hooks/choose', async (req, res, params) => {
    if (req.viaPhone) {
      throw new AppError('laptop_only', 'Hook changes must be made at the laptop: the next render needs your attention there', { status: 403 });
    }
    const body = await readJson(req);
    const index = body?.index;
    // A number only: Number() would turn true, "", null or [2] into an index.
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) throw invalid('index must be a non-negative integer');

    const version = currentVersion(db, params.id);
    if (!version) throw notFound('Content version');
    const chosen = chooseHook(version.package, index);
    if (!chosen) {
      // The hook already in use: no new version, so the approval stays.
      ok(res, { version: version.version_no, unchanged: true, approvalRevoked: false, captionChanged: false, waitingFor: null });
      return;
    }

    const hadApproval = Boolean(getItem(db, params.id).approved_version_id);
    const newVersion = addVersion(db, params.id, chosen.pkg, {
      createdBy: 'owner',
      note: `Hook changed to option ${index + 1}`,
      actor: 'owner',
    });
    const wait = holdIfWaiting(db, getSettings(), params.id);
    if (!wait) enqueue(db, { type: 'content.render', payload: { contentId: params.id, chain: true }, idempotencyKey: `render:${newVersion.id}`, maxAttempts: 2 });

    log?.info?.(`hooks: ${params.id} hook changed to index ${index} (v${newVersion.version_no})`);
    ok(res, { version: newVersion.version_no, unchanged: false, approvalRevoked: hadApproval, captionChanged: chosen.captionChanged, waitingFor: wait });
  });
}
