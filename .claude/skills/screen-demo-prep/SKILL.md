---
name: screen-demo-prep
description: Prepare phone or laptop screen recordings cleanly for tutorial points — configure in-app OCR privacy blur and idle speedup, check sensitive UI manually, frame cleanly without black bars, and attach demos to the right scenes. Use when a screen recording arrives or a demo point needs real UI proof.
---

# Prepare Screen Recordings for Demo Points

Every tutorial or proof point shows the real interface cleanly — never fake slides repeating narration, and never unblurred accounts, keys, chats, emails, or notifications (`CLAUDE.md` & `src/qc/privacy-confirm.js`).

## 1. Automatic In-App Pipeline (First Choice)
The app processes screen recordings directly (`src/media/screen-privacy.js`, `src/media/screen-analyze.js`, `src/media/screen-render.js`, `src/media/autozoom.js`, `src/media/cursor-track.js`, `src/media/screen-stabilize.js`):
1. Verify preferences in **Settings → Voice & video → Recordings** (`#/settings/voice?tab=recordings`):
   - `production.screenTutorial.privacyBlur` — OCR text blur for personal identifiers (`src/media/screen-ocr.js`).
   - `production.screenTutorial.alwaysBlur` — extra custom terms (handle, phone number, email, domain).
   - `production.screenTutorial.idleSpeedUp` + `idleMaxSpeed` — tightens static pauses automatically (`src/media/screen-activity.js`).
   - `production.screenTutorial.stabilize` + `followCursor` — smooths jitter and zooms taps cleanly.
2. Upload the original screen clip to the video on `#/videos/<id>` (**Takes** / **Other tools → Recordings**) and let the pipeline generate blurred/cropped derivatives with blurred backdrop fill (`src/media/active-area.js`, no black bars).
3. Inspect the pending screen preview card (`public/js/views/screen-panel.js`) to add custom time ranges, crop boxes, or blur boxes where OCR missed a corner.
4. **Human Privacy Sign-Off:** The creator must personally watch the processed clip and tick the manual privacy check on the video page before QC lets approval unlock.

## 2. Live Webpage Cards Without Raw Screen Recording
For quoting docs, changelogs, dashboards, or pricing pages cleanly in the split clip half without recording a cluttered browser window, generate crisp animated page cards via `scripts/creator/page-bands.cjs` (`src/media/page-capture.js`, `src/media/page-motion.js`) and set `isFramedFor` so the render displays them full-bleed inside the card viewport.

## 3. Demo Placement Rules
- **Show don't duplicate:** Match the exact demo clip segment to the scene's spoken action (`src/content/shot-plan.js` / `#/videos/<id>/tools?tab=shots`).
- **Layout safety:** Use `split` (clip + face) for quick context or `cutaway` (full-screen visual) whenever small UI text would become illegible on a phone screen. Keep important buttons clear of the bottom-quarter platform UI overlay.
- **No AI B-roll on demos:** Never swap a real product walkthrough with Veo/AI synthetic video.
