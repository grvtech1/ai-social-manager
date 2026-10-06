# Reference analysis (editing references)

Saved once on 2026-10-06; reuse it, do not re-analyse for every video.

Access legend:
- **T**: auto-generated English transcript, read in full.
- **V**: sampled frames (one every 2.5 s) from the stated range at 480p.
- No reference was watched in full or listened to. Claims about sound, motion smoothness and exact timing are therefore unverified.

Evidence types in the notes below:
- **[A]** observed: a transcript line or a sampled frame, with its timestamp.
- **[B]** my interpretation.
- **[D]** proposed for this project.

## 1. "I Fully Automated My Video Editing Using Claude Code (Full Walkthrough)"
- Creator: Christian Peverelli. Published 2026-10-04, 17 min.
- URL: https://www.youtube.com/watch?v=HzXD4GVqXwM
- Access: T, plus V for 0:00–0:50.

Observed [A]:
- Claude Code acts as the coordinator. Parakeet (NVIDIA, free) transcribes. HyperFrames (HeyGen, free, HTML animations rendered to video) makes animations. FFmpeg "finishes": cuts black screens and checks audio sync. (01:25–05:39)
- Proof B-roll comes from the browser: screenshots or scrolling recordings of the real source, with highlights and zooms. (02:50–03:32)
- Paid tools in his setup: Tella ($13/mo) and Epidemic Sound ($9.99/mo) at 03:32–04:56. Claude Max costs $200/mo; he estimates about $24 of token usage per video (14:51–15:33).
- His taste is kept in one skill file of about 1,400 lines and 36 rules. It was trained with timestamped feedback on short hooks first, then "save what you learned to the skill". (05:39, 09:52–11:17)
- Sound: he tried 8–10 sound effects before one fit, because the first version was "too busy". Hook music is suspenseful, then low lo-fi. (04:14, 09:52)
- Raw 2:46 became a 31 s hook, with revisions given as "at second 22 …". (13:26–14:09)
- Frames: a 16:9 talking head with 1–4 word keywords at the side or bottom ("$1,000 /MONTH" with the accent on one word); full-screen cutaways (a document with a highlighted line, a flowchart, a tool grid); text never on the face. (V 0:00–0:50)

## 2. "I Fired my Video Editor... and Hired Claude Instead (RAW RESULTS)"
- Creator: Albert Olgaard. Published 2026-09-30, 6 min.
- URL: https://www.youtube.com/watch?v=68v_T0jrysM
- Access: T, plus V for 0:00–0:50.

Observed [A]:
- The pipeline is transcribe (Fish Audio API, paid per use), decide what to include, HTML animations per part, then a self-check loop. (01:23, 03:31)
- Feedback is natural language ("aim longer on Coinbase"). (04:14)
- View counts are shown as results. They are promotional and unverified [B].
- Frames: a vertical reel where the screen content (a phone mockup, chats, dashboards) is the main picture; the face is small or in picture-in-picture; there is one bold word under the screen; numbers appear as cards ("262,281"); a "100% AI Edited" tag. (V)

## 3. "How I Fully Automated My Video Editing (Claude Code)"
- Creator: Jason Cooperson. Published 2026-06-29, 22.5 min, 208k views.
- URL: https://www.youtube.com/watch?v=XeTAlZiIWHE
- Access: T, plus V for 0:00–0:50.

Observed [A]:
- 7 stages: intake → rough cut (WhisperX word timestamps; cut silences, bad takes, fillers) → graphics (HyperFrames, one plan per segment) → a second pass on the graphics → captions → music → export, keeping the project. (02:46–04:57)
- Lock the rough cut before graphics. Re-render only the changed part (about 3 min instead of a full render). (10:00, 12:55)
- A graphic covering his forehead was fixed with "move it to the bottom, smaller". (12:12)
- Short-form preset: graphics top, face bottom, captions in the middle. Captions are word-by-word on a black box. Music was settled at −23 dB. (04:13–04:57, 16:27, 17:53)
- Raw 4:10 became 47 s; he spent about 2 h of revision prompts on the intro. (08:34, 13:38)
- Frames: a keyword lower third, a ticking pipeline checklist beside the face, a bar card popping in next to the face. (V)

## 4. "Claude Code Can Now Automate Your Videos (Remotion + Opus 5.5)"
- Creator: Roboverse. Published 2026-10-01, 10 min.
- URL: https://www.youtube.com/watch?v=6_rCyryA6hg
- Access: T, plus V for 3:45–5:00.

Observed [A]:
- Remotion plus its 12 official skills inside Claude Code, previewed in Remotion Studio. (00:42–02:05)
- Prompts brief it like an editor: purpose, the text, what happens second by second. Revise with "make a copy, change only the copy" and name what to keep. (02:05–05:03)
- Frames: an animated bar chart where ChatGPT is highlighted in green and zoomed; the face in a small circle. (V)
- [B] Remotion has its own licence terms for companies. Check them before any business use. Not needed here.

## 5. "Master AI Video Editing in 20 Minutes" (the creator's own pick)
- Channel: Last Moment Tuitions. 22 min, about 103k views.
- URL: https://youtu.be/hffQ4UleKUU
- Access: the full Hindi auto-transcript, read in full. V: one frame every 20 s across the whole video, plus 22 close frames of the demo edits. No audio was heard. This is not a full watch.

Observed [A]:
- The visual shows what is said instead of repeating it. Examples:
  - a salary edit with big number chips ("CTC = ₹12 LAKH ≠ Har mahine ₹1,00,000?")
  - an animated cave-puzzle diagram, day by day
  - a 3D ISS scene
- Text sits around the face, never on it:
  - "₹10,000 per video" and a ticking "Step by step" checklist in the empty space beside him
  - "CONTENT CREATOR" set behind his head
- Graphics appear on the spoken word, in 1–3 big words.
- B-roll cutaways come from his own clip library, plus screen recordings and screenshots as proof.
- Music sits under the voice, with a whoosh or pop on graphics.
- His process:
  - "watch first, tell me what can be better"
  - decode a top creator's style (Ankur Warikoo, Nitish Rajput) and apply it to his own raw clip
  - version 5 was the good one, after 3–4 days
  - the 3D needed an RTX graphics card

[B]:
- It is a promo for editing with Claude, and the finished edits are shown only briefly in a small window.
- The pace looks like a visual change every 2–4 s, from the sampled frames; motion between them was not seen.

## What this project takes from them
[D], implemented 2026-10-06 in `src/media/beats.js`, `render.js`, `split.js` and `autozoom.js`:
1. **Show, don't repeat.** A card only appears for a prompt, code, a comparison or a screenshot; everything else is a word-timed pop-up (keyword, a number that counts up, a ✓ checklist). Sources: references 1, 3, 4.
2. **Never cover the face.** Pop-ups sit above the head, measured from the cut-out matte. The opening title sits behind the head. Sources: reference 3 (12:12), references 1 and 3 (frames).
3. **Real demo over drawings.** Demo points use your screen recording (split: you on top), with an auto-zoom on each tap. QC check `demo.real`. Sources: references 1 and 2.
4. **Punch-in on jump cuts** to hide the cuts. This is standard editor practice [B]; it is not shown explicitly in the references.
5. **Feedback becomes rules.** Confirmed preferences go into `CLAUDE.md`, not one-off requests. Source: reference 1 (10:34).
6. **Text behind the head and number count-ups / ✓ checklists.** Source: reference 5.

Not built yet, from reference 5:
- **Pacing guard.** There is no check that something changes every 2–4 s; the first preview had about 30 s of unchanged face. Cheap to add.
- **Own B-roll library and reference-style decode.** Deferred under the "first video first" rule.
- **Animated diagrams and 3D.** No GPU on the laptop; out of scope at ₹0.

Not taken, because of the ₹0 rule:
- Paid transcription (Fish Audio) and paid music or SFX libraries.
- Tella.
- A $200 Claude plan for automation runs.
- HyperFrames and Remotion: the existing SVG + FFmpeg engine already covers our graphics, and HTML video rendering is heavy on an 8 GB laptop.

## Open questions
- No sound was reviewed, so the music and SFX levels are unverified. The −23 dB music figure is his own statement (reference 3).
- Visual quality of the full edits beyond the sampled ranges has not been reviewed.
