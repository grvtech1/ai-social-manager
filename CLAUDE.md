# AI PopUp: project instructions

This is a local YouTube Shorts / Instagram Reels app for the channel @aipop_up (AI + tech, Hinglish).
- The creator is a beginner with a **₹0 budget**.
- The goal is finishing real videos, not building platform features.
- Background on the editing references: `knowledge/reference-analysis.md`. Read it only when it matters; do not re-analyse the videos.

## Run and test
- Start the app: `scripts\start.ps1`. Stop it: `scripts\stop.ps1`. The dashboard is at http://127.0.0.1:8787.
- Run the tests: `npm test` (about 6 min). For a quick check, run single files with `node --test test/<name>.test.js`.
- Renders use the local laptop or a Kaggle T4 (free quota, see `docs/CLOUD.md`).
- To try a render without touching real data, render a copy of the database with `ASM_DATA_DIR` pointing at a scratch folder.

## Hard rules
- **₹0.** No paid APIs, subscriptions, trials or GPU rental. Verify free limits and terms before relying on a free service.
- **Laptop limits.** 8 GB RAM, Intel i5, no NVIDIA GPU. Ask before Docker or large model downloads.
- **Real only.** Real recordings and the real voice. Never call an AI presenter video "ready". AI-made media always carries labels.
- **Privacy.** Never upload private footage to a new external service, or publish, without the creator's yes in chat.
- **Commit format.** `<type>: <description>`.

## Confirmed creator preferences
These are from the creator's own words; add only confirmed ones.
- **Scripts.** Spoken Hinglish. Every line ends on the verb (…hai, …karo, …milega) and is 6–14 words. Cut a point, never the grammar. QC check: `writing.spoken`.
- **Screen content.** Do not show text that just repeats the narration. Show the real thing: screen recordings, numbers, steps.
- **Layout.** Both layouts are used: face full frame for talking, split (face on top, demo below) for screen demos.
- **AI B-roll (2026-10-06).** He wants a realistic AI clip in the lower half, matching what he is saying on that point, with his face on top.
  - It must be LITERAL. He rejected metaphor clips (a switch, a chai stall, dominoes) as "not related".
  - No literal shot means no B-roll: his face with word pop-ups. See the `broll-shots` skill.
  - Clips are made in Veo with a 16:9 prompt (`src/content/veo-prompt.js`) and always tagged "AI-generated".
  - Clips are shown whole, never cropped, because the Pro plan's visible "Veo" watermark must stay. Never remove or crop a generator's watermark.
  - Prompts are full shot briefs: SHOT, TIMING, CAMERA, LIGHT, CONTINUITY, KEEP OUT, SOUND.
    - Write the SHOT line as start → one action → end state, in a relatable Indian setting, and say who is in frame ("only hands").
    - TIMING keeps the action inside the time the point is on screen.
    - CONTINUITY targets the faults seen in the first clips: an extra hand, a duplicated glass, chaotic domino physics.
  - He has Google AI Pro on 2 accounts (about 1,000 Flow credits each per month; a Veo 3.1 Fast clip costs 20).
  - Never used on a demo point; demos show the real screen.
- **Face.** Must never be covered by graphics.
- **Look.** Must be his real face. AI-generated looks did not resemble him.
- **Background (2026-10-06).** His real room (`original`). The studio cut-out made his face blurry, dark and haloed.

## How to make a video (skills and tools)
- Skills in `.claude/skills/`:
  - `aipop-video`: the whole flow
  - `hinglish-script`
  - `take-cleanup`
  - `screen-demo-prep`
  - `broll-shots`
  - `video-review`
- Tools in `scripts/creator/`:
  - `transcribe.mjs`: Whisper large-v3 on Kaggle
  - `words.mjs`: romanised transcript on the cut clock
  - `cut-take.mjs`
  - `review.mjs`: face sharpness vs source, 1-fps sheet, captions
  - `app-api.mjs`
- Nothing reaches him before `video-review` passes.

## Editing defaults
Implemented in `src/media/`.
- **Pop-ups.** Word-timed (`beats.js`), placed above the head as measured from the matte (`silhouette.js`).
- **Opening title.** Set behind the head for at most 5 s, so the last line must stay readable.
- **Punch-in zooms.** On new points and jump cuts (`split.js` `punchBoundaries`), never more often than every 1.4 s.
- **Screen recordings.** Auto-zoom on taps (`autozoom.js`), with a blurred fill instead of bars.
- **Black bars.** A phone-as-webcam recording is auto-cropped (`active-area.js`); advise recording in the phone camera app instead.
- **Sound.** A soft pop on each pop-up, a whoosh on cards and split points, music ducked when used.

## Recording advice for the creator
- Use the phone's own camera app: portrait, 1080p, 30 fps.
- Light from the front.
- Send the file as a document, not as a WhatsApp video.
- Demos: screen-record slowly and pause after each tap.
