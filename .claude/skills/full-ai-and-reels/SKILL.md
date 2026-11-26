---
name: full-ai-and-reels
description: Make a full-AI @aipop_up reel (no camera take, no face) in his cloned voice through the shared skill aipop-reel, or run the in-app R3 3D Reel Engine, with AI-voice labels, zero extra spend, range previews, timing receipts, and laptop memory safety. Use when the creator wants a video without recording camera takes or wants to run a 3D reel.
---

# Full-AI Reel & R3 3D Reel Engine Workflow

`CLAUDE.md` → "Current policy" is the one source of truth for the route, spending, uploads and labels; read it first.

## 1. The Route: His Cloned Voice, Skill `aipop-reel`
A full-AI reel is **his cloned voice** (IndicF5 on free Kaggle, reference `ref_plus.wav` + the all-Devanagari `ref_plus_dev.txt`) with drawn/animated visuals and no face. Make it with the shared skill `aipop-reel` (`Documents\AI-PopUp-work\skills\aipop-reel`).

- **Zero extra spend.** ElevenLabs (its Creator credits too), OpenAI or any other paid engine only when he asks for it. A voice that is not his (`kokoro`, `sapi`, `piper`) also only when he asks.
- **Cloud runs:** a Kaggle or other cloud run needs his go **each time** (state the need, size and runtime, what is uploaded, retention, cleanup, time and cost). **The launch step is his:** prepare the command, he runs it. Own account (grvpal1); another account only on his word, never rotated.
- **Labels:** AI voice on screen and on both platforms; cloned narration is never described as a recording. Keep `disclosures.syntheticVoice` and the AI labels enabled (`src/qc/checks.js`). For that video, Human-only is his switch.
- The voice is never sped up or pitch-shifted.

## 2. Access in the UI
From any video in v2 (`#/videos/<id>`), open **More → Other tools** (`#/videos/<id>/tools`) and click the **AI voice & 3D reel** quick button (`#/videos/<id>/tools?tab=fullai`), mounted by `public/js/views/studio-fullai.js` and `public/js/views/studio-reelengine.js`.

## 3. In-App Full-AI Flow (`src/content/full-ai.js`), Only When He Asks for It
1. The engine must be his cloned voice, `indicf5` (`src/media/tts-indicf5.js`), unless he asks for another one listed in `src/media/voice-engines.js`.
2. Starting an `indicf5` or `voxcpm2` generation queues a Kaggle run: section 1 applies (his go each time, he presses the start button).
3. Line-by-line voice candidates are picked in `#/videos/<id>/edit?step=sounds` (`voice.pick`, `src/content/voice-candidates.js`).

## 4. R3 3D Reel Engine (`engineReels.enabled`)
Runs `aipop-3d-kit` reel specs inside the app (`src/reels/engine` is a synced copy: never edit it). The app never runs the Stage engine; a finished Stage reel is imported as a draft.
1. Enable **Reel engine (3D reels)** under **Settings → Voice & video → Reel engine** (`#/settings/voice?tab=reel`) and verify prerequisites via `GET /api/engine-reels/status` (`Ready`, Chrome, Python, Rhubarb, rig, reels folder).
2. In **AI voice & 3D reel** (`studio-reelengine.js`):
   - Pick a reel folder & spec (`public/js/views/studio-reelengine.js`).
   - Run **Estimate** before full renders.
   - Use **Range Preview** (3D Slice 1A/B2 preview with `audioMode`: `mix` / `voice` / `none`) to verify animation timing and audio alignment quickly without rendering the whole reel.
   - Run **Full render**, inspect the resulting timing receipt (`src/content/timing-receipt.js`) and filed item (`#/videos/<id>`), then hand off through `video-review`.

## 5. Laptop Resource Safety (`CLAUDE.md`)
The local laptop has 16 GB RAM and no NVIDIA GPU (`Intel i5`). Run **one** heavy headless Chrome / 3D reel render or TTS/Whisper job at a time and stop long-running previews cleanly with **Stop** (`data-re-cancel`).
