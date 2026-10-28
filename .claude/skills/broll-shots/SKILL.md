---
name: broll-shots
description: Decide whether a talking point gets B-roll and, if it does, write a literal Veo 3.1 shot brief (16:9 for the clip half) that shows exactly what is being said. Use before suggesting AI clips, stock clips or any visual under the creator's face.
---

# B-roll that viewers connect to the words

He rejected the first AI clips (a toggle switch, a chai stall, dominoes): "not related". A viewer has about one second to link a picture to the sentence.

## The test, for each point
> If the sound were off, would the viewer say "that's exactly what he's talking about"?

- **Yes** → B-roll, in this order of preference:
  1. A real screen recording of the thing.
  2. A real moment he can film himself (his phone, his notes, his desk).
  3. A stock clip (Pexels, free) that shows the same action literally (picture only; credit "Footage: Pexels" in the
     caption).
  4. An AI clip of the literal action:
     - made in Flow (Veo, below);
     - or the app's own AI clips: LTX-2.x through WanGP on a free Kaggle T4 (Studio → AI clips). The LTX-2.x
       Community Licence is free below $10 M annual revenue.
- **A reel about an AI model or product:** show only the maker's **official demo** footage (short excerpt, credited)
  or the real product on his screen. Never an illustration that pretends to be the product. Self-made audio only.
- **No, or it would be a metaphor** → no B-roll: his face full frame, with word pop-ups (keyword, number, checklist). That is the default, and it is fine.
- Never on a demo point (the real screen is shown there). Never on the hook or the CTA (his face connects).
- At most about half the points get B-roll; his face carries the video.

## An AI clip brief (made by him in Flow, 20 credits a clip with his Google AI Pro, about 100 clips a month on his 2 accounts)
- Set `scene.aiPrompt` to the SHOT line only. The app adds TIMING, CAMERA, LIGHT, CONTINUITY, KEEP OUT and SOUND (`src/content/veo-prompt.js`).
- **SHOT:** the literal action from start to end, in an Indian everyday setting, with who is in frame ("only hands"). No screens with readable UI (a fake app screen must never pass for real), no text, no brands.
  - Bad: "dominoes falling" for "ek baar likho, har chat mein kaam aayega".
  - Better: no B-roll; or his real phone showing a new ChatGPT chat already answering in his style (a screen recording).
- Pro clips carry a visible "Veo" mark. The app shows AI clips whole, never cropped. Never remove it.
- He checks every clip with sound. You check a 1-fps sheet: no extra hands, no objects that duplicate, and the action lands inside the point's seconds.

## Disclosure
The app labels AI clips on screen and turns on both platforms' AI labels (`syntheticVideo`). Removing all AI clips turns them off again.
