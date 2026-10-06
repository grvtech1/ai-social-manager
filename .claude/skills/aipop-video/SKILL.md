---
name: aipop-video
description: Make one @aipop_up Short/Reel end to end in the local app — topic, Hinglish script, recording brief, take clean-up, B-roll, render, review, export. Use whenever the creator wants a new video made, a recording turned into a video, or asks "what next" on a video in progress.
---

# One AI PopUp video, end to end

The creator is a beginner with a ₹0 budget. He judges by eye on his phone. Finish real videos; do not build features. Hard rules are in `CLAUDE.md`; read it first.

## The flow (target: about 1 hour of his time, under 2 hours of yours)

| # | Step | Skill / tool | His part |
|---|---|---|---|
| 1 | Topic + facts with sources | the app's research and topics | Picks one of 3 |
| 2 | Spoken Hinglish script | `hinglish-script` | Reads it aloud once and flags lines that feel unnatural |
| 3 | Recording brief | below | Records |
| 4 | Take clean-up: first look (Nemotron), transcript (Whisper), cuts, captions | `take-cleanup` | — |
| 5 | Screen recording prep | `screen-demo-prep` | Records the screen |
| 6 | B-roll, only where literal | `broll-shots` | Makes clips in Flow (optional) |
| 7 | Render, then review before he sees anything | `video-review` | — |
| 8 | Preview, then his approval, then export | the app's Studio → Approve | Watches with sound and says yes |

## Recording brief (send with every script, short Hinglish)

- Phone camera app: portrait, 1080p, 30 fps.
  - Not Phone Link or a webcam (they produce black bars and a low resolution).
- Light from the front. Plain wall. Nobody in the background (no children: their faces cannot go out).
- Glasses: screen brightness low, so there is no glare.
- One clean take, top to bottom. A mistake: pause 2 s, then repeat the whole line. Do not start with "Hello guys".
- Screen demo: a separate screen recording. Slow, 1 s pause after each tap. No personal chats or notifications visible.
- Send the files as WhatsApp *documents*, or give their paths.

## Defaults that he has confirmed (do not re-ask)

- Background: his real room (`presenter.background: 'original'`). The studio cut-out made his face blurry.
- Layout: face full frame for talking; split (face on top, real screen below) for demos.
- B-roll: only if it literally shows what is being said. Never metaphors. Otherwise his face with word pop-ups.
- Captions: his actual words from the transcript, never the script's.

## Waiting is not working

- Kaggle renders take 13–20 min. Start them and keep going: write the next script, prepare the next brief.
- Never poll in a loop: use a background wait with a 30 s sleep.
- Before a preview reaches him, `video-review` must pass. A blurry face or wrong clip timing is never "for him to check".
