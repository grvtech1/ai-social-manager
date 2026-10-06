---
name: take-cleanup
description: Turn the creator's raw camera takes into a clean take with exact captions — transcribe Hinglish with Whisper large-v3 on Kaggle, pick the best take, cut "hello guys"/retakes/wrong lines/stumbles, and save the romanised transcript so the app's captions match what he said. Use whenever a new recording arrives.
---

# Take clean-up: what he said, cut clean, captioned exactly

The PC's Whisper (base) cannot follow Hinglish: it heard "aftn mlega", and the captions drifted by 30 s. Always use the large model on Kaggle (free T4, about 30 GPU h a week).

## 0. Machine first look (Nemotron on Kaggle, private, about 12 min, start it at once)
```
node scripts/creator/inspect.mjs --out <work>/inspect --take take1.mp4 --take take2.mp4 --screen screen.mp4
```
- Prints, per take, the seconds where **someone else is in frame** and where **the camera is not on him**. Per screen recording, it prints **what each stretch shows**, with private stretches marked (home screen, chat list, profile, notifications) and the private text it saw.
- It is reliable for those things only. It cannot judge eye contact, hands or glare: look yourself.
- It runs in parallel with `transcribe.mjs`. Kaggle allows 2 GPU sessions at once.

## 1. Look before you listen (1 min)
- Run `ffprobe` on every file (duration, rotation) and make a 1-frame-every-2 s contact sheet.
- Flag:
  - other people in frame (children's faces never go out)
  - black bars (Phone Link)
  - hands reaching for the phone at the start or end
  - glare on his glasses
- A voice-only file (e.g. a WhatsApp audio) cannot go under the face video, because the lips would not match. Use it only for an audio-only video.

## 2. Transcribe (5–8 min, runs in the background)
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
- Words you were not sure of (Whisper heard "par", you wrote "bhi"): list them for him to check by ear.

## Batch changes
- Several changes each start a render.
- Pause the worker first (`POST /api/ops/pause {component:'worker', paused:true}`), apply them all, then unpause: one Kaggle run, not five.
