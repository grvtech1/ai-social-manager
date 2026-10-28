---
name: hinglish-script
description: Write or fix an @aipop_up script in natural spoken Hinglish (Roman script) — lines that end on the verb, an honest hook with an open loop, one idea per point, facts from sources. Use when writing a new script, when the creator says a script sounds AI-made or unfinished, or before he records.
---

# Spoken Hinglish scripts

He said earlier scripts "sound AI generated" and "words are not completed", and on 9 Oct that the content must "not sound AI content at all". The rules below fix that. The app checks them:
- `writing.spoken` (unfinished lines) and `writing.rhythm` (same-length lines): `src/qc/spoken.js`.
- `writing.human` (set formulas): `src/qc/human-writing.js`.
- `hook.formula`: `src/qc/hook.js`.
- For a plain script file, run `node scripts/creator/script-check.mjs <file>` before you hand it over.

## What his 8 Oct takes showed
- **Natural:** the lines he added himself.
  - "Actually, AI ek baar mein limited text padh sakta hai."
  - "Because security concern to hai."
  - "Theek hai?"
  - "To aap us chat ka ek summary maango."
  - "Ye problem sabhi face karte hain, aap bhi karte honge."
- **Where he stumbled or rephrased:** the script's formulas.
  - "Ye bug nahi hai, ye … hai"
  - "Par twist ye hai"
  - "sirf jawab nahi dete, kaam karte hain"
  - a line with a name + a number + a condition
- **Rhythm:** the 7 Oct scripts had every line at 7–13 words (spread 0.11–0.19). His real speech spreads 0.48–1.09: two-word check-ins next to 20-word explanations.
- **Address:** when he talks freely he says **"aap"**, not "tum".

## Line rules
1. **End every sentence on the verb**: "…milta hai", "…likh do", "…dikhaunga". A line ending on a noun sounds cut off.
2. **Vary the length**: a short check-in ("Theek hai?", "Aapko Flash chahiye?"), normal lines of 6–12 words, and one longer explanation per point joined with to, matlab, jaise, kyunki. Aim for a spread of 0.35 or more.
3. **One fact per sentence.** Put names, numbers and conditions on separate lines.
4. **Talk to one person as "aap"** ("aap … karo" is fine). No "dosto", no "hello guys", no channel intro.
5. **His connectors, sparingly**: Actually, Because, But, So, sentences starting with "To". English only for the words he would say in English.
6. **No set formulas**:
   - "X nahi hai, ye Y hai"
   - "sirf X nahi, Y bhi"
   - "twist ye hai" / "sabse badi baat ye hai"
   - colon headings ("Fix simple hai: …", "Pehla check: …"); say "Sabse pehle…", "Doosra…", "Aur teesra…" instead
   - "… ko … kehte hain"; he says "Isko … bolte hain"
   - slogans, "game badal dega", "next level"
7. **Explain with an everyday example**, not a definition: "Matlab AI ek baar mein bas itna hi padh sakta hai."
8. **One honest opinion line** of his ("Main to pehle ek hafta Flash-Lite pe chala ke dekhunga."). Mark it so he confirms or changes it. Never invent his experiences.
9. **No hype**: no "game changer", "secret", "100%". Make claims only from sources (the package's `claims`).

## Structure
**Length:** no cap (his call, 20 Oct: "jo better ho wo karo"). The length follows the content. Every extra line must earn
its place. The steep viewer drop sits at ~3–16 s (155 audit), so the first 15 s matter most.

**Connect first** (24 Oct, after RAG 139: "purpose clear nahi… koi connect nahi kar payega"):
1. The **first line names the viewer's own situation and the problem**, in their words:
   - "ChatGPT ya kisi bhi AI ko PDF deke sawaal poochhte ho? Toh ye galti aapke saath bhi ho sakti hai."
   - "Aap roz jo websites kholte ho, unmein se zyaadatar mein ek khatarnaak chhed nikla."
2. The **payoff lands within ~5 s** ("Aapko kya karna hai, wo teen kaam end mein bataunga"). The promise must be kept,
   and "end mein" only if it really comes at the end.
3. A demo or story comes only after that.

**Hook (≤ 9 s):** situation + problem → payoff → an honest open loop ("Aur ye chhed AI ne dhoondha.").

**Points:**
- One idea each, 1–3 sentences.
- **A visible thread:** 3–4 chapters with on-screen labels (e.g. PHP KYA HAI → CHHED → AI + HAMLE → AAP KYA KARO).
  Each chapter says why it matters to the viewer.
- **A re-hook at each chapter start:** a short surprise or tension line ("Phir AI aaya.", "Par hacker chaar din aage
  the.").
- **Understanding before news:** explain what the thing is, with one everyday analogy (the lock is strong, the wall has
  the hole), before the events.
- A demo point says what the screen shows ("Settings kholo, Personalization mein jao"). Check the real app first:
  menus change, and once a "Customization on" toggle did not exist.

**CTA:** one specific question a viewer answers in a word or a number ("Aap Gemini se sabse zyada kaun-sa kaam
karwate ho?"), and/or the comment keyword for the DM. Don't end every video with the same "comment mein batao" line.

**News / facts:** every fact line has a fetched source with a quote (keep a `sources` table). Re-check fast-moving
stories on the day of recording.
- Example: `Documents\AI-PopUp-review\146-SCRIPT-v3-breach.md` + `146-SCRIPT-v3-NOTES.md` (hooks map, sources,
  screen per section).

## Camera route: mark the exact lines
- Mark with ★ the lines he must say word for word: the hook, every fact line, the closing question.
- He says the other lines in his own words: same meaning, his phrasing. The best-take edit and the WhisperX captions follow what he really says.
- His own phrasing was the most natural part of the 8 Oct takes.
- On the avatar route the whole text is spoken word for word, so every line must pass the checks.
- Example: `Documents\AI-PopUp-review\23-SCRIPTS-v2-apni-awaaz.md`.

## Delivery cues (`delivery.cue`)
- `/` marks a short pause, `//` a long pause, and `*word*` stress. Use one or two stresses per sentence.
- The teleprompter shows the cues. Read the script aloud in your head: if a line needs a breath in the middle, split it.

## Cloned-voice route (IndicF5 full-AI reels; also the parked avatar route)
- Group sentences into connected thoughts of 1–3 sentences: one unit per thought, so the clone does not read sentence
  by sentence.
- **IndicF5 units:**
  - Devanagari text, ≤ 300 UTF-8 bytes each, split only at sentence ends.
  - English words are spelled for speech ("PHP" → "पी एच पी", "2FA" → "टू एफ़ ए", numbers as words).
  - The reference transcript must be all Devanagari (`ref_plus_dev.txt`). F5 sizes each take from UTF-8 bytes, and a
    mixed transcript made every line ~28% too long ("aaa karke rukti hai"). Skill `aipop-reel` has the pipeline.
- Put a real pause where the idea turns, and mark hook scenes. **Never speed up or pitch-shift his voice** (tempo 1.0;
  he rejected it: "meri natural wali nahi").
- Very short questions came out unintelligible ("India ke liye kya?"); a fuller question ("Aur India mein kya scene
  hai?") was clean. So on this route a check-in question has at least 3 words ("Aapko Flash chahiye?", "Samajh aaya
  na?").
- Whether it sounds like him and like a conversation is his judgment: he listens.

## Before handing over
- Validate the package: `validatePackage`, `hookCheck` = pass, `unfinishedLines` = none, `rhythmCheck` = pass, `aiTells(…, { hinglish: true })` = none.
- For a plain script file: `node scripts/creator/script-check.mjs <file>` must print "No findings".
  - **Format:** a `## title` heading + numbered lines ("1. …"). A plain .txt with neither is not checked, yet still
    prints "No findings" (the breach v1 script "passed" this way with 7 real findings).
  - **Known false alarms:** its verb list misses some endings, so it flags "…dunga", "…kar di", "…pakad liye". Write
    "bhejunga", "kar daali", "pakad liye the". Never bend the meaning to please the checker.
- Save it with `PUT /api/content/<id>/package` using `scripts/creator/app-api.mjs`.
- Ask him to read it aloud once. Only he can hear whether it sounds like him.
