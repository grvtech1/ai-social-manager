---
name: full-ai-and-reels
description: Make a full-AI @aipop_up reel (no camera take, no face) in his cloned voice through the shared skill aipop-reel, or run the in-app R3 3D Reel Engine, with AI-voice labels, zero extra spend, range previews, timing receipts, and laptop memory safety. Also covers putting a finished 3D shot, a clip of his own reel or his Paper drawing into a video on the Make screen. Use when the creator wants a video without recording camera takes, wants to run a 3D reel, or wants a 3D shot in a video.
---

# Full-AI Reel & R3 3D Reel Engine Workflow

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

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
Runs `aipop-3d-kit` reel specs inside the app (`src/reels/engine` is a synced copy: never edit it). The app never runs the Stage engine; a finished Stage reel is imported as a draft, or one excerpt of it is chosen as a file for one line (section 6).
1. Enable **Reel engine (3D reels)** under **Settings → 3D and paper reels** (`#/settings/reel-engine`) and verify prerequisites via `GET /api/engine-reels/status` (`Ready`, Chrome, Python, Rhubarb, rig, reels folder).
2. In **AI voice & 3D reel** (`studio-reelengine.js`):
   - Pick a reel folder & spec (`public/js/views/studio-reelengine.js`).
   - Run **Estimate** before full renders.
   - Use **Range Preview** (3D Slice 1A/B2 preview with `audioMode`: `mix` / `voice` / `none`) to verify animation timing and audio alignment quickly without rendering the whole reel.
   - Run **Full render**, inspect the resulting timing receipt (`src/content/timing-receipt.js`) and filed item (`#/videos/<id>`), then hand off through `video-review`.

## 5. Laptop Resource Safety (`CLAUDE.md`)
The local laptop has 16 GB RAM and no NVIDIA GPU (`Intel i5`). Run **one** heavy headless Chrome / 3D reel render or TTS/Whisper job at a time and stop long-running previews cleanly with **Stop** (`data-re-cancel`).

## 6. A 3D Shot, a Clip of His Own Reel or His Paper Drawing in a Video (Make screen, `?ui=3`, `#/make/<id>`)
One line can show a saved 3D shot, a clip of one of his finished reels or his own Paper drawing. All three are the same saved shot (`aipop.shot/1` in `assets.meta_json.shot`, `src/looks/shot-manifest.js`). The shared skill `aipop-3d` ("Phase 07 + 08 in the app") and `aipop-reel` section 10 hold the full text; what you need in the app:
- **Switch:** **Settings → 3D and paper reels → "Save finished 3D shots"** (`engineReels.shotPromotion`, off by default). Off means no saved shot goes into a video. On a phone both pick buttons are disabled with one line, "Change this at the laptop"; saving is laptop-only (403 `laptop_only`).
- **A 3D line:** **Make full-size shot** → "Full-size shot is ready." → **Save this shot for this line** → **Next: Check** (its confirm button reads "Put the shots in and go to Check", or "... go to Edit") applies ONE new version (`POST /api/content/:id/looks/apply`, `src/looks/apply-service.js`). An approved or scheduled video asks first ("Using this 3D shot makes a new version. It needs a new OK."): only he says yes. The export plays the shot exactly (same frames, no slowdown or loop); a different length plays as an ordinary clip and says so.
- **His own file:** **Use a clip from one of my reels** (a 3D line; the clip and its timeline file together, plus the second the clip starts at) or **Use my own Paper drawing** (a Paper line; PNG, JPEG or MP4). The line must be 1 to 15 s. Nothing is run or made by an engine (`src/looks/shot-reuse.js`) and **Mix looks for me** never picks Paper. A pick plays as an AI clip, so the video carries the AI labels.
- **One block rule, selected = rendered** (`src/looks/shot-blocks.js`): a 3D shot, Paper drawing, AI clip or Real screen page is refused, with one sentence and **Next: Check** off, on a line that shows his own media and on the opening point of a face-first video, because the render (`clipSourceFor`, `opensWithFace` in `src/media/render.js`) would never play it. Never offer such a look there and never edit the package to force it. A Text card on a line with his own media is NOT blocked: the render shows his media, not the card (known limit).
- **Headline:** "6 of 8 shots can go in. 2 need a change." with **Fix shot 4** (`readout`, `public/v5/features/make/board.model.js`). It never says "All 8 shots ready" over a disabled **Next: Check**.
- **Proof:** a shot is in the video only when its saved shot verifies and you looked at the export (`video-review`). Its sound needs the stem named in the manifest (`src/media/shot-stem.js`); the app makes one for a 3D repair shot only (`src/jobs/shot-sound-step.js`), and a repair whose sound failed is saved without it. Every other shot plays silent.
