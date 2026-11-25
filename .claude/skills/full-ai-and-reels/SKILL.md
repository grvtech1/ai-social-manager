---
name: full-ai-and-reels
description: Produce headless AI-voiced videos (Kokoro, IndicF5, VoxCPM2, Edge/SAPI) or R3 3D Reel Engine renders (#/videos/<id>/tools?tab=fullai) with honest AI disclosures, range previews, timing receipts, and laptop memory safety. Use when the creator wants a video without recording camera takes or wants to run a 3D reel.
---

# Full-AI Voice & R3 3D Reel Engine Workflow

When recording a fresh camera take is not practical, use either the in-app **AI voice / Full-AI** flow (`src/content/full-ai.js`) or the **R3 3D Reel Engine** (`src/content/reel-plan.js`, `src/web/api-engine-reels.js`).

## 1. Access in the UI
From any video in v2 (`#/videos/<id>`), open **More → Other tools** (`#/videos/<id>/tools`) and click the **AI voice & 3D reel** quick button (`#/videos/<id>/tools?tab=fullai`), mounted by `public/js/views/studio-fullai.js` and `public/js/views/studio-reelengine.js`.

## 2. Full-AI Voice Route (`src/content/full-ai.js`, `src/media/tts.js`)
1. Configure preferred TTS engine in **Settings → Voice & video → Voice** (`#/settings/voice`):
   - `kokoro` (English/local worker `src/media/kokoro-worker.mjs`)
   - `indicf5` (`src/media/tts-indicf5.js`) / `voxcpm2` (`src/media/voice-engines.js`) for Indian/Hinglish inflection
   - `sapi` / `piper` / optional `openai` / `elevenlabs`
2. Queue full-AI generation or audition line-by-line voice candidates in `#/videos/<id>/edit?step=sounds` (`voice.pick`, `src/content/voice-candidates.js`).
3. **Mandatory labeling:** Never represent synthetic narration as a real creator recording; ensure `disclosures.syntheticVoice` and AI labels stay enabled (`src/qc/checks.js`).

## 3. R3 3D Reel Engine (`engineReels.enabled`)
Integrates external reel specs (`aipop-stage-engine` / `aipop-3d-kit`) directly into the app:
1. Enable **Reel engine (3D reels)** under **Settings → Voice & video → Reel engine** (`#/settings/voice?tab=reel`) and verify prerequisites via `GET /api/engine-reels/status` (`Ready`, Chrome, Python, Rhubarb, rig, reels folder).
2. In **AI voice & 3D reel** (`studio-reelengine.js`):
   - Pick a reel folder & spec (`public/js/views/studio-reelengine.js`).
   - Run **Estimate** before full renders.
   - Use **Range Preview** (3D Slice 1A/B2 preview with `audioMode`: `mix` / `voice` / `none`) to verify animation timing and audio alignment quickly without rendering the whole reel.
   - Run **Full render**, inspect the resulting timing receipt (`src/content/timing-receipt.js`) and filed item (`#/videos/<id>`), then hand off through `video-review`.

## 4. Laptop Resource Safety (`CLAUDE.md`)
The local laptop has 16 GB RAM and no NVIDIA GPU (`Intel i5`). Run **one** heavy headless Chrome / 3D reel render or TTS/Whisper job at a time and stop long-running previews cleanly with **Stop** (`data-re-cancel`).
