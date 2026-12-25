// Studio → More tools → AI clips (src/cloud/ai-clips.js): the points that may take a free AI clip, the runs, and the
// Kaggle account that makes them with its week's GPU so far. Asking for clips is laptop-only (src/web/phone.js): the
// shots go to Kaggle.
import { readJson, ok } from './http.js';
import { invalid } from '../core/errors.js';
import { updateSettings } from '../core/settings.js';
import { accountsSummary } from '../cloud/accounts.js';
import { aiClipChoices, cancelClipRun, publicRun, queueAiClips } from '../cloud/ai-clips.js';
import { SHOT_MAX } from '../cloud/ai-clips-rules.js';
import { refuseWhileApproved } from '../content/approval-step.js';

const MAX_POINTS = 12;

/** The account chosen for AI clips: its username, this week's minutes and the budget (never a token). */
function clipsAccount({ db, secrets, settings }) {
  const s = accountsSummary({ db, secrets, settings });
  const account = s.accounts.find((a) => a.roles.includes('clips')) ?? null;
  return {
    slot: account?.slot ?? null, configured: Boolean(account?.configured), owner: account?.owner ?? null, minutes: account?.minutes ?? 0,
    budgetMinutes: s.budgetMinutes, reserveMinutes: s.reserveMinutes, chosen: s.chosen.clips, fellBack: s.fellBack.some((f) => f.role === 'clips'),
  };
}

export function registerAiClips(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  router.get('/api/content/:id/ai-clips', (req, res, { id }) => {
    const settings = getSettings();
    ok(res, { ...aiClipChoices(db, settings, id), account: clipsAccount({ db, secrets, settings }) });
  });

  // { points: [{ sceneId, shot }], engine? }: queues one run; the model chosen here becomes the default.
  router.post('/api/content/:id/ai-clips', async (req, res, { id }) => {
    const b = await readJson(req);
    if (!Array.isArray(b.points) || b.points.length > MAX_POINTS) throw invalid('Choose up to 12 points');
    const points = b.points.map((p) => ({ sceneId: String(p?.sceneId ?? '').slice(0, 40), ...(p?.shot == null ? {} : { shot: String(p.shot).slice(0, SHOT_MAX + 50) }) }));
    const engine = b.engine == null ? null : String(b.engine);
    const settings = getSettings();
    refuseWhileApproved(db, id);
    const run = queueAiClips(db, settings, secrets, id, points, { engine });
    if (engine && engine !== settings.aiClips.engine) updateSettings(db, { aiClips: { engine } }, 'owner');
    ok(res, publicRun(run));
  });

  router.post('/api/ai-clips/:runId/cancel', (req, res, { runId }) => ok(res, publicRun(cancelClipRun(db, String(runId)))));
}
