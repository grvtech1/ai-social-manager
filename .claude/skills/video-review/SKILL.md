---
name: video-review
description: Review a rendered @aipop_up video before the creator sees it — face sharpness against the source, every point's visual and caption timing at 1 fps, readable screen recordings, privacy, labels — and fix what fails. Use after every render and before sending any preview.
---

# Review before he sees it

Twice he got a video with obvious faults: a face blurred by the studio cut-out, and clips playing at 2x in the wrong place. Each time the timing alone looked "fine". Nothing goes to him until this passes.

## 1. Automatic checks (2 min)
```
node scripts/creator/review.mjs --video <render>/final.mp4 --source <cut take>.mp4 --out <work>/review
```
- `faceDetail.verdict` must be `ok` (the face keeps ≥ 70 % of the recording's fine detail).
  - On FAIL: check the background (use `original`), any zoom or upscaling, and haze or denoise.
- `sheet.jpg`: 1 frame a second.
- `recording-vs-render.png`: side by side at full size. Look at it.
- `captions.txt`: every cue with its time.

## 2. Look at the sheet, point by point
- For each point, the right visual sits under the words it belongs to: compare the scene timings with the caption cues.
- Captions:
  - in order, never two cues at once
  - the hook's words inside the hook's seconds
  - no cue shorter than about 0.7 s
- Demo points: open full-size frames. The UI text must be readable, and the view must sit on the action.
- Nothing ever covers his eyes. Pop-ups sit above his head; the hook title is in the top box.
- No private content: chat history, notifications, account or plan names, other people.

## 3. Render in a sandbox when changing code or trying a look
- A sandbox copy (`VACUUM INTO` of `app.db`) keeps the real data untouched. Render with `renderContent`, with the intermediate files kept.
- Inspect `split.mp4`: its duration must equal the video's.
- About 4–5 min on the laptop (the cut-out is cached). The real app renders on Kaggle (13–20 min).

## 4. What only he can check (say so every time)
- Sound: clarity, loudness, clicks at the joins, words you were unsure of.
- Whether it feels like him and whether he would watch it.

## Report to him (short Hinglish)
What changed; what you checked (with the numbers); what he must check by ear; the preview path.
