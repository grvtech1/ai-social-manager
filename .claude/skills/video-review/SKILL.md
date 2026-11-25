---
name: video-review
description: Inspect a rendered @aipop_up video before creator judgment — run automated QC and Critic diagnostics, verify timing, captions, privacy, and honest AI labels, fix objective defects, and prepare a concise needs-review packet. Never approves on the creator's behalf.
---

# Review Rendered Video & Prepare Approval Packet

**Measurements are diagnostics; they never approve (`CLAUDE.md`).** Only the creator watches the final render and acknowledges human-only checks on `#/videos/<id>`.

## 1. Automated Diagnostics First
1. **In-app QC (`src/qc/run.js`, `src/qc/checks.js`):** Automatically evaluates stream duration, loudness (`src/qc/narration.js`), caption clearance above lower lip & bottom UI zone (`src/qc/caption-clearance.js`, `src/qc/ig-safe.js`), hook window (`src/qc/hook.js`), first-frame health (`src/qc/first-frame.js`), repetition (`src/qc/repeat.js`), recording quality (`src/qc/recording.js`), screen privacy confirmation (`src/qc/privacy-confirm.js`), and AI disclosures.
2. **Critic module (`src/critic/index.js`):** Evaluates rendered frames (`src/critic/frames.js`), audio clarity (`src/critic/audio.js`), ASR vs script drift (`src/critic/heard.js`), timestamps (`src/critic/timestamps.js`), B-roll fit (`src/critic/broll.js`), cover legibility (`src/critic/cover.js`), and story coherence (`src/critic/story.js`).
3. **1-fps Visual Sheet & Edge Check (`scripts/creator/review.mjs`):** Run locally when visual inspection of rendered frames vs source footage is needed:
   ```powershell
   node scripts/creator/review.mjs <video-or-render-args>
   ```
   Flagged edge/artifact mismatches, cropped watermarks, or skipped checks count as `needs-review` (never auto-passed).

## 2. Objective Checks Before Hand-Off
- **Audio & voice:** No clipped peaks, clean room-tone joins, background music ducked under voice (`src/media/hf-loudness.js`, `src/media/render.js`).
- **Look & privacy:** Creator's face remains natural (no unrequested smoothing/upscaling; light polish or depth blur matches `src/media/look.js` / `src/media/depth.js`); screen demos have zero unblurred personal handles, emails, chat lists, or tokens.
- **Captions & labels:** Captions sit cleanly below the lower lip (`src/media/face-caption-zone.js`), spell key tech words cleanly, and AI-made media carries accurate `"AI-generated"` labels and intact Veo watermarks.

## 3. Fixing Issues Without Slow Re-Renders
When QC or visual inspection finds timing, caption, hook, sound, cover, or motion issues, open `#/videos/<id>/edit` (`video-editor`) to patch the draft cleanly, use **Preview this section** (range draft) for targeted checks, and apply one new version when ready. Remember: **any new version/render revokes prior approvals** and requires fresh review (`src/content/states.js`).

## 4. Needs-Review Packet Format for the Creator
Hand the creator a concise packet pointing to `#/videos/<id>`:
- **Version & files:** Version number (`vN`), short `content_hash` prefix, render MP4/SRT/cover paths.
- **What changed:** Exact script/cut/caption/visual edits since the previous version.
- **Automated diagnostics:** QC check counts (`pass` / `warn` / `fail` — taste-overridable vs must-fix `src/qc/check-classes.js`) and Critic summary.
- **What only you can judge (`review.humanOnly`):** Remind clearly that camera checks (`creator.delivery`, `creator.visuals`, `creator.payoff`) — plus `creator.avatar_identity` / `creator.voice` when synthetic — require his own watch-through on `#/videos/<id>`.
