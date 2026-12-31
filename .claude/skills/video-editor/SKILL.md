---
name: video-editor
description: Edit a video in the app — the Edit screen of the new screens (#/edit/<id>, default) and the 7-step AI Video Editor of the older look (#/videos/<id>/edit): timeline editing, word-boundary trim, per-cue caption timing & preview, voice candidate audition, Suggest edits (beta) AI proposals & Changes undo/restore log, 16 Motion Effects, and multi-clip Shots assembly.
---

# Interactive AI Video Editor Guide

## Where each screen is

The app opens on the **new screens** (`?ui=3`). Addresses of one video: `#/record/<id>`, `#/takes/<id>`, `#/script/<id>`, `#/make/<id>`, `#/edit/<id>`, `#/captions/<id>`, `#/review/<id>` (Check: he ticks and approves), `#/post/<id>`. The list of videos is `#/videos`; `#/videos/<id>` opens only that list. The **older look** (`?ui=2`, or **Open this video in the older look** under a screen of a video; **New screens** goes back) holds `#/videos/<id>`, its `/edit` and its `/tools`.

## The Edit screen (new screens, `#/edit/<id>`)

- **Cut:** red = cut; a click on a word keeps or cuts it. **Clean up my recording**, **Undo clean up**, **Undo**, **Redo**.
- **Try another opening:** **Hear it** plays a choice and changes nothing; **Use this opening** takes it.
- **Effects** here are the footage effects (`src/footage-fx/`), not the 16 moves of the older look below.
- **Next: Check** makes the video. It asks first when that takes back an OK or when auto publishing could post it (yes: **Save and make the video**, or **Make the video** when nothing changed). **Reset the edit** drops the edit; the recording and the saved video stay.

## The 7-step editor (older look)

Open it from any rendered video via **Edit video** (`#/videos/<id>/edit`, or deep-linked to a step with `?step=<key>`). Every edit saves immediately to the revision-checked **editor draft** (`src/content/edit-drafts.js`, `src/content/edit-project.js`) **without queuing any render** until you explicitly click **Apply** (`editor-workspace.js`).

## 1. The 7 Steps (`public/js/views/editor-workspace-step.js`)
1. **Cut (`?step=cut`):**
   - **Pauses slider** (over your face `x0.6–x1.4`, over B-roll `x0.6–x1.4`) when a `takePlan` exists (`pauses.set`; Settings link goes to `#/settings/voice?tab=sound` in v2, `#/setup` in v1).
   - **Edit Room (`public/js/views/studio-editroom.js`):** 3-pane storyboard + 9:16 preview player + scene inspector + multi-track interactive timeline (`Voice`, `Captions`, `Music`, `Visuals`, `Events`) with active playback highlighting, reference source waveform (`src/media/waveform-peaks.js`), scene drag-reorder (`point.move`), split (`point.split`), duplicate/remove, line keep/leave decisions (`line.decision`), **Word-Trim** (`trim.atWord`), canvas overlay handles (`studio-editroom-canvas.js`), and version history restore.
2. **Captions (`?step=captions`):**
   - Switch **Layout** (`chunk` vs `kinetic-word` / `kinetic-phrase`), **Highlight style** (5 styles), font size, and drag **On-Canvas Position Handle** (`public/js/views/editor-canvas-overlay.js`).
   - Tune individual caption cues (`±0.1 s` nudges and text edits via `caption.override`), using the per-cue **Play** button (`data-cue-seek`) to jump the preview video directly to that cue's start time before applying.
3. **Hook (`?step=hook`):** Pick or switch opening 3-second hook variants (`public/js/views/studio-hooks.js`, `src/content/hook-choice.js`). Picking a different hook makes a new version (an approval is revoked) and records it as his choice with the scene that answers it (`hookChoice`, `src/content/hook-answer.js`); picking the hook already in use does nothing (no version, no record). An edit that removes the answering scene flags the choice `payoff_deleted` and leaves the hook as he set it. Undo of an AI hook pick counts as his pick.
4. **Sounds (`?step=sounds`):**
   - Configure background music track, mute toggle, level (dB), fade-in/out (`0–5 s`), auto-ducking, and SFX on cuts (`public/js/views/studio-editroom.js` / `editor-workspace-step.js`; Settings link goes to `#/settings/voice?tab=sound` in v2, `#/setup` in v1).
   - **Voice Audition (`src/content/voice-candidates.js`, `src/content/voice-pick.js`):** Play and compare candidate TTS takes per narration unit and click **Use this** (`voice.pick`).
5. **Cover (`?step=cover`):** Generate or pick portrait-cropped cover frames (`public/js/views/studio-covers.js`, `src/media/covers.js`, `src/media/cover-choice.js`).
6. **Export (`?step=export`):** Export the final approved upload folder and generate platform aspect variants / before-after delivery previews (`src/content/delivery.js`, `src/content/editor-delivery.js`).
7. **Effects (`?step=effects`):** Add/edit timed **Motion Effects** (`src/moves/index.js`, `src/media/editor-motion.js`) across **16 built-in vector/canvas move modules** (`src/moves/lib/`: `progress-chip`, `checklist`, `step-card`, `count-up`, `workflow-card`, `chapter-dots`, `comment-cta`, `info-card`, `type-reveal`, `code-card`, `dot-grid`, `kinetic-word`, `count-up-3d`, `apple-toggles`, `countdown-flip`, `huge-strike`), synced to spoken word anchors.

## 2. Fast Keyboard Ergonomics & Range Preview
- **Workspace shortcuts (when not typing in a field):**
  - `Space` — Play / Pause active preview video
  - `[` / `]` — Step backward / forward `0.25 s` (`Shift+[` / `Shift+]` = `1 s`)
  - `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) — Undo / Redo inside the Cut room
- **Applying deliberately:** Clicking **Apply** is intentionally mouse/explicit-button only (never bound to a keyboard shortcut so key repeat cannot create a version or skip guarded confirmation).
- **Preview a section (`src/content/editor-range-preview.js`):** Use the right-hand preview pane (`From` / `To` scene selectors) to render only a small scene slice before committing a full Apply.

## 3. Suggest Edits (beta) & Changes Log (`R5`)
- Turn **Suggest edits (beta)** on in **Settings → AI** (`#/settings/ai`, requires `AI Edit` set to **Free** or **Local**; persisted as `settings.aiEdit.proposals`).
- Inside `#/videos/<id>/edit`, ask for structured edit proposals (`src/content/edit-propose/job.js`, `public/js/views/editor-suggest.js`), tick only the exact changes you want (`tick to apply`), or undo/restore any AI/manual step via the **Changes** drawer (`public/js/views/editor-changes.js`, `src/content/edit-history.js`).
- Guarded states (`approved`, `scheduled`) require double-click confirmation on **Apply** because applying creates a new unapproved version cleanly.

## 4. Multi-Clip Shots Assembly (`#/videos/<id>/tools?tab=shots`)
Use **Recordings / Shots** (`public/js/views/studio-shots.js`, `src/content/shot-project.js`, `src/web/api-shot-project.js`) to bind uploaded real footage or labelled Veo Flow MP4s per scene/shot, trim `sourceIn`, split shots, and queue a local needs-review assembly.
