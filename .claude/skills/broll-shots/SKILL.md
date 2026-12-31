---
name: broll-shots
description: Plan visual cutaways and half-screen visuals for talking points — apply the 1-second silent literal test, choose Motion Effects / real web cards / Pexels stock / Flow Veo 3.1 16:9 or Kaggle LTX-2.x clips, preserve watermarks and honest AI disclosures. Use before adding visuals under or beside the presenter's face.
---

# Plan Visuals & Literal B-Roll Shots

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

He rejected early unrelated AI clips (*toggle switch*, *chai stall*, *dominoes*): viewers have ~1 second to link picture to spoken sentence.

> **Silent 1-second test for every point:** *If the sound were off, would the viewer say "that's exactly what he's talking about"?*

If the answer is no — or would rely on a visual metaphor — use **no B-roll**: stay full-frame on the creator's face (`face` layout) with clean captions and subtle word pop-ups (`src/moves/`). Never put AI/B-roll on a demo point (show real screen), never on the hook or CTA (his face connects), and use B-roll on **at most half** of the points.

## 1. Visual Order of Preference
1. **Real screen recording (`screen-demo-prep`):** Real app/product walkthrough or chat reply on his device.
2. **Real moment he films himself:** His phone, notebook, or desk.
3. **Concept / number / checklist / code → Motion Effects (`src/moves/`):** Zero-cost crisp animated vector cards (`checklist`, `count-up`, `count-up-3d`, `apple-toggles`, `code-card`, `step-card`, `info-card`, `kinetic-word`, etc. in `src/moves/lib/`) scheduled in `#/videos/<id>/edit?step=effects`.
4. **Live web page / docs / changelog → `scripts/creator/page-bands.cjs`:** Highlighted web sections captured cleanly at card aspect (`isFramedFor`).
5. **Creator/company official demo (for AI model/product reels):** Short credited official product demo or his real screen — never an AI illustration pretending to be the product, self-made audio only.
6. **Free stock clip (Pexels, literal action):** Picture only; credit `"Footage: Pexels"` in caption.
7. **Literal AI clip (last resort):** (on the Make screen the AI clip look is refused on a line that shows his own media or opens a face-first video: `src/looks/shot-blocks.js`; choose another look there)
   - **Flow / Veo 3.1** (~20 credits/clip, ~100 clips/month across his 2 existing Google AI Pro accounts)
   - OR local/app **LTX-2.x via WanGP** on free Kaggle T4 (Community Licence free under `$10M` annual revenue — ask once before any Kaggle run).

## 2. Writing Literal Veo 3.1 / Flow Prompts
- **Set `scene.aiPrompt` to the `SHOT:` line only:** `src/content/veo-prompt.js` automatically appends `TIMING`, `CAMERA`, `LIGHT`, `CONTINUITY`, `KEEP OUT`, and `SOUND`.
- **16:9 literal action (`1280×720`):** Describe exact observable action from start to end in an everyday Indian desk/environment (`"only hands"` if people appear). Zero readable fake app screens/UI, zero text, zero brand/trademark logos (`"dominoes"` is bad; showing real phone chat or static desk action is good).
- **Preserve Veo watermark & disclosure (`CLAUDE.md`):** Show Pro/Veo clips whole (never crop or remove the visible Veo mark). Tag imported AI clips as `ai_video` (`public/js/views/studio-shots.js`) — the app adds on-screen `"AI-generated"` labels and sets `syntheticVideo` flags on both platforms (`src/qc/checks.js`; removing all AI clips turns the flags off again).
- **Inspect before approving:** Creator checks with sound; inspect a 1-fps contact sheet yourself (no extra fingers/hands, no duplicating objects, action lands within the point's exact seconds).

## 3. Split Framing & Multi-Clip Assembly
- Follow per-video split layout (`faceTop` vs `clipTop` set on video / Setup), keeping headings clear of Instagram/YouTube's bottom-quarter overlay zone and captions below the creator's lower lip (`src/media/face-caption-zone.js`, `src/media/silhouette.js`).
- Assemble multi-clip sequences in `#/videos/<id>/tools?tab=shots` (`src/content/shot-project.js`, `src/media/assemble.js`).
