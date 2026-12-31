---
name: take-cleanup
description: Turn the creator's raw camera takes into a clean cut with exact romanised Hinglish captions and preserved room tone — covering automatic in-app AI Edit (Takes tab), local privacy screening, Kaggle Whisper large-v3, >= 0.4 s quiet cut joins, and roman.json caption fixes. Use whenever a new camera take arrives.
---

# Clean Up Raw Camera Takes

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

Goal: assemble the best telling of each script line with natural phrasing intact, exact captions, and preserved room tone (`CLAUDE.md` policy). Originals (`Downloads\Mobile Devices`, `Documents\AI-PopUp-review`, `Documents\AI-PopUp-twin-kit`) are **never** modified, overwritten, or deleted.

## 1. Local First Look & Cloud Triage (Before Any Upload)
1. **Local inspect first (no permission needed):** Run `ffprobe` (duration, rotation) and build a 1-frame-per-2s contact sheet. Trim out anything private (children/other people, private screens, notifications) BEFORE uploading anywhere. Flag:
   - Other people in frame (children's faces never leave the laptop)
   - Black bars (Phone Link/webcam capture instead of native phone camera)
   - Hands reaching to start/stop the phone recording
   - Screen glare on glasses
   - Note: voice-only audio (e.g. WhatsApp voice note) cannot replace face-scene audio because lips won't match.
2. **Cloud privacy/framing triage (ask once per bounded Kaggle upload):**
   ```powershell
   node scripts/creator/inspect.mjs --out <work>/inspect --take take1.mp4 --take take2.mp4 --screen screen.mp4
   ```
   - Verdicts (`scripts/creator/inspect-summary.mjs`): `FLAGGED` (second-by-second issues), `NEEDS-REVIEW` (unparsed/missing seconds), or `NO-FLAGS-IN-SAMPLED-FRAMES` (1 fps sampling only — never report as "safe", still watch once at normal speed). Private OCR text stays in `inspect-<run>.json`. Cannot judge eye contact, hands, or glare. Can run concurrently with `transcribe.mjs` (Kaggle allows 2 GPU sessions).

## 2. Preferred Workflow: Automatic In-App AI Edit
For standard episodes matching a saved package script (`src/edit/`, `src/content/takes-job.js`, `src/content/story-plan.js`):
1. Open `#/videos/<id>` → **Takes** tab (or `#/videos/<id>/tools?tab=shots` for multi-clip placement) and upload the portrait 1080p 30 fps recording (document transfer).
2. With `aiEdit.fromRecorder` and `aiEdit.engine: 'lines'` configured (`#/settings/voice?tab=recordings`):
   - Transcribes via local `faster-whisper` (`src/media/asr-faster-whisper.js`) or Kaggle Whisper `large-v3` (Note: laptop Whisper `base` drifts by ~30 s on Hinglish — always use `large-v3` on Kaggle + P1 Hindi forced aligner `production.captions.alignedTimes` / `indicwav2vec-hindi-weights` for Hinglish word lock).
   - Selects best line takes (`src/edit/choose.js`, `src/edit/lines.js`), trims hesitations/dead air (over 0.8 s kept 0.3 s on face; over 0.36 s kept 0.22 s on B-roll), preserves trailing word decay, and compensates for phone audio-start lag (`0.12–0.15 s` on `clock: 'file'`).
   - Holds lines missing from every take on the Story screen for explicit creator confirmation (`src/edit/unheard.js`) instead of dropping them silently.
3. Fine-tune line selections, word trims (`trim.atWord`), and pause scales (`pauses.set`) in `#/videos/<id>/edit?step=cut`.

## 3. Standalone CLI Pipeline & `roman.json` Caption Fixes
When running manual transcription, bespoke cuts, or transcript repair (always ask first before Kaggle upload, and delete temporary private datasets/notebooks right after with `scripts/creator/kaggle-cleanup.mjs`, reporting any pending `cleanup-<run>.json` receipts):
1. **Transcribe with Whisper large-v3 on Kaggle:**
   ```powershell
   node scripts/creator/transcribe.mjs --out <work>/asr take1.mp4 take2.mp4
   node scripts/creator/words.mjs --whisper <work>/asr/take2.json --list
   ```
2. **Choose take & cut points:** Remove `"Hello guys"`/intros, stumbles/repeats (*"usmein usmein"*), wrong UI claims (verify against real screen recording), and phone-reach tail; keep valid ad-libs.
   - Put every join inside a pause with **≥ 0.4 s of total quiet** across the two sides (measure audio loudness, NOT Whisper word timestamps which stretch over silences; FFmpeg `silencedetect` can also miss room noise). Cut and check a 1-fps contact sheet for clean joins:
   ```powershell
   node scripts/creator/cut-take.mjs --src take2.mp4 --keep 4.0-25.14,29.9-37.12,37.66-58.45 --out take2-cut.mp4
   ```
   - Never mix glasses and no-glasses footage in one continuous take.
3. **Align package script to spoken words:** Update scene `narration` to what he actually said (keeping scene splits), re-validate (`hookCheck`, `unfinishedLines`), remove on-screen UI steps that were cut, and save via `PUT /api/content/<id>/package`.
4. **Build romanised captions with `roman.json`:**
   - Create `roman.json` mapping Whisper word indices to Roman Hinglish fixes:
     - `"5-6": "ChatGPT"` merges two tokens into one word
     - `"69": "BCom student"` splits one token into two words
     - Omit cut words and fillers such as `"ए"`
   - Export cut-clock transcript and attach to the uploaded cut take:
   ```powershell
   node scripts/creator/words.mjs --whisper <work>/asr/take2.json --roman roman.json --keep <same ranges as cut> --out transcript.json
   ```
   - Upload via `POST /api/assets?kind=presenter_video&voice_consent=1&…` and save `POST /api/assets/<asset id>/transcript` (`"method"`: `"asr"` if all word timings came from Whisper; `"mixed"` / `"estimated"` with `"est": true` on estimated words — kept manual until creator confirms by ear — `"manual"` only after he confirms). List any doubtful words (*"par"* vs *"bhi"*) for him to verify.
   - **Posting the transcript starts a render** when the video's current version uses that clip (the reply says `rendering: true`). With more changes to come, pause the worker first (section 4).

## 4. Batching Edits Without Duplicate Renders
When uploading multiple changes (`package`, `take`, `transcript`, `clips`), check `GET /api/ops` (`ops.paused.worker`), pause the worker (`POST /api/ops/pause { component: 'worker', paused: true }`) **only if it was running**, apply the full batch, then restore its prior state so the app renders once instead of five times.
