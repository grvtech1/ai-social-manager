---
name: hinglish-script
description: Write or revise an @aipop_up script in natural spoken Hinglish (Roman script) — varied line lengths, closing verbs, "aap" address, delivery.cue pause marks, one idea per scene, and verified source claims. Use when drafting scripts, fixing AI-sounding lines, or validating before recording.
---

# Spoken Hinglish Script Guide (@aipop_up)

> **Screens:** the app opens on the new screens. An address that starts `#/videos/<id>` here works in the older look only (**Open this video in the older look**, under a screen of that video). New addresses: `video-editor`, "Where each screen is".

Write lines that sound like one real Indian tech creator explaining something clearly to a friend — never an essay or translated template (`writing.spoken` & `writing.rhythm` in `src/qc/spoken.js`, `writing.human` in `src/qc/human-writing.js`, `hook.formula` in `src/qc/hook.js`).

## 1. Voice, Address & Line Rules
1. **End every sentence on the verb:** Natural Hindi finishes on the verb (`...milta hai`, `...likh do`, `...dikhaunga`, `...karo`). A line ending on a noun sounds cut off / translated.
2. **Vary sentence length (cadence):** Alternate two-word check-ins (*"Theek hai?"*, *"Aapko Flash chahiye?"*), 6–12 word lines, and one longer explanation per point joined with *to*, *matlab*, *jaise*, *kyunki*. Target sentence-length spread **≥ 0.35** (`src/scripting/human-style.js`; creator's natural 8 Oct takes spread 0.48–1.09 vs scripted 0.11–0.19). Trim ideas cleanly rather than breaking grammar.
3. **One fact per sentence:** Put names, numbers, and conditions on separate lines so delivery never stumbles.
4. **One viewer, `"aap"` address:** Always talk to one person as **"aap"** (never `tum`, `"dosto"`, `"hello guys"`, or channel intros).
5. **Creator connectors, sparingly:** *Actually*, *Because*, *But*, *So*, sentences starting with *"To"*. Keep English strictly for everyday tech terms (`setting`, `prompt`, `bill`, `battery`, `button`).
6. **Ban AI set formulas & hype:**
   - No `"X nahi hai, ye Y hai"`, `"sirf X nahi, Y bhi"`, `"twist ye hai"`, `"sabse badi baat ye hai"`.
   - No colon headings (`"Fix simple hai: …"`, `"Pehla check: …"`) — speak *"Sabse pehle…"*, *"Doosra…"*, *"Aur teesra…"* instead.
   - No `"… ko … kehte hain"` (say *"Isko … bolte hain"*).
   - No slogans/hype (`"game badal dega"`, `"next level"`, `"game changer"`, `"secret"`, `"100%"`, `"Wait till the end"`).
7. **Everyday examples over definitions:** e.g. *"Matlab AI ek baar mein bas itna hi padh sakta hai."*
8. **Honest opinions marked for confirmation:** If proposing a personal takeaway line (*"Main to pehle ek hafta Flash-Lite pe chala ke dekhunga."*), flag it so he confirms or rewrites; never invent his experiences.

## 2. Connect-First Story Structure
- **Length:** Follow content depth — no arbitrary cap, but every extra line must earn its place. Steep viewer drop sits at **~3–16 s**, so the first 15 s carry the video.
- **Connect first (`≤ 9 s` hook):**
  1. Name the viewer's own situation + problem immediately (*"ChatGPT ya kisi bhi AI ko PDF deke sawaal poochhte ho? Toh ye galti aapke saath bhi ho sakti hai."*).
  2. Land the **payoff within ~5 s** (*"Aapko kya karna hai, wo teen kaam end mein bataunga"*) — keep every promise accurately.
  3. Open an honest loop (*"Aur ye galti AI ne pakdi."*), then move into demo/story.
- **Points & visible thread:**
  - One concrete idea per scene (1–3 sentences). Show **3–4 chapters** with concise on-screen thread labels and a **re-hook** at each chapter transition (*"Phir AI aaya."*).
  - **Understanding before news:** Explain what the thing is with one everyday analogy before recounting news events.
  - **Real UI reality:** Check the actual app before naming buttons/toggles (never repeat an unverified toggle name); do not read on-screen card bullets verbatim.
  - **Verified facts (`src/scripting/fact-script.js`, `src/scripting/fact-proof.js`, `src/scripting/claim-match.js`):** Every number, price, or benchmark traces to a fetched source quote in `claims` / `sources`, and the source sentence must say what the claim says. "Fixed 12 bugs" is not "reported 12 bugs" (also launched/announced, tested/available); another company's name, "has not fixed", "all/only" and another date are flagged for review and earn no proof credit. Write the claim in the source's own verb, or link a source that says it your way. A figure you say in words ("sau", "twelve") and print as digits stays found, with a note to check it by ear; a figure said in words against another number in the source is a contradiction. English "one" to "ten" and Hinglish words below ten are not checked. Re-check fast-moving news on recording day.
- **A hook is chosen by its answer (`src/content/hook-answer.js`):** the hook promises something, so one sentence of a later scene must say it (every figure and name of the hook in that sentence, plus its main words). The app links the chosen hook to that scene (`answerRef`) and records his pick in `hookChoice`; his pick is never replaced by an app pick, and a full script rewrite keeps it. If an edit deletes the answering line, the choice is flagged `payoff_deleted` and the hook text stays as he set it. A figure in a hook (digits, a date, "sau", "twelve") is a claim: it needs a source that says it (the source's title, summary or excerpt, never the AI's `what_changed`). The Script screen shows each hook with why it is not backed: `no_answer` (no sentence answers it) or `figure_unsupported` (a figure has no source).
- **Specific CTA:** Ask one sharp question answerable in one word/number or state the comment DM keyword (do not recycle generic *"comment mein batao"*).

## 3. Delivery Cues (`delivery.cue`) & Route Markers
- **Pause & stress syntax in `delivery.cue`:**
  - `/` marks a short pause
  - `//` marks a long pause
  - `*word*` marks vocal stress (keep 1–2 stresses per sentence)
  - The teleprompter (`#/record/<id>`) displays these cues. Read the script aloud in your head; if a line needs a breath in the middle, split it.
- **Camera route markers:** Prefix `★` on exact word-for-word lines (hook, fact lines, closing CTA); leave conversational bridges open for his natural phrasing.
- **Cloned-voice / Full-AI route (`IndicF5`, `full-ai-and-reels`):**
  - Group 1–3 connected sentences into one thought unit; convert to Devanagari **≤ 300 UTF-8 bytes** per unit, splitting only at sentence boundaries.
  - Spell English words phonetically in Devanagari (`"PHP"` -> `"पी एच पी"`, `"2FA"` -> `"टू एफ़ ए"`, numbers as words) and keep `ref_plus_dev.txt` strictly Devanagari (mixed script skews F5 duration estimates by ~28%).
  - Use **≥ 3 words** for check-in questions (*"Samajh aaya na?"*), mark hooks, keep genuine turn pauses, and **never speed up or pitch-shift his voice (`tempo 1.0`)**.

## 4. Validate Before Saving or Recording
- For plain script files, ensure Markdown scenes use `## <scene title>` headings + numbered lines (`1. <line>`) — plain `.txt` without both skips checks silently and falsely reports `"No findings"` — then run:
  ```powershell
  node scripts/creator/script-check.mjs path/to/script.md
  ```
  - **Known checker false alarms:** Verb heuristics can miss `"…dunga"`, `"…kar di"`, `"…pakad liye"` — phrase naturally (`"bhejunga"`, `"kar daali"`, `"pakad liye the"`) without twisting meaning.
- Verify package checks (`validatePackage`, `hookCheck` pass, `unfinishedLines` none, `rhythmCheck` pass, `aiTells(…, { hinglish: true })` none — surfaced on `#/videos/<id>` / `src/qc/script-quality.js`), save with `PUT /api/content/<id>/package` via `scripts/creator/app-api.mjs`, and ask the creator to read it aloud once before rolling.
