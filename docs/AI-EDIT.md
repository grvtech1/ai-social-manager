# AI Edit

The edit is planned before you record, not after (the AI Edit plan, `AI-PopUp-review/87-PLAN`): the
AI makes decisions, the app's engine makes the pixels, machine checks run after every step, and you
approve. This page covers what is built: **before recording** (stages 1–3). Joining the takes,
the one-button build, the review editor and learning from your decisions come next.

Studio → a video → **AI Edit** (the tab opens by itself until the video is rendered).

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
renders now if your recording is there, else when it arrives. *Make it again* replaces every point's
choice, also the ones you changed.

### Which AI

**Free Gemini (the default, ₹0).** Your choice of 15 Oct is Gemini 4 Argon: it is used as soon as
the live model list of your Gemini key shows an Argon model (Google had published no API id for it
on 1 Oct); until then the free Gemini model of Setup → AI answers. The model is never guessed; the
tab shows which one answered last time. Free means ₹0: only Gemini answers (not the other free
fallbacks), and when your Gemini key has billing on (Setup → AI: not a free-tier key) the AI is not
called at all — the rules make the storyboard. **Main AI from Setup** is used only when you pick it
there (it may cost money).

The AI sees the script and the sources' text only — never your face, voice or video.

## 4 · Recording

**Recording card** — what you need on the day, made from the script and the storyboard:

- the checklist from the earlier shoots (phone and lens, the teleprompter under the lens, light in
  front, fan off, a shirt that stands out from the wall, a test take first, two takes per shot);
- shot by shot: energy · pace · tone, the line with `/` (short pause), `//` (long pause) and the
  stressed word in bold, **★** when the shot carries a sourced fact (say it exactly; the figures
  and dates are listed), what the screen shows meanwhile, and whether it is in the Facebook cut.

*Download for your phone (.md)* saves the same card as text.

**Teleprompter, shot by shot** — the teleprompter (one line at a time at the top of the laptop
screen, right under the phone) with each point as a shot: ★ shots say *SAY IT EXACTLY*, and the
last line of a shot says to stop the camera before the next.

**The test take** (Studio → Record → Check a test take) now also compares your shirt with the wall
behind you (CIELAB colours of the lower middle of the frame and of the band round your head): a
grey shirt on a grey wall, or two look-alike colours, is named before the real take, because the
background change cannot tell them apart afterwards.

Not built yet: whether your eyes are on the lens or on the script (it needs a face-landmark model;
for now the teleprompter keeps the line next to the lens).

## Code and tests

| Part | File | Tests |
|---|---|---|
| Facts vs sources, date conflicts, quote cards | `src/scripting/fact-proof.js`, `src/research/source-words.js` | `test/fact-proof.test.js` |
| Facebook cut | `src/scripting/fb-cut.js` | `test/fb-cut.test.js` |
| AI for AI Edit (Argon only when listed) | `src/ai/edit-ai.js`, setting `aiEdit.ai` | `test/edit-ai.test.js` |
| Storyboard: catalog, prompt, checks, rules | `src/scripting/storyboard.js` | `test/storyboard.test.js` |
| Storyboard job: captures, fallbacks, version, approval | `src/content/storyboard-job.js` (job `content.storyboard`) | `test/storyboard.test.js` |
| Recording card | `src/scripting/recording-card.js` | `test/recording-card.test.js` |
| Shirt against the wall | `src/media/shirt-wall.js`, `take-check.js` | `test/shirt-wall.test.js` |
| Private details on screen (email, phone, Aadhaar-like) | `src/core/pii.js` (QC `privacy.text` scans every card, stamp, typing and quote too) | `test/storyboard.test.js`, `test/fact-proof.test.js` |
| API | `src/web/api-storyboard.js` | `test/storyboard-api.test.js` |
| Laptop-only jobs (storyboard; takes transcription) | `src/web/phone.js` `LAPTOP_ONLY_JOBS`, retry in `api-core.js` | `test/laptop-only-jobs.test.js` |
| Studio tab, teleprompter shot mode | `public/js/views/studio-aiedit.js`, `teleprompter.js` | browser smoke check |

The phone may look at the storyboard and approve it; making one runs a browser on the laptop, so it
starts from the laptop only (like a page capture) — also when an old storyboard job is retried.
