---
name: screen-demo-prep
description: Prepare phone or laptop screen recordings cleanly for tutorial points — configure in-app OCR privacy blur and idle speedup, pre-screen and cut sensitive UI (home screen, chat history, account/plan badges, notifications), frame cleanly without black bars, and attach demos to the right scenes. Use when a screen recording arrives or a demo point needs real UI proof.
---

# Prepare Screen Recordings for Demo Points

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

Every tutorial or proof point shows the real screen (`demo.real` QC) cleanly — never fake slides repeating narration, and never unblurred personal handles, emails, chat history, plans, keys, or notifications (`CLAUDE.md`, `src/qc/privacy-confirm.js`).

## 1. Machine Pre-Screen & Manual 1-fps Watch (Before Cloud Upload)
1. **Watch at 1 fps locally first:** Generate a 1-fps contact sheet and cut clearly private stretches **before any cloud upload**. Always flag and cut:
   - Phone home screen & app icons
   - Chat history list (always cut chat lists whole — automated OCR/Nemotron misses chat titles inside lists)
   - Profile/account screen showing name or paid plan (*"Plus"* contradicts *"free plan mein bhi"*)
   - Notification shade & other switched apps
2. **Cloud privacy pre-screen (`scripts/creator/inspect.mjs`, asks permission once before Kaggle upload):**
   ```powershell
   node scripts/creator/inspect.mjs --out <work>/inspect --screen screen.mp4
   ```
   - Keeps recognized private text in `inspect-<run>.json` only (never printed). Anything unparsed stays `UNKNOWN` / `NEEDS-REVIEW`. Because it samples at 1 fps (~5 min + ~2 s/frame), brief notifications (< 1 s) can slip past — still watch the clip once.
3. **Facts follow real UI:** Verify every toggle/menu named in the script exists in the real app recording; fix the script or cut if the UI differs.

## 2. Automatic In-App Pipeline (First Choice)
The app processes uploaded recordings directly (`src/media/screen-privacy.js`, `src/media/screen-analyze.js`, `src/media/screen-render.js`, `src/media/autozoom.js`, `src/media/cursor-track.js`, `src/media/screen-stabilize.js`):
1. Check **Settings → Voice & video → Recordings** (`#/settings/voice?tab=recordings`):
   - `production.screenTutorial.privacyBlur` + `alwaysBlur` — OCR text blur + custom terms (`src/media/screen-ocr.js`).
   - `production.screenTutorial.idleSpeedUp` + `idleMaxSpeed` — compacts static pauses (`src/media/screen-activity.js`).
   - `production.screenTutorial.stabilize` + `followCursor` — smooths camera jitter and width-fills/auto-zooms onto active typed text (`autozoom.js` follows text, not keyboard).
2. Upload to `#/videos/<id>` (**Takes** / **Other tools → Recordings**) to produce blurred/cropped derivatives with blurred backdrop fill (`src/media/active-area.js`, zero black bars).
3. Refine edge cases in `public/js/views/screen-panel.js` (custom time ranges, crop boxes, extra blur boxes), then let the **creator personally watch and tick the manual privacy sign-off** before QC unlocks approval.

## 3. Manual Per-Point Demo Cuts & Live Web Cards
When cutting bespoke clips manually (no audio track needed):
```powershell
ffmpeg -ss <start> -to <end> -i screen.mp4 -an -c:v libx264 -crf 16 -pix_fmt yuv420p -r 30 point3.mp4
```
- **Typing shots:** End once the typed text is complete (shorter clips hold their final readable frame); cut before the keyboard closes and re-opens so the input box does not jump.
- **Scrolling shots:** Keep only the scroll segment landing squarely on the target.
- **Attach via API:** Upload `POST /api/assets?kind=screen_recording&usage_rights=owned&content_id=<id>` and link `POST /api/content/<id>/clips { sceneId, kind: 'recording', assetId }`.
- **Live web cards (`scripts/creator/page-bands.cjs`):** For web announcements, docs, or pricing sections without raw screen recordings, capture full-bleed card clips (`src/media/page-capture.js`, `src/media/page-motion.js`) formatted to card shape (`isFramedFor`).

## 4. Placement & Phone Readability Rules
- **Verify full-size split frames (`video-review`):** UI text must stay legible on a phone (a tall vertical phone screen shrunk uncropped inside a horizontal half-box becomes unreadable — use `split` + `autozoom.js` tap zoom or `cutaway` full-screen view cleanly clear of the bottom-quarter platform overlay).
- **Show don't replace:** Never swap a real product demo point with Veo/AI synthetic B-roll (`broll-shots`).

## 5. Demo Steps on the Make Screen (`?ui=3`, `#/make/<id>`)
A run of consecutive `demo` lines where any line names its own page or recording is one continuous demo (`src/looks/line-evidence.js`). Every step of that run needs its own proof:
- **Mix looks for me** keeps each step that has its proof on **Real screen**: the same asset, marks and clip in/out. Nothing is borrowed from another line. A recording plays as it is: no page is captured for it. The shots around the demo still vary.
- **Capture required** shows on a step with no page or recording of its own. No shot is made for it, **Make the rest** skips it and **Next: Check** is refused. To fix it, attach its page or recording (section 3) or pick another look for that shot.
- A look the creator picks on a real step stays, with a **Source check** note. Watch that the shot still shows what the line says.
- **A Real screen pick can be refused (one block rule, P08):** the render shows his own media first, and his face on the opening point of a face-first video, so a NEW Real screen pick there would never play. It is refused before anything is made, with "Shot 2 already shows your own media, so a captured page cannot go in. Choose another look for it." ("a screen recording" when the step plays his recording; "Shot 1 is the opening, where your face comes first, so ... cannot go in there." on the opening), and **Next: Check** is off with that sentence (`src/looks/shot-blocks.js`). A page or recording that the saved video already shows on that point is not newly blocked. The Make headline counts these lines ("2 need a change") and **Fix shot N** selects the first of them.
- A Studio media scene counts as its own proof while its file is on this PC. Only a *Real screen recording* or *Real screenshot* makes its run a demo; an illustration does not.
- **Needs its screen recording again** = the recording's file is gone from this PC. Add it again on the Script page, or pick another look for that shot. **Next: Check** checks this again just before it writes, so a file removed meanwhile is caught too.
- **Reload** (409) = the page shows an older version of the script. Reload Make before Mix, Make it again or Next: Check; nothing was written.
