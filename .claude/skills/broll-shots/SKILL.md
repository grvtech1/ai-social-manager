---
name: broll-shots
description: Plan visual cutaways and half-screen visuals for talking points — choose between Motion Effects, real web page cards, stock clips, or literal Veo 3.1 / Flow AI clips with proper labels and layout safety. Use before adding visuals under or beside the presenter's face.
---

# Plan Visuals & Literal B-Roll Shots

Every visual supports the exact words being spoken right then. Abstract filler clips distract viewers; when no concrete visual helps, stay full-frame on the creator's face (`face` layout) with clean captions and optional Motion Effects (`src/moves/`).

## 1. Choose the Right Visual Type per Scene
1. **Product demo / app walkthrough → Real screen (`screen-demo-prep`):** Never replace a real product UI with AI video.
2. **Concept, number, checklist, toggle, code, comparison → Motion Effects (`src/moves/`):** Crisp animated vector cards rendered locally at zero cost and zero watermark (`checklist`, `count-up`, `count-up-3d`, `apple-toggles`, `code-card`, `step-card`, `info-card`, `kinetic-word`, etc. in `src/moves/lib/`), scheduled in **Editor → Effects** (`#/videos/<id>/edit?step=effects`).
3. **Web article, announcement, pricing page → Live Page Card (`scripts/creator/page-bands.cjs`):** Captures real highlighted web sections formatted to card dimensions (`isFramedFor`).
4. **Physical action / real-world illustration → Literal Veo 3.1 16:9 or Stock (`src/content/veo-prompt.js`, `src/media/stock.js`):** Only when the concrete object/action matches the narration literally (`"phone charging cable unplugging"`, `"paper calendar flipping"`, `"server rack warning light blinking"`).

## 2. Writing Literal Veo 3.1 / Flow Prompts
When using the creator's Google AI Pro Flow entitlement ( ask first if generating external runs / Kaggle `ltx`/`h3` clips):
- **Aspect & composition:** `16:9` horizontal composition (`1280x720`) designed cleanly for split layout (clip half + creator face half). Keep core action in the center-upper two-thirds so bottom/top edges stay safe.
- **One literal beat (4–6 s):** Concrete subject, lighting, camera stability (`medium static shot`), muted realistic desk/environment, zero embedded fake text/UI gibberish, zero real/famous people or trademark logos.
- **Honest labeling & watermark integrity (`CLAUDE.md`):** Keep Veo's visible watermark completely intact (never crop or paint over it). Tag imported assets as `ai_video` (`public/js/views/studio-shots.js`) so on-screen `"AI-generated"` badge and platform disclosure flags stay accurate (`src/qc/checks.js`).

## 3. Split Framing & Multi-Clip Assembly
- Per video, split layout positions (`face` on top vs `clip` on top) follow `Setup` default / per-video override — keep headlines clear of Instagram/YouTube's bottom-quarter overlay zone and captions below the creator's lower lip (`src/media/face-caption-zone.js`, `src/media/silhouette.js`).
- Assemble custom multi-shot sequences cleanly in **Other tools → Recordings / Shots** (`#/videos/<id>/tools?tab=shots`, `src/content/shot-project.js`, `src/media/assemble.js`).
