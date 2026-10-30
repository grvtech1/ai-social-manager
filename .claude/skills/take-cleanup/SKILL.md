---
name: take-cleanup
description: Turn the creator's raw camera takes into a clean take with exact captions — transcribe Hinglish with Whisper large-v3 on Kaggle, pick the best take, cut "hello guys"/retakes/wrong lines/stumbles, and save the romanised transcript so the app's captions match what he said. Use whenever a new recording arrives.
---

# Take clean-up: what he said, cut clean, captioned exactly

The PC's Whisper (base) cannot follow Hinglish: it heard "aftn mlega", and the captions drifted by 30 s. Always use the large model on Kaggle (free T4, about 30 GPU h a week). P1 Hindi forced aligner (30 Oct) is now available during transcription to lock Hinglish timing to every word (setting: `production.captions.alignedTimes`, using `indicwav2vec-hindi-weights` from grvpal1 notebook).

## 0. Local look first, then the cloud first look (needs his go)
- First do step 1 locally (ffprobe, contact sheet). Trim anything that should never leave the laptop (children, private screens) before any upload.
- Then, with his go for this upload (frames as a private Kaggle dataset; dataset and notebook deleted and checked afterwards; about 12 min of free GPU):
```
node scripts/creator/inspect.mjs --out <work>/inspect --take take1.mp4 --take take2.mp4 --screen screen.mp4
```
- **Per file, one verdict:**
  - FLAGGED: someone else in frame, the camera off him, or a private screen, with the seconds
  - NEEDS-REVIEW: unanswered or unparsed seconds, missing frames, or a result from another run
  - NO-FLAGS-IN-SAMPLED-FRAMES: never "safe". Only 1 frame a second was checked, so watch the take once at normal speed.
- The private text it read is kept in `inspect-<run>.json`, not printed.
- It is reliable for those things only. It cannot judge eye contact, hands or glare: look yourself.
- It can run in parallel with `transcribe.mjs` (Kaggle allows 2 GPU sessions).

## 1. Look before you listen (1 min)
- Run `ffprobe` on every file (duration, rotation) and make a 1-frame-every-2 s contact sheet.
- Flag:
  - other people in frame (children's faces never go out)
  - black bars (Phone Link)
  - hands reaching for the phone at the start or end
  - glare on his glasses
- A voice-only file (e.g. a WhatsApp audio) cannot go under the face video, because the lips would not match. Use it only for an audio-only video.

## 2. Transcribe (5–8 min, background; uploads the audio, so it needs his go)
- The audio goes up as a private dataset. The dataset and the notebook (its output holds the transcript) are deleted and checked: `cleanup-<run>.json`. A pending cleanup is reported, never hidden.
```
node scripts/creator/transcribe.mjs --out <work>/asr take1.mp4 take2.mp4
node scripts/creator/words.mjs --whisper <work>/asr/take2.json --list
```
- The list shows each word with its number, its times and the long gaps. The gaps are the cut points.
- Whisper writes Hindi script; you read it and romanise it.

## 3. Choose the take and the cuts
- Pick the take closest to the script, with nobody in the background and the cleanest start.
- Cut:
  - "Hello guys" and any greeting
  - repeated words ("usmein usmein", "main… main")
  - lines that are wrong about the product (check the real screen recording)
  - the reach for the phone at the end
- Keep what he added in his own words if it is correct ("Main India se hoon"). It is his voice.
- Put every join inside a pause, with at least 0.4 s of quiet on the two sides together. The app then cuts there too and punches in, which hides the join.
  - Find quiet ranges with the loudness of the sound (FFmpeg `silencedetect` misses room noise), not with Whisper's word times: Whisper stretches words over pauses.
```
node scripts/creator/cut-take.mjs --src take2.mp4 --keep 4.0-25.14,29.9-37.12,37.66-58.45 --out take2-cut.mp4
```
- Check a 1-fps sheet of the cut: no hand, no jump in the middle of a word.

## 4. The script becomes what he said
- Set each scene's `narration` to his actual words, romanised. Keep the scene split.
- Validate (`hookCheck`, `unfinishedLines`) and save with `PUT /api/content/<id>/package`.
- Fix on-screen steps that the cut removed. Example: no "Customization ON" step when that line was cut.

## 5. The transcript for the captions
- Write `roman.json`: Whisper word number → romanised word.
  - `"5-6": "ChatGPT"` merges two words.
  - `"69": "BCom student"` splits one into two.
  - Leave out the words you cut and fillers like "ए".
```
node scripts/creator/words.mjs --whisper <work>/asr/take2.json --roman roman.json --keep <same as the cut> --out transcript.json
```
- Upload the cut take: Studio → Record / upload your take, or `POST /api/assets?kind=presenter_video&voice_consent=1&…`.
- Then save the transcript with it: `POST /api/assets/<asset id>/transcript` (body = transcript.json). That starts a render.
  - Add `"method"`: `"asr"` when every word time is Whisper's; `"mixed"` or `"estimated"` when some were spread by hand (mark those words `"est": true`); `"manual"` only after he checked them.
  - Anything but asr/manual keeps the captions check manual.
- Words you were not sure of (Whisper heard "par", you wrote "bhi"): list them for him to check by ear.

## Batch changes
- Several changes each start a render.
- Read the worker state first (`GET /api/ops` → `ops.paused.worker`). Pause it only if it was running (`POST /api/ops/pause {component:'worker', paused:true}`), apply the changes, then restore the earlier state: one run, not five.
