# AI Edit

The edit is planned before you record, not after (the AI Edit plan, `AI-PopUp-review/87-PLAN`): the
AI makes decisions, the app's engine makes the pixels, machine checks run after every step, and you
approve. Built: before recording (stages 1–3), joining your takes (4), the Facebook version (5, 7),
changes in words and quicker re-renders (6), and learning from your decisions and numbers (7).

Videos → a video → **AI Edit** (the tab opens by itself until the video is rendered). A row at the
top shows where each of its six steps stands — done (✓, green), yours to do (violet), working, or
something to check — and a click on a step goes to its section. The page redraws itself every few
seconds while a job runs; what you were typing, the cursor and the panels you opened stay as they were.

## 1 · Facts against the sources

Every factual claim's figures and dates are looked up in its sources' saved text (the evidence the
research step kept: title, summary, page text).

| Shown | Means |
|---|---|
| **in the source** | every figure and date of the claim is there; the sentence that holds it is shown (the storyboard highlights it on the page) |
| **not all in the source** | the figure or date named is not in any of the claim's sources: check it, then fix the script or link the right source |
| **no saved source text** | the source was never read by the app: check by hand |

**The sources give different dates** — a source that gives a nearby other day for a claim's date
(the report says 8 October, the police say 7 October) is named, so you say which source gives
which, or use the primary source's date.

The same checks run in QC: `claims.quoted` (warn), `claims.dates` (warn), `motion.quotes` (fail for
a quote card that is not word for word in its source).

## 2 · Facebook cut

Facebook Reels take 90 seconds at most. When the script is longer (estimated at your pace, 2.6
words a second), the Facebook version keeps the hook and the closing ask, then the points with
sourced facts, the takeaway, the demonstration and the rest, in the video's order, as many as fit
in 88 s. The tab names the points left out, so you say the kept ones so they make sense without
them. The recording card marks them too.

## 3 · Storyboard

What the screen shows on each point while you speak, chosen from a fixed catalog:

| Kind | When |
|---|---|
| **Your face** | the hook (always), your opinions, the closing ask, any point under 1.5 s |
| **Real page** | a source page holds the point's fact: the camera moves to the line, it is highlighted as you say it, a stamp may follow; optional typing re-created on the screenshot (never sent) |
| **Quote card** | a source's sentence word for word, highlighted as you speak — when its page cannot be shown |
| **Big value · Rules list · Timeline · Access map · Closing question** | the motion cards (docs/MOTION-CARDS.md) |

**Make the storyboard.** The AI chooses (see *Which AI* below), then every choice is checked:

- a page is one of the script's sources, on the publisher's own site (a link research could not
  trust is never opened); each line to highlight is in that source's text word for word (3–25
  words); typing is what the source quotes; a stamp uses only words you say or the source uses;
- a quote card carries most of one sentence of its source, word for word (never across two
  sentences, a question keeps its "?"), so a fragment cannot turn the meaning round;
- a card shows no figure or date (with its year) that your narration and the point's sources do not
  hold, and the label under a card that names its source is written by the app, never by the AI;
- nothing on screen holds an email address, a phone number or an Aadhaar-like number;
- a word a part waits for is a word you say (a guessed word is dropped, never kept);
- the hook opens on your face; the closing question card is for the last point only.

A point whose choice fails a check gets the rule-based choice instead (the reason is shown under
it): the source page with the sentence that proves the fact, a big value for one sourced figure,
else your face. When the AI does not answer at all (no key, a 503), the whole storyboard is made by
the rules: the job never fails for that.

Then the pages are captured, **one at a time** (each capture runs a browser): in a clean browser,
starting at the first line to highlight, with the cookie banner declined and private details hidden
(docs/PAGE-BROLL.md). Every line is looked up on the capture. A page that cannot be captured, or
whose line is not on it, becomes a **quote card of the same line** with the source named. A page
captured for this video in the last three days is used again when its lines are on it.

The storyboard is saved as a new version of the script; **nothing renders**. If you change the
script (or a point) while the pages are being captured, the storyboard is not saved over your
change: make it again. While it is being made, the pickers and the approval wait. Look at each point:
the captured page beside the line it highlights, the card, the reason. Change any point with
**Real page…** / **Motion card…** (the usual pickers). **Look over each captured page** (no private
person's name, email, phone number or face readable) and tick it; then **Approve storyboard**: it
renders now if your recording is there, else when it arrives. *Make it again* keeps every point you
changed yourself (it says how many) and gives only the others a new choice.

### Which AI

**Free Gemini (the default, ₹0).** The free Gemini model saved in Setup → AI answers; when it is
limited or busy, the app's backup Gemini model is asked next. The tab shows which one answered last
time. Gemini 4 Argon is no longer picked on its own (your choice of 25 Nov): your free key's limit for
it was 0, so it only wasted the first request. To use it, save it as the free Gemini model in Setup →
AI (every other free Gemini call uses that setting too). Free means ₹0: only Gemini answers (not the
other free fallbacks), and when your Gemini key has billing on (Setup → AI: not a free-tier key) the
AI is not called at all — the rules make the storyboard. **Main AI from Setup** is used only when you
pick it there (it may cost money).

The AI sees the script and the sources' text only — never your face, voice or video.

## 4 · Recording

**Recording card** — what you need on the day, made from the script and the storyboard:

- the checklist from the earlier shoots (phone and lens, the teleprompter under the lens, light in
  front, fan off, a shirt that stands out from the wall, a test take first, two takes per shot);
- shot by shot: energy · pace · tone, the line with `/` (short pause), `//` (long pause) and the
  stressed word in bold, **★** when the shot carries a fact **found in its source** (say it
  exactly; the figures and dates are listed, and the source's own sentence is quoted under it), a
  ⚠ for a figure or date not found in the source (check it before you say it), what the screen
  shows meanwhile, and whether it is in the Facebook cut.

*Download for your phone (.md)* saves the same card as text.

**Teleprompter, shot by shot** — the teleprompter (one line at a time at the top of the laptop
screen, right under the phone) with each point as a shot: ★ shots say *SAY IT EXACTLY*, and the
last line of a shot says to stop the camera before the next.

**The test take** (Studio → Record → Check a test take) now also compares your shirt with the wall
behind you (CIELAB colours of the lower middle of the frame and of the band round your head): a
grey shirt on a grey wall, or two look-alike colours, is named before the real take, because the
background change cannot tell them apart afterwards. It also watches **your eyes** (on this PC,
with the MediaPipe Python the covers use, named as `pythonExe` in `data\local-tools.json`): eyes
below the lens for most of the take (reading the script) or away from it, or half closed (a light
in your eyes), are named with what to change (it reads at most the 2 minutes a test take may last).

## 5 · Takes: the best parts of your recordings, joined

Record with the phone's own camera app — each shot on its own, two takes each (several attempts in
one file are fine too) — and add the files under **AI Edit → Takes** (tick that they are you).

**By itself.** Takes you add on this laptop are transcribed, chosen and joined by themselves when Setup's "AI Edit by
itself", the lines engine and the cloud are on:
- The transcription starts two minutes after the last file. The Takes tab says when, so you can first mark a part
  never to use (a call, a mistake), or press **Not now** and use the buttons yourself later.
- Only the takes added on the laptop go up. Takes added from the phone wait for your Transcribe press on the laptop.
- A line that is in no take stops it before the join: the video and Telegram say so.
- A step that fails stops it and says why. It never renders "as recorded" (a Studio recording does).
- An approved or published video is not cut again.

1. **Transcribe.** With the cloud on (Setup → Cloud, your Kaggle token): Whisper large-v3 on a free Kaggle T4, the
   script as its prompt (so Hinglish comes back as Hindi plus English words), romanised here. Only
   the sound goes up (16 kHz mono, the parts you left out of a take silenced first), as a private
   dataset; the dataset and the notebook are deleted afterwards and the deletion is checked (the tab
   warns if it could not be confirmed). What a run makes is noted before it is made: a run cut short
   (a crash, a restart) is deleted and checked later — by the next transcription or Housekeeping,
   once it is 3 hours old — and "gone" is trusted only while the token is still your account's.
   With the cloud off, this PC's Whisper base transcribes (weaker on Hinglish); the takes never go
   to Deepgram or any other service, whatever the caption timing uses. Each take's look (a tiny grey
   picture of its middle) and sound (clipped or not) are measured too, and — where this PC has the
   covers' MediaPipe Python — **your face through the take** at 2 frames a second (1 for a take over
   6 minutes; never further than the take's own length): eyes on the lens, eyes open, a sharp face,
   where your face sits. It runs as its own job right after the transcription ("Measuring your eyes
   and face…"), so it never holds up the words or the buttons; choose again afterwards to use it.
   It is kept with the take; it never leaves this PC (not even in a cloud render's job), and the AI
   is never shown it — not even folded into a score: the AI sees the words' score only. A take with no words, or one
   longer than about 20 minutes (3,000 words), is named under the buttons and left out; the others
   go on. The app reads a video's newest 30 takes.
2. **Choose the best takes.** Every attempt at every point is found in every take — a false start
   ("Claude ne police ko… sorry") does not count, a misheard first or last word right next to the
   line stays in — and scored from the words alone: all of the line said (45 %), finished (10 %), no
   filler, repeat, restart or lost thread (30 %), a natural pace (10 %), clean sound (5 %). Where
   your face was measured, a weak picture (eyes off the lens, eyes shut, a soft face) takes up to a
   tenth off — the words still come first. The best attempts are chosen **for the whole video
   together**: a cut between two takes costs a little (more the further your face moves or changes
   size between them, and the more their light differs), so it stays in one take unless another is
   clearly better. Then the free Gemini (your AI Edit choice; never on a billed key) may pick
   between a point's best three attempts and say which words you added beyond the script should go —
   **on the transcripts only, never your face or voice**, and never an attempt that touches a part
   you left out. Its answer is checked; without it the machine's choice stands and your added words
   are kept. The planner reads at most 12,000 words (about an hour of takes). If you change the
   script while it runs, nothing is saved over your change: choose again.
3. **Check and change.** Each point shows a still from the middle of its chosen attempt (and of
   each other attempt), and says how its take says the line — the whole line, or the
   script words it misses ("misses 'aur kisi ko'"), not finished, fillers, repeats, eyes on the
   lens — and a **Record again** list at the top names the points worth another take while the
   camera and light are still set up. Each point plays exactly the chosen part (the video player
   starts and stops there). Switch a point to another attempt; keep or leave out each run of words
   you added; leave out a part of a take for good (a phone call, a mistake: "leave out from … to … s").
4. **Join.** The parts are cut **never inside a word** — from just before the first word (0.12 s)
   to a breath after the last (0.2 s), on the video's frames — read with an exact seek, turned
   upright, filled to 1080×1920 at 30 fps in TV range (an HDR phone take is tone-mapped to SDR),
   faded over 12 ms at every cut, and joined. The phone sets exposure, white balance and sound level
   afresh for every take, so the takes that give the video fewer seconds are **nudged towards the
   take it shows most** (that one is never changed): brightness up to ±12 % and white balance,
   measured on the wall beside you — only the phone's own drift; another set-up (a room, a light, a
   shirt) is left as it is — and the sound level up to ±12 dB. The Takes tab says what was evened
   out. The joined clip, with its transcript moved to its own clock, becomes the video's camera clip:
   the render then does the jump cuts, captions and background as for one recording, and its
   punch-in zoom changes exactly where one take cuts to the next, hiding the jump.

## 6 · Change it in words — or with the point's own buttons

Each point of the storyboard has its own buttons: **Show: Your face | Half | Full** (the one in use
is filled; half and full when the point has a page or a card), and in the point's corner the
**up / down arrows** to move it earlier or later and the **bin** to take it out of the script (with
the claims only it carried). The hook stays the first point and a
closing call to action the last; a script keeps at least three points. What the video is made of
follows: before you record, the script simply changes; a video joined from your takes is **joined
again in the new order** (its takes plan follows the points), then rendered; a recording made in
one go (a camera or avatar clip, a recorded voice) says the points in its own order, so a new order
is refused with what to do (record again, or record the points as takes).


Under the storyboard: "point 3 full screen", "point 2 pe sirf mera chehra", "last point dobara",
"hook ko half screen" are understood **without any AI**. Anything else goes to the free Gemini,
which may only answer with operations from a fixed list (where a point plays, his face only, choose
a point again, a new scene for a point) — each checked like a storyboard choice (a page is captured
and its lines found first). Only the storyboard changes, never what you say. A request runs as a
job (it may capture a page), so it starts from the laptop. If you change the script while it runs,
the request is not saved over your change: ask again.

**Only what changed is made again.** Page and motion clips are kept between renders, keyed by
everything that shapes them (the page, the lines, the card, your word times, the frame): a
re-render after one point changed copies the other points' clips.

## 7 · The Facebook version

A video longer than a Facebook Reel (90 s) gets a **Facebook version** right after its render (on
the laptop, also for cloud renders), when Facebook is one of your platforms: the points of the
Facebook cut — planned with the render's real lengths — cut out of the finished video at their
edges and joined. YouTube and Instagram get the whole video; Facebook gets this one (Studio shows
both). QC `facebook.version` says whether it is there.

## 8 · Learning from your decisions and your numbers

Every change you make to what AI Edit chose is kept (`edit_decisions`): a point you changed after
the storyboard (from what, to what, half or full), a storyboard you approved, a take you switched,
the added words you cut or kept, a chat request. The next storyboard's prompt gets at most eight
**standing preferences**:

- your brand rules (Setup → Brand memory: Always / Never);
- your repeated decisions — two or more of the same make a rule ("He replaced a big value card with
  his face 3 times: choose his face…", "He shows real pages full screen");
- your numbers — YouTube's retention curve of each published video (the 7-day one, else the 3-day
  one; the first day's has too few viewers) laid over its points: when a kind of point (a real
  page, a card) lost viewers clearly faster or slower than your face, over at least two videos and
  three points, it becomes a rule. The hook's own drop is left out (it is about
  the hook, not its kind).

The take review gets the same preferences. Your brand rules keep at least four places; the rest go
to what your decisions and numbers taught, so a long brand list never crowds them out.

## What leaves this PC for AI Edit

Operations → Data flows lists every one (and says which are on):

- **Take transcription (Kaggle)**, only with the cloud on: the sound of the takes (never the
  picture) and the script as Whisper's prompt, deleted afterwards and checked. It runs when you press Transcribe or
  two minutes after you add takes on the laptop (section 5: Not now stops that). The notebook installs
  faster-whisper (kept below version 2) from PyPI on Kaggle's machine: a package published there
  runs next to the sound for the few minutes of the run.
- **Free Gemini** (storyboard, take review, chat): the script, its sources' saved text, the takes'
  transcripts (words only) and your chat requests. On the unpaid tier Google may use what it
  receives to improve its products: nothing private belongs in a script or a request. It is never
  called on a Gemini key with billing on.
- Page captures fetch the public pages the storyboard names (see section 3).
- **Cloud rendering (Kaggle)** gets the script and the files the video uses. Never the takes plan
  (how your eyes were in each take), the face measures of your takes, or the names of your takes.

## More QC

- `facts.onscreen` — a sourced fact said over a stock or AI clip shows no source on screen.
- `hook.length` — the hook takes more than about 3 seconds to say (about 8 words at your pace).
- `cta.spoken` — the call to action was not heard in your recording: say it, or give that point a
  closing-question card.
- `cuts.frames` — every cut (jump cuts and the joins of your takes) is checked frame by frame for
  a stray frame of another shot, or of black.
- A render, a transcription or a join of your takes needs 3 GB free on the disk; with less it
  stops before starting, with what to clear.
- `recording.quality` — with the studio background, a shirt close in colour to the wall (the
  cut-out may show at the edges): use the original room for that video.
- **Review player** (Studio → Quality checks): every time a finding names ("22.70 s to 23.10 s") and every cut
  is a chip beside the video; a click plays from just before it.
- **Hooks** (Studio → Hooks): the three hooks side by side, each with its read time against the
  3-second opening and its hook checks. *Use this hook* changes the opening line of the script and
  the first line of the Instagram caption (a new version, rendered as after an edit in Script); if
  you recorded already, record the opening again, and an approved video loses its approval (it asks
  first). An opening line or caption you wrote yourself is never overwritten: then the hook is
  changed in Script. From the phone the hooks can only be looked at.

## Not built (yet)

- A 540×960 fast preview of the whole video (page and card previews show three frames; the clip
  cache makes a re-render after a small change quicker).
- Forced alignment with a separate alignment model (the script is Whisper's prompt, and the attempt
  finder matches the script word by word). It needs a model downloaded on Kaggle: asked first.
- A lip-sync check against your natural offset, and the split window placed by your face's height.

## Code and tests

| Part | File | Tests |
|---|---|---|
| Facts vs sources, date conflicts, quote cards | `src/scripting/fact-proof.js`, `src/research/source-words.js` | `test/fact-proof.test.js` |
| Facebook cut | `src/scripting/fb-cut.js` | `test/fb-cut.test.js` |
| AI for AI Edit (free Gemini, saved model first) | `src/ai/edit-ai.js`, setting `aiEdit.ai` | `test/edit-ai.test.js` |
| Storyboard: catalog, prompt, checks, rules | `src/scripting/storyboard.js` | `test/storyboard.test.js` |
| Storyboard job: captures, fallbacks, version, approval | `src/content/storyboard-job.js` (job `content.storyboard`) | `test/storyboard.test.js` |
| Recording card | `src/scripting/recording-card.js` | `test/recording-card.test.js` |
| Shirt against the wall | `src/media/shirt-wall.js`, `take-check.js` | `test/shirt-wall.test.js` |
| Private details on screen (email, phone, Aadhaar-like) | `src/core/pii.js` (QC `privacy.text` scans every card, stamp, typing and quote too) | `test/storyboard.test.js`, `test/fact-proof.test.js` |
| API | `src/web/api-storyboard.js` | `test/storyboard-api.test.js` |
| Laptop-only jobs (storyboard; takes transcription) | `src/web/phone.js` `LAPTOP_ONLY_JOBS`, retry in `api-core.js` | `test/laptop-only-jobs.test.js` |
| Studio tab, teleprompter shot mode | `public/js/views/studio-aiedit.js`, `teleprompter.js` | browser smoke check |
| Chat changes (rules first, then the AI; job `content.edit_chat`) | `src/content/edit-chat.js`, route in `api-storyboard.js` | `test/edit-chat.test.js` |
| Page and motion clips kept between renders | `src/media/clip-cache.js` (used by `render.js`) | `test/clip-cache.test.js` |
| His decisions and the numbers → standing preferences (migration 11: `edit_decisions`) | `src/analytics/edit-learning.js` | `test/edit-learning.test.js` |
| Facebook version (points of the Facebook cut, cut from the finished video) | `src/media/fb-version.js`, `src/content/fb-version-job.js` (job `content.fb_version`, before QC); publishing in `publisher.js` | `test/fb-version.test.js`, `test/facebook-publishing.test.js` |
| Studio background: shirt close to the wall | `src/media/matte.js` (measured with the cut-out), `src/qc/recording.js` | `test/recording-advice.test.js` |
| Takes: attempts and their scores (transcript only) | `src/media/takes.js` | `test/takes.test.js` |
| Takes chosen together, cuts between words, the joined words | `src/media/take-choice.js` | `test/takes.test.js` |
| A take's look and sound; the join (exact seeks, HDR to SDR, TV range, 12 ms fades, takes matched to the main one) | `src/media/take-measure.js`, `src/media/assemble.js` (`matchTakes`, `joinedCuts`), `matchedTakes` in `src/content/takes-job.js` | `test/assemble.test.js`, `test/join-punch.test.js` |
| How each take says its line (missing words, finished, fillers) and the Record again list | `missingWords`, `saidOf` in `src/content/take-plan.js`, `public/js/views/studio-takes.js` | `test/ai-edit-checks.test.js` |
| His face through each take (eyes on the lens, eyes open, sharp, where it sits): the picture part of a score, the jump of a cut, the test take's eyes | `scripts/creator/look/take_scan.py`, `src/media/take-face.js`, `src/media/take-check.js` (`eyesAdvice`) | `test/take-face.test.js`, `test/takes-job.test.js` |
| The points' buttons: where a point plays, moved, taken out (a joined clip joined again) | `quickLayout`, `applyOps` in `src/content/edit-chat.js`, `src/content/point-order.js`, routes in `src/web/api-storyboard.js`, `public/js/views/studio-aiedit.js` | `test/point-order.test.js` |
| A still of each take attempt | `src/media/take-frames.js`, `GET /api/takes/:id/frame` in `src/web/api-takes.js` | `test/point-order.test.js`, `scripts/smoke/takes-ui.mjs` |
| ★ only with a source quote; hook in 3 s; call to action heard; stray frames at cuts; the 7-day retention curve; the 3 GB disk guard | `src/scripting/recording-card.js`, `src/qc/hook.js` (`hookLengthCheck`), `src/media/facts.js` (`unheardCta`), `src/qc/cut-frames.js`, `src/analytics/edit-learning.js`, `src/ops/prune.js` | `test/ai-edit-checks.test.js` |
| Punch-in at every join of a joined clip | `withJoinCuts` in `src/media/render.js`, `punchBoundaries` in `src/media/split.js` | `test/join-punch.test.js` |
| Jump cuts faded (12 ms), timestamp gaps filled, the finished mix settled at −14 LUFS, captions under 0.8 s joined, key words coloured | `src/media/tighten.js` (`cutSamples`), `src/media/tts.js` (`normaliseWav`), `settleLoudness` in `src/media/render.js`, `src/media/captions.js` (`mergeShortCues`, `captionKeyTerms`) | `test/tighten-fades.test.js`, `test/final-loudness.test.js`, `test/caption-chunks.test.js` |
| Transcribing on Kaggle (sound only, left-out parts silenced, cleanup checked, runs cut short swept by `ops.prune`) | `src/cloud/asr-kaggle.js`, `src/cloud/kaggle-cleanup.js` (CLI: `scripts/creator/transcribe.mjs`), `sweepAsrLeftovers` in `src/content/takes-job.js` | `test/kaggle-asr.test.js`, `test/takes-job.test.js` |
| Takes plan (AI review on transcripts) and jobs `takes.transcribe` / `takes.plan` / `takes.join` | `src/content/take-plan.js`, `src/content/takes-job.js` | `test/takes-job.test.js` |
| Takes API and section | `src/web/api-takes.js`, `public/js/views/studio-takes.js` | `test/api-takes.test.js`, browser smoke check |
| Review player: the times in findings and the cuts as chips | `src/critic/timestamps.js`, `public/js/views/studio-qc-player.js` | `test/critic-timestamps.test.js` |
| Hooks compared, another hook chosen (`GET/POST /api/content/:id/hooks`, laptop only): the opening line and caption rewritten | `hookChecksFor` in `src/qc/hook.js`, `chooseHook` in `src/content/hook-choice.js`, `src/web/api-hooks.js`, `public/js/views/studio-hooks.js` | `test/hook-compare.test.js` |
| *Make it again* keeps his own choices | `src/content/storyboard-keep.js`, `src/content/storyboard-job.js` | `test/storyboard-keep.test.js` |
| Transcript editor (waveform peaks from ffmpeg, words corrected) | `src/media/waveform-peaks.js`, `src/web/api-waveform.js`, `public/js/views/studio-transcript.js` | `test/waveform-peaks.test.js`, `test/transcript-editor.test.js` |
| An AI clip shorter than its point plays forward then back | `src/media/bounce.js`, `aiFill` in `src/media/split.js` | `test/bounce.test.js`, `test/split-track.test.js` |

The phone may look at the storyboard and approve it; making one runs a browser on the laptop, so it
starts from the laptop only (like a page capture) — also when an old storyboard job is retried.
