---
name: take-cleanup
description: Turn the creator's raw camera takes into a clean cut with accurate romanised Hinglish captions and preserved room tone. Covers automatic in-app AI Edit (Takes tab) plus standalone Kaggle/local inspection and cutting tools. Use when a new camera take arrives.
---

# Clean Up Raw Camera Takes

Goal: keep only the best natural telling of each script line, remove false starts/"hello guys"/dead air cleanly, and keep exact source-clock timestamps (`CLAUDE.md` policy). Originals are **never** modified or deleted.

## 1. Preferred Workflow: Automatic In-App AI Edit
For standard episodes where takes map to the video script (`src/edit/`, `src/content/takes-job.js`, `src/content/story-plan.js`):
1. Open the video in `#/videos/<id>` → **Takes** tab (or `#/videos/<id>/tools?tab=shots` for multi-clip placement).
2. Upload the raw phone recording (document transfer, 1080p portrait 30 fps) — never alter the original file.
3. With `aiEdit.fromRecorder` and `aiEdit.engine: 'lines'` configured (`#/settings/voice?tab=recordings`), AI Edit automatically:
   - Transcribes using local `faster-whisper` (`src/media/asr-faster-whisper.js`) or Kaggle Whisper `large-v3` (`scripts/creator/transcribe.mjs`).
   - Compares takes line by line (`src/edit/choose.js`, `src/edit/lines.js`), strips retakes/hesitations/long silences (over 0.8 s kept 0.3 s on face; over 0.36 s kept 0.22 s on B-roll), preserves trailing word decay, and respects phone audio-start offset (`0.12–0.15 s`).
   - Holds any line missing from every take for explicit user confirmation (`src/edit/unheard.js`) instead of silently dropping lines.
4. Fine-tune individual line choices, word trims (`trim.atWord`), and pause scales (`pauses.set`) inside `#/videos/<id>/edit` (`Cut` step).

## 2. Standalone CLI Tools (Custom Inspection or Recovery)
When manual pre-flight screening or bespoke cutting is needed (always ask first before uploading creator media to Kaggle per `CLAUDE.md`):
- **Privacy & framing triage (`scripts/creator/inspect.mjs`):** Samples 1 fps on Kaggle (`FLAGGED` / `NEEDS-REVIEW` / `NO-FLAGS-IN-SAMPLED-FRAMES`). Run summary check via `scripts/creator/inspect-summary.mjs`.
- **Transcribe on Kaggle (`scripts/creator/transcribe.mjs`):** Whisper `large-v3`, `clock: 'file'`.
- **Inspect words (`scripts/creator/words.mjs`):** Romanised cut-clock inspection (`src/media/romanise.js`).
- **Slice clean take (`scripts/creator/cut-take.mjs`):** Builds derivative output in a new run folder; verify no mixed glasses vs no-glasses footage in one continuous take.
- **Clean Kaggle artifacts (`scripts/creator/kaggle-cleanup.mjs`):** Always delete temporary private Kaggle datasets/notebooks right after importing outputs and keep cleanup receipts.

## 3. Recording Advice to Share When Needed
If audio/framing needs re-shooting: use the native phone camera app (portrait, 1080p, fixed 30 fps), front lighting, verify clip-on mic plug-in before rolling, and transfer as a document file rather than compressed WhatsApp video.
