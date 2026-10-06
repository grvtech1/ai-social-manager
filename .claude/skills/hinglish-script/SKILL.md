---
name: hinglish-script
description: Write or fix an @aipop_up script in natural spoken Hinglish (Roman script) — lines that end on the verb, an honest hook with an open loop, one idea per point, facts from sources. Use when writing a new script, when the creator says a script sounds AI-made or unfinished, or before he records.
---

# Spoken Hinglish scripts

He said earlier scripts "sound AI generated" and "words are not completed". The rules below fix that. The app checks them: `writing.spoken` (`src/qc/spoken.js`) and `hook.formula` (`src/qc/hook.js`).

## Line rules
1. **End every sentence on the verb**: "…milta hai", "…likh do", "…dikhaunga". A line ending on a noun sounds cut off.
2. **6–14 words per sentence.** Split a long sentence into short spoken ones; cut a point, never the grammar.
3. **Talk to one person**: "tum". No "dosto", no "hello guys", no channel intro.
4. **English only for the words he would say in English**: ChatGPT, Settings, example, free plan. Everything else in Hindi.
5. **No hype**: no "game changer", "secret", "100%". Make claims only from sources (the package's `claims`).

## Structure (about 45–55 s)
- **Hook (3 sentences, ≤ 9 s):**
  1. The viewer's pain as a question ("Tum bhi … har baar … karte ho?").
  2. The fix in one line.
  3. An honest open loop ("…bhi dikhaunga"). The promise must be kept, and "end mein" only if it really comes at the end.
- **Points:** one idea each, 1–3 sentences.
  - A demo point says what the screen shows ("Settings kholo, Personalization mein jao").
  - Check the real app first: menus change, and once a "Customization on" toggle did not exist.
- **CTA:** a question he answers in the comments ("Tum apne intro mein kya likhoge? Comment mein batao.").

## Delivery cues (`delivery.cue`)
- `/` marks a short pause, `//` a long pause, and `*word*` stress. Use one or two stresses per sentence.
- The teleprompter shows the cues. Read the script aloud in your head: if a line needs a breath in the middle, split it.

## Before handing over
- Validate the package: `validatePackage`, `hookCheck` = pass, `unfinishedLines` = none.
- Save it with `PUT /api/content/<id>/package` using `scripts/creator/app-api.mjs`.
- Ask him to read it aloud once. Only he can hear whether it sounds like him.
