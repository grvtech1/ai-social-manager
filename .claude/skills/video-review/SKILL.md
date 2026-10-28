---
name: video-review
description: Review a rendered @aipop_up video before the creator judges it — diagnostics against the real source, every point's visual and caption timing, readable screen recordings, privacy, labels — fix what is clearly broken, and hand him a short needs-review preview packet. Use after every render and before sending any preview.
---

# Review before he judges it

Policy (what numbers can and cannot decide, previews, approval) is in `CLAUDE.md` → "Current policy". Twice he got a video with obvious faults (a face blurred by a studio cut-out; clips at 2x in the wrong place), so fix what is clearly broken before he looks. What only he can judge goes to him as a marked needs-review preview, never as "ready".

## 1. Automatic diagnostics (2 min)
```
node scripts/creator/review.mjs --video <render>/final.mp4 --source <real take or reference segment>.mp4 --out <work>/review
```
- `wholeFaceEdgeEnergy.alarm` true (render under 70 % of the source's edge energy) = look for the cause: background composite, zoom/upscale, haze or denoise.
  - No alarm proves nothing about the mouth: the proxy averages the whole face at different moments, and grain or sharpening raise it.
  - `--source` must be the **real recording**, never another render or the pipeline's own input.
- Avatar route: the mouth/teeth crops, playback and the preview packet in the `ai-twin-video` skill.
- Keep a review record next to the export: hash, stage lineage, crops, what is unresolved.
- `sheet.jpg`: 1 frame a second (it misses anything shorter, such as fast mouth defects).
- `recording-vs-render.png`: side by side at full size. Look at it.
- `captions.txt`: every cue with its time.

## 1b. Technical gate (every route, 1 min, no install)
```
python C:\Users\Gaurav\.claude\skills\master-video-studio\scripts\visual_qa.py <final.mp4> --work <work>\qa --target-lufs -14 [--cuts <cuts.txt>]
```
- **Fails** (fix before he sees it):
  - A/V duration drift > 0.1 s;
  - a black run inside the video;
  - a frozen picture ≥ 2 s (a still with no motion, or a bad join);
  - a missing audio or video stream.
- **Warnings to judge:**
  - loudness more than 1 LU off -14 LUFS (his published reels sit at -13.9);
  - true peak above -1 dBTP;
  - frozen runs of 0.8–2 s.
- **Look at `qa-contact-sheet.png`** (green box = platform safe zone, vertical x 90–990, y 220–1520) and at
  `qa-boundaries.png` (the frame before and after every cut). Look for:
  - text outside the box;
  - a flash or jump at a join;
  - a sideways or cropped face.
- Full-AI reels also need:
  - the engine's 1-fps sheet plus the tail frames;
  - the voice re-transcribed and compared with the script, word by word;
  - the voice timeline: after any timeline change, rebuild `audio/mix.wav` before finalize (a 0.05 s cue drift
    slipped through on RAG v4).

## 2. Look at the sheet, point by point
- For each point, the right visual sits under the words it belongs to: compare the scene timings with the caption cues.
- Captions:
  - in order, never two cues at once
  - the hook's words inside the hook's seconds
  - no cue shorter than about 0.7 s
- Demo points: open full-size frames. The UI text must be readable, and the view must sit on the action.
- Nothing ever covers his eyes. Pop-ups sit above his head; the hook title is in the top box.
- Nothing ever covers his lips (7 Oct 2026: captions sat on his mouth in punched-in shots).
  - Measure the mouth y with MediaPipe in every face scene, punch-ins included.
  - Pass: the mouth is at least 100 px above the caption line.
  - Since 28 Oct (`captions.js`, `CAPTION_LAYOUT_VERSION` 3) captions go below the face, else above the head, else
    into a reserved header band (the video shrinks under it). The QC item `caption-clearance` is manual for the last
    two placements. Check on the frames that:
    - an above-head caption does not sit on his hair (review 158 saw it touching);
    - a header layout looks acceptable to him.
  - If two takes are joined, their face position must match within ±5 px; align the later take before rendering.
- Screen points: open a full-size split frame for each.
  - Every line is whole, no word cut at the sides, the highlight is on the words he says.
  - No ads, no sticky header, no flash of a header on the first frame.
  - A clip made in any shape other than the card's (850×371) gets auto-zoomed and cut; make page bands with `page-bands.cjs`.
- Pop-ups: every checklist line ends inside the frame (it once ran off as "Har action check k").
- No private content: chat history, notifications, account or plan names, other people.

## 2b. Before you trust a render
- **After changing app code, restart the app** (`scripts\stop.ps1`, then `scripts\start.ps1`): the worker runs old code until then.
  - Render with `{ force: true }` (plus `local: true` when Operations shows the cloud batch is not healthy), or an identical fingerprint reuses the old render.
  - The render log tells which code ran (e.g. "zooms in" on a framed band means old code).
- **A/V sync:** match final frames to the presenter clip's frames in a face scene, at the start and near the end.
  - Frame matching resolves one frame (33 ms at 30 fps, 40 ms at 25 fps). Report the offset in frames, with that uncertainty.
  - Correlation tools run on the composited final overstate lag.

## 3. Render in a sandbox when changing code or trying a look
- A sandbox copy (`VACUUM INTO` of `app.db`) keeps the real data untouched. Render with `renderContent`, with the intermediate files kept.
- Inspect `split.mp4`: its duration must equal the video's.
- About 4–5 min on the laptop (the cut-out is cached). The real app renders on Kaggle (13–20 min).

## 4. Second opinion: Gemini Pro (manual, ₹0 with his Google AI Pro)
- The first two reviews were useful. Gemini found three real faults (the wrong settings screen, a 13 s frozen screen, eyes off the lens).
- They also had false alarms. Gemini samples about 1 fps, so it called captions shorter than 1 s "missing" and called a 7 % punch-in "no zoom".
- Give it the facts so it judges instead of guessing.
- Only the final render goes, never raw takes.
- He uploads it at gemini.google.com (model: Pro) with this prompt. Fill in the transcript and the scenes from `captions.txt` and the render timings:
```
You are a senior YouTube Shorts / Instagram Reels editor for Indian Hinglish tech content.
Watch this <N>-second video with the audio. Facts you can rely on:
- What he says, with times: <captions.txt>
- Parts: <scene: start–end, layout, what plays below>
- Punch-in zoom: 12 % on every other shot. Captions under 1 s exist; do not call them missing.
Answer with timestamps and say how sure you are (high / medium / low):
1. First 3 seconds: would a scroller stop? What exactly would stop them?
2. Audio: clarity, echo, clicks or jumps at cuts. Lip-sync.
3. Mismatches between what is on screen and what is said.
4. Where it feels slow; what to cut.
5. The 3 changes that would most raise retention, blunt and specific.
```
- Check every claim against the transcript, timings and frames before acting on it. Tell him which claims were right and which were false alarms.
- Do not build an API integration yet. His AI Pro does not include the API, and the free API tier is limited and may train on uploads. Revisit after about 10 posts.

## 5. What only he can check (say so every time)
- Sound: clarity, loudness, clicks at the joins, words you were unsure of.
- Whether it feels like him and whether he would watch it.
- These are the app's manual checks (`creator.*`). Only he acknowledges them; never tick them for him.

## Preview packet to him (short Hinglish, marked needs-review)
- the preview path
- what changed
- what was measured, as diagnostics
- what only he can judge, with timestamps (the risky line, the mouth moments, words unsure of)
- what is still unknown
