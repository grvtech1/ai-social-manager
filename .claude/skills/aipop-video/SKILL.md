---
name: aipop-video
description: End-to-end guide for making one @aipop_up YouTube Short / Instagram Reel from topic to approval and export — covering Camera route, Full-AI / 3D Reel Engine route, interactive 7-step Editor polish, QC review, and CLAUDE.md policy gates. Use whenever creating, finishing, or checking "what next" on a video.
---

# Make an @aipop_up Video End to End

One source of policy truth governs every step: `CLAUDE.md` (budget **₹0**, free Kaggle/local tools only, human-only final approval, originals in `Downloads\Mobile Devices`, `Documents\AI-PopUp-review`, and `Documents\AI-PopUp-twin-kit` never overwritten).

## 1. Choose the Right Production Route
Pick the route in the local v2 app (`http://127.0.0.1:8787`, started via `scripts\start.ps1`):
1. **Camera route (default for presenter videos):** Creator's real recording and real voice (`take-cleanup` + optional `screen-demo-prep` + `video-editor` + `video-review`).
2. **Full-AI / 3D Reel route (headless when recording time is unavailable):** AI narration (`kokoro` / `indicf5` / `voxcpm2` via `full-ai-and-reels`) or the R3 3D Reel Engine card in `#/videos/<id>/tools?tab=fullai`, always tagged with AI voice/visual disclosures.
3. **Avatar route (`ai-twin-video`):** **PARKED as of 28 Oct 2026** per `CLAUDE.md`. Do not propose or trigger avatar runs unless the creator explicitly asks to un-park that workflow.

## 2. Check State First Before Acting
- Open **Today** (`#/today`) or **Videos** (`#/videos/<id>`) — or call the local app API through `scripts/creator/app-api.mjs` — to inspect `item.state`, `next.action`, active `jobs`, and `qc`.
- Never re-run or duplicate work while `jobs` contains a `queued` or `running` task for the video.
- Use `Settings` (`#/settings/ai`, `#/settings/voice`, `#/settings/system`) to verify the voice provider, free AI fallbacks, and Kaggle quota.

## 3. Core Workflow Order
1. **Topic & verified script (`hinglish-script`):** Pick an idea (`#/ideas`), attach real sources/claims (never invent facts/stats), write natural spoken Hinglish (`"aap"` address, closing verbs, varied sentence rhythm), and run `node scripts/creator/script-check.mjs <file.md>`.
2. **Capture or generate assets:**
   - Camera takes (`#/record/<id>` teleprompter or mobile upload): run `take-cleanup` via **Takes / AI Edit** (`src/content/takes-job.js`).
   - Product demos: run `screen-demo-prep` OCR privacy blur + idle trim and verify the manual privacy tick (`#/videos/<id>`).
   - Visuals / cutaways (`broll-shots`): literal Veo 16:9 clips (keep watermark), `scripts/creator/page-bands.cjs` web cards, multi-clip `studio-shots.js`, or Motion Effects (`src/moves/`).
   - Full-AI / 3D reels: see `full-ai-and-reels`.
3. **Render & polish (`video-editor`):** Once rendered (`urls.video`), open **Edit video** (`#/videos/<id>/edit`) to tune timeline cuts (`Cut` & Pauses), caption style/kinetic timing/per-cue seek (`Captions`), opening 3s hook (`Hook`), music/SFX/voice candidate audition (`Sounds`), Cover (`Cover`), platform crop/exports (`Export`), and Motion Effects (`Effects`). Apply draft changes to create the new version cleanly.
4. **QC & creator approval (`video-review`):** Inspect automated checks (`src/qc/`, `scripts/creator/review.mjs`), hand the creator the concise needs-review packet (`#/videos/<id>`), and stop — only the creator toggles human-only checks (`creator.delivery`, `creator.visuals`, `creator.payoff`) and approves/schedules/exports (`src/content/after-render.js`, `src/publishing/publisher.js`).

## 4. Non-Negotiable Rules
- Never upload creator media or start a Kaggle cloud run without asking once per bounded operation (`CLAUDE.md`).
- Never mark human-only review ticks (`creator.*`, `review.humanOnly`) or publish/delete assets on the creator's behalf.
- AI-generated visuals/voices must keep accurate disclosure tags and uncropped watermarks.
