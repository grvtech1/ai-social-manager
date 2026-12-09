# Wave H: "Poori AI video" — build spec (24 Oct 2026)

He asked for one Studio button that turns a scripted item into a finished video without recording anything, with a
**choice of the model** for the voice and for the moving visuals, covering every small detail. The approved plan and
the expert review are in `Documents/AI-PopUp-review/140-POORI-AI-VIDEO-PLAN.md`.

Worktree `.worktrees/wave-h`, branch `feat/wave-h-full-ai-video`, base `feat/wave-g-card-styles` (card styles + bold
captions). Follow `CLAUDE.md`. Only run the test files you touch:
`node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/<f>.test.js`.
Never run the whole suite or a real render, and never open `data/`, `docs/CREDENTIALS.md`, `.env*` or
`local-tools.json`. Code graph: from `Documents/ai-social-manager-graph` run `graphify query "<q>"` before broad greps.

## The choices he makes (per video, never a global switch)

**Voice engines** (`src/media/voice-engines.js`, owned by H1):

| id | Label in the UI | His own voice? | Cost | Time | Needs |
|---|---|---|---|---|---|
| `elevenlabs` | ElevenLabs: aapki clone awaaz | yes | about 1 credit per character | about 1 min | key in Setup → Secrets, voice ID in Setup → Voice |
| `indicf5` | IndicF5: aapki clone awaaz (free) | yes | free (Kaggle GPU) | about 25 min | reference clip + transcript in Setup → Voice, a Kaggle token, GPU quota |
| `kokoro` | Kokoro: free AI voice (not yours) | no | free | instant | nothing |

**Moving visuals:**
- the storyboard's cards and page clips (always);
- optional AI clips through the existing AI clips feature, with the engine he picks: `ltx` (LTX-2.5, free) or `h3`
  (MiniMax H3, 480p, slow) or `h3fast` (MiniMax H3 Flash, HyperFlow, 480p, about twice as fast as h3);
- Veo clips he makes in Flow and uploads (the existing Veo prompt view). These are never automatic.

## Contracts between the parts (do not change without telling the others)

1. **Per-video voice.** `pkg.voice` is optional in `src/content/package-schema.js`:
   `{ engine: 'elevenlabs'|'indicf5'|'kokoro'|'sapi'|'piper'|'openai', elevenlabsVoiceId?: string(max 60), elevenlabsModel?: string(max 60) }`.
   `voiceFor(settings, pkg)` (voice-engines.js) returns the effective `production.voice` object: Setup's voice with
   `provider = pkg.voice.engine` and the per-video ElevenLabs fields over Setup's. The result is a new object; nothing
   is mutated. Every TTS path uses `voiceFor`.
2. **Synthesis result.** `synthesiseScenes()` (tts.js) returns
   `{ files: [{ sceneId, file }], provider, voiceLabel, costUsd, words?: { [sceneId]: [{ text, start, end }] } }`.
   `words` holds times in seconds from the start of that scene's file. The render passes them on as the scene's
   spoken word times, so captions and card reveals land on the real words (the path recordings already use).
3. **ElevenLabs timings and credits.**
   - TTS calls `/v1/text-to-speech/{voiceId}/with-timestamps`; the character alignment becomes word times.
   - `src/media/elevenlabs.js` exports `elevenlabsCredits(secrets, { fetchImpl })` →
     `{ used, limit, left, resetsAt } | null`, from `GET /v1/user/subscription`. It is cached for 10 minutes and never
     throws to the UI.
4. **IndicF5 narration.**
   - `src/media/tts-indicf5.js` exports `synthesiseIndicF5({ scenes, dir, db, contentId, versionId })` with the same
     shape as point 2. It slices the latest `voice_narration` asset of that version per scene.
   - With no such asset it throws `MissingRequirementError('No IndicF5 narration for this version yet', 'Start "Poori AI video" in Studio')`.
5. **IndicF5 job** (`src/cloud/voice-runs.js`, owned by H2):
   - **Exports:**
     - `queueVoiceRun(db, settings, secrets, { contentId, versionId })` → `{ runId }`;
     - `getVoiceRun`, `latestVoiceRun(db, contentId)`, `publicVoiceRun(run)` → `{ id, status, step, error, startedAt, finishedAt }`;
     - the job functions `transliterateVoice`, `dispatchVoiceRun`, `pollVoiceRun` (each `({ db, secrets, settings, runId, log })`).
   - **Statuses:** `queued | transliterating | uploading | running | downloading | done | failed | cancelled`.
   - **On done:** it stores the narration as an asset of kind `voice_narration` (`meta_json`: version, per-scene
     `[start, end]`, words), then enqueues `fullai.next` with `{ contentId, step: 'voice_done' }`.
   - **On failure:** it sets the item's state_reason to `Poori AI video: voice failed — <reason>`.
   - **Data sent:** his reference clip goes only into his own Kaggle dataset; nothing is ever sent to an AI except the
     script's lines (for Devanagari).
6. **The flow** (`fullai.*` jobs + `src/web/api-full-ai.js`, owned by H3):
   - **POST `/api/content/:id/full-ai`**, body `{ voice: { engine }, aiClips: { engine: 'ltx'|'h3'|'h3fast'|'wan'|null } }`. It
     writes a new version with:
     - `presenter.mode = 'none'` and `pkg.voice`;
     - the disclosures (synthetic voice; AI visuals when AI clips are on);
     - the platform AI labels.

     Then it enqueues the chain: **voice** (IndicF5 only) → **storyboard** → his approval (the existing one) → AI
     clips if chosen → **render** → QC → review_required.
   - **GET `/api/content/:id/full-ai`** returns the options (engines with ready/missing, the estimate, ElevenLabs
     credits, the Kaggle meter, whether Human-only is on) and the run's steps.
7. **Storyboard "AI video" mode** (owned by H4). When `pkg.presenter.mode === 'none'`, `makeStoryboard` adds rules:
   - the opening point is shown first, never a title card;
   - a new visual every 2-3 s (use the card types' reveals);
   - sourced claims get a page clip;
   - literal real-world actions are suggested for AI clips;
   - the closing card carries the comment keyword.

## Rules

- **Money:** no spend beyond his credits; budget guard for paid voices (`assertBudget`).
- **Phone:** laptop-only for anything that sends his voice reference (`voice.*` jobs in `LAPTOP_ONLY_JOBS`) and for
  uploading the reference.
- **Human-only** is HIS switch. The panel says when it is on that QC will stop an AI-voice video.
- **Errors:** every step can fail and says why in words; re-running never redoes a finished step (idempotency keys).
- **Code style:** immutability; the html`` tag escapes everything; raw() never wraps data; no inline styles (the CSP).
- **CHANGELOG** entry at the end (H3).
