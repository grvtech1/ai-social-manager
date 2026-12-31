---
name: video-review
description: Review a rendered @aipop_up video before the creator judges it — automated QC/Critic diagnostics, MediaPipe mouth check in every face scene, ±5 px aligned take joins, readable screen demos, privacy/labels, Gemini Pro second opinion (final render only), and a concise needs-review packet.
---

# Review Rendered Video & Prepare Approval Packet

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

**Measurements are diagnostics; they never approve (`CLAUDE.md`).** Only the creator watches the final render and acknowledges human-only checks (`creator.*`) on `#/videos/<id>`. Twice earlier a render went out with obvious defects (blurred face from a studio cutout, 2x clip in the wrong spot) — fix objective defects before handing off a needs-review preview, never mark a preview as "ready".

## 1. Automated Diagnostics First
1. **In-app QC (`src/qc/run.js`, `src/qc/checks.js`):** Evaluates stream duration, loudness (`audio.loudness` in `src/qc/checks.js`), caption clearance above lower lip & bottom UI zone (`src/qc/caption-clearance.js`, `src/qc/ig-safe.js`), hook window (`src/qc/hook.js`), first-frame health (`src/qc/first-frame.js`), repetition (`src/qc/repeat.js`), recording quality (`src/qc/recording.js`), screen privacy confirmation (`src/qc/privacy-confirm.js`), and AI disclosures. The fact check (`claims.quoted`, `src/scripting/fact-proof.js`) warns when a figure is in its source but that sentence says something else (different action, company, "not", "all", date); read the source sentence before approving, and do not tick it away.
2. **Critic module (`src/critic/index.js`):** Evaluates rendered frames (`src/critic/frames.js`), audio clarity (`src/critic/audio.js`), ASR vs script drift (`src/critic/heard.js`), timestamps (`src/critic/timestamps.js`), B-roll fit (`src/critic/broll.js`), cover legibility (`src/critic/cover.js`), and story coherence (`src/critic/story.js`).
3. **Source-Comparison Edge Check (`scripts/creator/review.mjs`):**
   ```powershell
   node scripts/creator/review.mjs --video <render>/final.mp4 --source <real take or reference segment>.mp4 --out <work>/review
   ```
   - `--source` must be the **real recording**, never another render or the pipeline's own input.
   - `wholeFaceEdgeEnergy.alarm` true (render under 70 % of source edge energy) = find the cause (background composite, zoom/upscale, haze, or denoise). No alarm proves nothing about the mouth (grain/sharpening raise the average proxy).
   - Outputs `sheet.jpg` (1 fps — misses shorter defects), `recording-vs-render.png` (inspect side by side at full size), and `captions.txt`. Keep a review record next to the export (hash, stage lineage, crops, unresolved items).
4. **1-min Technical Gate (no install):**
   ```powershell
   python C:\Users\Gaurav\.claude\skills\master-video-studio\scripts\visual_qa.py <final.mp4> --work <work>\qa --target-lufs -14 [--cuts <cuts.txt>]
   ```
   - **Fails (fix before he sees it):** A/V duration drift > 0.1 s, any black run inside the video, frozen picture ≥ 2 s (still or bad join), missing audio or video stream.
   - **Warnings to judge:** loudness > 1 LU off -14 LUFS (published reels sit at -13.9), true peak > -1 dBTP, frozen runs of 0.8–2 s.
   - Inspect `qa-contact-sheet.png` (green safe box: vertical x 90–990, y 220–1520 — check no text outside box) and `qa-boundaries.png` (no flash/jump at joins, no sideways/cropped face).
5. **Full-AI reels extra checks:** engine's 1-fps sheet + tail frames; re-transcribe voice and compare word by word against script; rebuild `audio/mix.wav` after **any** timeline change before finalize (a 0.05 s cue drift slipped through earlier).

## 2. Objective Frame, Mouth & Layout Checks
- **Timings & captions:** Visual sits under the matching spoken words; captions appear in order (never two cues at once), hook words land in the hook seconds, and no cue is shorter than ~0.7 s (the app joins cues under 0.8 s to a neighbour where they fit: `MIN_CUE` in `src/media/captions.js`, `src/media/render.js`).
- **Mouth check in every face scene:** Nothing ever covers his eyes or lips (7 Oct 2026: captions sat on his mouth in punched-in shots). Measure the mouth `y` with MediaPipe in every face scene, punch-ins included — **pass requires mouth ≥ 100 px above the caption line**.
- **Caption placement fallback (`CAPTION_LAYOUT_VERSION` 3):** Since 28 Oct, captions go below the face (`src/media/face-caption-zone.js`), else above the head, else into a reserved header band (video shrinks below it). `caption-clearance` stays manual for the last two placements — check frames visually so an above-head caption does not touch his hair (review 158) and a header band looks acceptable.
- **Joined takes within ±5 px:** If two takes are joined, their face position must match within **±5 px**; align the later take before rendering.
- **Screen points:** Open full-size split frames — UI text must be readable on phone, view must sit on the active box/toggle, every line whole (no clipped edges, highlight on spoken words, no ads, no sticky header or frame-1 header flash). Clips not shaped `850×371` get auto-zoomed and cropped — generate page bands with `scripts/creator/page-bands.cjs`.
- **A saved shot in the video (3D shot, his own reel clip, his Paper drawing):** it plays full screen as an AI clip, exactly (same frames, no slowdown or loop; at most one frame held at the end); a different length plays as an ordinary clip and the log says so, so that case is NOT exact. Check the final export, not the manifest: the contact frame matches the saved master's frame in a band with no bar or caption (the export is re-encoded, so an md5 never matches), and its sound, when it has any, lands within 1,600 samples (33 ms) of that frame. A line with his own media, or the opening of a face-first video, can never show one (`src/looks/shot-blocks.js`); if a review finds one "missing" there, the app should have refused it: report a bug. These shots carry the AI labels.
- **Pop-ups, look & privacy:** Every checklist pop-up line ends inside frame; creator's face stays natural (`src/media/look.js`, `src/media/depth.js`); AI-made media keeps `"AI-generated"` labels and intact Veo watermarks; zero private info (chats, notifications, account/plan names, other people).

## 3. Before Trusting a Render & Safe Fixing
- **After app code changes, restart the app** (`scripts\stop.ps1`, then `scripts\start.ps1`): the worker runs old code until restarted. Re-render with `{ force: true }` (+ `local: true` when Operations shows cloud batch unhealthy), otherwise an identical fingerprint reuses the cached render.
- **A/V sync verification:** Match final frames to presenter clip frames in a face scene near start and end (1 frame = 33 ms at 30 fps, 40 ms at 25 fps; report offset with ±1 frame uncertainty — correlation tools over composited finals overstate lag).
- **Sandbox testing:** Use a `VACUUM INTO` copy of `app.db` (`ASM_DATA_DIR`) to test `renderContent` with intermediates kept without touching real data; verify `split.mp4` duration matches video duration. (~4–5 min locally with cached cutout; 13–20 min on Kaggle).
- **Quick edits without full rework:** Open `#/videos/<id>/edit` (`video-editor`), use **Preview this section** for targeted checks, then apply once. Any new version/render revokes prior approvals (`src/content/states.js`).

## 4. Second Opinion: Gemini Pro (Manual, ₹0 with Google AI Pro)
- **Only the final render goes to a second-opinion AI, never raw takes.**
- **Free API warning:** Do NOT build an API integration yet — his Google AI Pro subscription does not include the API, and a **free API tier is limited and may train on uploads** (revisit after ~10 posts).
- Instead, the creator uploads the final render manually at `gemini.google.com` (model: **Pro**) with grounded facts from `captions.txt` and scene timings (Gemini samples ~1 fps, so state explicitly: *"Punch-in zoom: 12 % on every other shot. Captions under 1 s exist; do not call them missing."*) asking with timestamps + confidence (`high`/`medium`/`low`) about: (1) first 3 s hook stop, (2) audio/cut clicks/lip-sync, (3) screen-speech mismatches, (4) slow sections, (5) top 3 retention fixes. Verify every AI claim against transcript, timings, and frames before acting.

## 5. What Only He Can Check & Needs-Review Packet
- Sound clarity, loudness, clicks at joins, uncertain words, whether it feels like him, and whether he would watch it.
- Hand the creator a concise `needs-review` packet pointing to `#/videos/<id>`:
  - Version (`vN`), short `content_hash`, preview/render/SRT/cover paths, and what changed.
  - Automated diagnostics summary (`pass`/`warn`/`fail` counts via `src/qc/check-classes.js` + Critic + `review.mjs`/`visual_qa.py`).
  - Specific timestamps for what only he can judge (`creator.delivery`, `creator.visuals`, `creator.payoff`, plus `creator.avatar_identity` / `creator.voice` when synthetic) and any remaining unknowns. Never tick `creator.*` or `review.humanOnly` on his behalf.
