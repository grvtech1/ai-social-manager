// Hook comparison API: lets the Studio show all hook options side by side so the creator
// can pick the strongest opening before the video is rendered.
//
// GET  /api/content/:id/hooks         — all hook options with checks and estimated read time
// POST /api/content/:id/hooks/choose  { index, versionId, text } — a new version that says the chosen hook
//                                        (src/content/hook-choice.js), rendered as after an edit in Script. versionId and
//                                        text are the list's own: a script changed meanwhile is a 409, nothing is saved
//
// Laptop-only for POST: the phone can read the list but cannot change the hook, because the next render will need
// his attention at the laptop.

import { AppError, invalid, notFound } from '../core/errors.js';
import { opensWithChosenHook } from '../content/hook-choice.js';
import { chooseHookVersion } from '../content/hook-apply.js';
import { HOOK_READ } from '../content/hook-timing.js';
import { currentVersion } from '../content/store.js';
import { hookChecksFor } from '../qc/hook.js';
import { ok, readJson } from './http.js';

const WORDS_PER_SECOND = HOOK_READ.wordsPerSecond;
const HOOK_WARN_SECONDS = HOOK_READ.warnSeconds;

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
        versionId: version.id,
        text: h.text,
        angle: h.angleDropped ? null : h.angle ?? null,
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

    ok(res, chooseHookVersion({ db, settings: getSettings(), log }, params.id, index, { seen: { versionId: body.versionId, text: body.text } }));
  });
}
