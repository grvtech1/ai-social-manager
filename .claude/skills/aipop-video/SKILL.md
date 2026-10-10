---
name: aipop-video
description: Make one @aipop_up Short/Reel end to end in the local app — topic, Hinglish script, camera or avatar route, take clean-up or avatar run, B-roll, render, review, his approval, export. Use whenever the creator wants a new video made, a recording or his avatar turned into a video, or asks "what next" on a video in progress.
---

# One AI PopUp video, end to end

He judges by eye on his phone. Finish real videos; do not build features. Policy (routes, spending, uploads, labels, approval, previews) is in `CLAUDE.md` → "Current policy"; read it first.

## Choose the route (ask only if he has not said)
- **Avatar route** (default while his recording time is short): his reusable synthetic presenter, from the reference kit. Skill `ai-twin-video`. No new recording is needed.
- **Camera route:** he records this script. Skills `take-cleanup`, `screen-demo-prep`.
- Never switch him to recording just because the avatar is hard. Say what failed, name the line, and let him choose.

## The flow

| # | Step | Skill / tool | His part |
|---|---|---|---|
| 1 | Topic + facts with sources | the app's research and topics | Picks one of 3 |
| 2 | Spoken Hinglish script | `hinglish-script` | Reads it aloud once and flags lines that feel unnatural |
| 3a | Camera: recording brief, then take clean-up | below, `take-cleanup` | Records |
| 3b | Avatar: references, voice, lip-sync run, finishing | `ai-twin-video` | Says go for each cloud run |
| 4 | Screen recording or real web pages for demo points | `screen-demo-prep`, `page-bands.cjs` | Records the screen (camera route) |
| 5 | B-roll, only where literal | `broll-shots` | Makes clips in Flow (optional) |
| 6 | Render, then diagnostics and fixes of what is clearly broken | `video-review` | — |
| 7 | Needs-review preview packet, his judgments in Studio, then export | the app's Studio → Approve | Watches with sound, ticks his checks, says yes |

## Recording brief (camera route; send with the script, short Hinglish)
- Phone camera app: portrait, 1080p, 30 fps (fixed frame rate if offered). Not Phone Link or a webcam (black bars, low resolution).
- Light from the front. Plain wall. Nobody in the background (no children: their faces cannot go out).
- Glasses: tilt slightly or lower the screen brightness so no screen shows in the lenses.
- A clip-on mic only helps when it is plugged in: check that it is.
- One clean take, top to bottom. A mistake: pause 2 s, then repeat the whole line. Do not start with "Hello guys".
- Screen demo: a separate screen recording. Slow, 1 s pause after each tap. No personal chats or notifications visible.
- Send the files as WhatsApp *documents*, or give their paths.

## Defaults that he has confirmed (do not re-ask)
- **Background:** his real room (`presenter.background: 'original'`). The studio is a candidate edit: it needs the edge checks, and the original room is the fallback.
- **Layout:** face full frame for talking. Split (face on top, real screen below) for demos, with a full-screen demo cutaway when text is too small.
- **B-roll:** only if it literally shows what is being said. Never metaphors. Otherwise his face with word pop-ups.
- **Captions:** the words actually spoken. Estimated caption timing stays a manual check until he confirms it.

## Waiting is not working
- Cloud renders and runs take minutes to an hour: ranges, not promises. Start them, and keep going on the next script or brief.
- Never poll in a loop; use a background wait.
- What is clearly broken (a blurry face, wrong clip timing) is fixed before he sees anything. What only he can judge (voice, mouth, delivery, payoff) goes to him as a marked needs-review preview with the packet from `video-review`.
