---
name: aipop-video
description: End-to-end guide for making one @aipop_up YouTube Short / Instagram Reel from topic to approval and export — covering Camera route, Full-AI / 3D Reel Engine route (Avatar parked), editor polish, recording brief, QC review, and CLAUDE.md policy gates. Use whenever creating, finishing, or checking "what next" on a video.
---

# Make an @aipop_up Video End to End

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

He judges by eye on his phone. Finish real videos; do not build unrequested platform features. One policy source governs every step: `CLAUDE.md` (budget **₹0**, free Kaggle/local tools only, human-only final approval, originals in `Downloads\Mobile Devices`, `Documents\AI-PopUp-review`, and `Documents\AI-PopUp-twin-kit` never overwritten). See `knowledge/reference-analysis.md` when visual editing references matter.

## 1. Choose the Right Production Route (Ask Only If Unclear)
1. **Camera route (default when recording):** Real face & real voice (`take-cleanup`, `screen-demo-prep`, `video-editor`, `video-review`).
2. **Full-AI / 3D Reel route (headless when recording time is limited):** his cloned voice (IndicF5 on free Kaggle) with drawn/animated visuals and no face, through the shared skill `aipop-reel` (`AI-PopUp-work/skills/aipop-reel`); `full-ai-and-reels` covers the in-app tools and the R3 3D Reel Engine (`#/videos/<id>/tools?tab=fullai`). Zero extra spend: ElevenLabs or any paid engine only when he asks for it. A Kaggle or other cloud run needs his go each time, and the launch step is his. AI voice labels on screen and on both platforms; for that video, Human-only is his switch.
3. **Avatar route (`ai-twin-video`):** **PARKED as of 28 Oct 2026** (HOM Stage 2 rejected; InfiniteTalk costs ~$7–8/video, violating ₹0). Only touch if he explicitly asks for it by name.
- When any route fails, name the exact failing step/line and let the creator choose the next step.

## 2. Check State First Before Acting
- Open **Home** (`#/home`) or **Videos** (`#/videos`), or inspect via `scripts/creator/app-api.mjs`, to verify `item.state`, `next.action`, active `jobs`, and `qc`. Never duplicate a `queued` or `running` job.
- Verify provider/quota settings in `#/settings/ai`, `#/settings/voice`, and `#/settings/system`.

## 3. Core End-to-End Flow
| # | Step | Skill / Tool | Creator's Role |
|---|---|---|---|
| 1 | Topic + sourced facts | `#/ideas` & research sources | Picks topic |
| 2 | Connect-first Hinglish script (`~5 s` payoff, chapters) | `hinglish-script`, `script-check.mjs` | Reads aloud once; flags unnatural lines |
| 3a | Camera: recording brief + AI Edit clean-up | Brief below, `take-cleanup` | Records take(s) |
| 3b | Full-AI reel: voice takes on Kaggle, pick, build, stage, render | `aipop-reel` (in-app tools: `full-ai-and-reels`) | Gives his go, runs the Kaggle launch command, listens to the voice |
| 4 | Screen recordings or live webpage cards | `screen-demo-prep`, `page-bands.cjs` | Records phone/desktop demos |
| 5 | Literal B-roll / Motion Effects (only where helpful) | `broll-shots`, `src/moves/` | Optional Flow clips |
| 5b | Per-line looks on the Make screen (`?ui=3`, `#/make/<id>`): Your face, Text card, Real screen, AI clip, 3D shot, Paper drawing; **Next: Check** writes ONE new version | `full-ai-and-reels` section 6, `screen-demo-prep` section 5 | Picks looks and his own reel clip or drawing; says yes when a new OK is needed |
| 6 | Polish on the Edit screen (`#/edit/<id>`; older look: the 7-step editor) | `video-editor` (drafts, undo/redo, preview range) | Adjusts cuts/captions/effects if wanted |
| 7 | Automated QC, visual QA & objective fixes | `video-review` (incl. technical gate & mouth check) | — |
| 8 | Needs-review preview packet -> manual approval -> export | Check, `#/review/<id>` (`creator.*`) | Watches with sound, ticks checks, approves |
| 9 | Release when approved | `.\scripts\deploy.ps1 -Branch <branch>` | Explicit go |

## 4. Camera Recording Brief & Confirmed Defaults (Do Not Re-Ask)
- **Brief to share (short Hinglish):** Native phone camera app (portrait, 1080p, fixed 30 fps — not Phone Link/webcam); front lighting, plain wall, nobody/children in background; tilt glasses slightly to avoid screen reflections; check clip-on mic plug-in; one top-to-bottom take (on mistake: pause 2 s, repeat whole line; never start with *"Hello guys"*); separate slow screen recording with 1 s pause per tap and zero private chats/notifications; send via WhatsApp *document* or share path.
- **Confirmed defaults:** Real room (`presenter.background: 'original'`, light polish or depth blur — studio cutout is a candidate edit with strict edge checks and original room fallback); face full-frame for talking, split (`faceTop` / `clipTop`) or full-screen cutaway for demos; literal B-roll only; `CAPTION_LAYOUT_VERSION` 3 placement order (below face -> above head -> header band; estimated captions stay manual until confirmed; kinetic one-word captions OFF until approved on a real take); no fixed duration cap (~3–16 s steep drop); voice never sped up or pitch-shifted.
- **Waiting & hand-off discipline:** Cloud runs take minutes to ~1 h (ranges, not promises) — each needs his go first (the full-AI Kaggle launch is his step); then wait in background, never poll in loops. Fix clearly broken technical defects before sending a clearly labeled `needs-review` preview packet; never tick `creator.*` checks (only he does), and never upload creator media externally without explicit permission per bounded operation.
