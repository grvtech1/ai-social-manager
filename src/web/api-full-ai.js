// "Poori AI video" API (Wave H3, 24 Oct 2026).
// GET  /api/content/:id/full-ai — options (engines, credits, meter, status, the latest voice run)
// POST /api/content/:id/full-ai — start the pipeline
// POST /api/voice-runs/:id/cancel — the panel's Stop: cancel the run and queue its Kaggle cleanup
//
// Security:
//   - POST with engine=indicf5 from req.viaPhone → 403 laptop_only (sends reference clip to Kaggle).
//   - No inline styles or handlers (CSP script-src / style-src 'self').
//   - html`` tag escapes all data in the UI; raw() never wraps data.
import { ok, readJson } from './http.js';
import { invalid } from '../core/errors.js';
import { currentVersion } from '../content/store.js';
import { VOICE_ENGINES, engineStatus, estimateVoice } from '../media/voice-engines.js';
import { elevenlabsCredits } from '../media/elevenlabs.js';
import { accountsSummary, minutesLeft, slotFor } from '../cloud/accounts.js';
import { clipCosts } from '../cloud/ai-clips.js';
import { ENGINES as AI_CLIP_ENGINES } from '../cloud/ai-clips-rules.js';
import { startFullAi, fullAiStatus } from '../content/full-ai.js';
import { cancelVoiceRun, latestVoiceRun, publicVoiceRun } from '../cloud/voice-runs.js';

const VALID_VOICE_ENGINES = new Set(Object.keys(VOICE_ENGINES));

/** The Kaggle GPU meter (voice uses the same account pool as clips). */
function kaggleMeter({ db, secrets, settings }) {
  const s = accountsSummary({ db, secrets, settings });
  const account = s.accounts.find((a) => a.roles.includes('clips') || a.roles.includes('voice')) ?? null;
  return {
    slot: account?.slot ?? null,
    configured: Boolean(account?.configured),
    owner: account?.owner ?? null,
    minutesUsed: account?.minutes ?? 0,
    budgetMinutes: s.budgetMinutes,
  };
}

export function registerFullAi(router, ctx) {
  const { db, secrets, getSettings } = ctx;

  // ── GET /api/content/:id/full-ai ─────────────────────────────────────────
  router.get('/api/content/:id/full-ai', async (req, res, { id }) => {
    const settings = getSettings();
    const pkg = currentVersion(db, id)?.package ?? {};

    const engines = Object.values(VOICE_ENGINES).map((e) => {
      const st = engineStatus(e.id, { settings, secrets, pkg });
      const est = estimateVoice(e.id, pkg.scenes ? pkg : { scenes: [] });
      return {
        id: e.id,
        label: e.label,
        ownVoice: e.ownVoice,
        ready: st.ready,
        missing: st.missing,
        estimate: est,
      };
    });

    const aiClipEngines = Object.values(AI_CLIP_ENGINES).map((e) => ({
      id: e.key,
      label: e.label,
      note: e.note,
      trial: e.trial,
    }));

    // What AI clips would take of the Kaggle week, said before he chooses them.
    const aiClips = { ready: Boolean(slotFor(settings, secrets, 'clips')), left: minutesLeft({ db, secrets, settings }, 'clips'), ...clipCosts(pkg, settings) };

    const credits = await elevenlabsCredits(secrets).catch(() => null);
    const meter = kaggleMeter({ db, secrets, settings });
    const humanOnly = Boolean(settings.review?.humanOnly);
    const status = fullAiStatus(db, settings, id);
    const run = latestVoiceRun(db, id);
    const voiceRun = run ? publicVoiceRun(run) : null;

    ok(res, { engines, aiClipEngines, aiClips, elevenlabsCredits: credits, kaggleMeter: meter, humanOnly, status, voiceRun });
  });

  // ── POST /api/voice-runs/:id/cancel ──────────────────────────────────────
  router.post('/api/voice-runs/:id/cancel', (req, res, { id }) => {
    ok(res, publicVoiceRun(cancelVoiceRun(db, String(id))));
  });

  // ── POST /api/content/:id/full-ai ────────────────────────────────────────
  router.post('/api/content/:id/full-ai', async (req, res, { id }) => {
    const b = await readJson(req);

    const voiceEngine = String(b?.voice?.engine ?? '');
    if (!VALID_VOICE_ENGINES.has(voiceEngine)) {
      throw invalid(`Choose a voice engine: ${[...VALID_VOICE_ENGINES].join(', ')}`);
    }

    // aiClips.engine may be null / 'none' (no AI clips) or a key of ENGINES ('ltx' / 'h3' / 'h3fast' / 'wan').
    const rawAiClips = b?.aiClips?.engine ?? null;
    const aiClipsEngine = rawAiClips === 'none' || rawAiClips === null ? null : String(rawAiClips);
    if (aiClipsEngine !== null && !Object.hasOwn(AI_CLIP_ENGINES, aiClipsEngine)) {
      throw invalid(`Choose an AI clips engine: ${Object.keys(AI_CLIP_ENGINES).join(', ')}, or null`);
    }

    const settings = getSettings();
    const result = await startFullAi(
      db, settings, secrets, id,
      { voiceEngine, aiClipsEngine },
      { viaPhone: Boolean(req.viaPhone) },
    );

    ok(res, result, 202);
  });
}
