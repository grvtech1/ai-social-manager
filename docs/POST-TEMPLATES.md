# Post templates (image posts)

An image post (Instagram carousel, YouTube image post, Facebook Page post) can be made in one of five
templates, each its own look and its own story, next to the earlier look ("Classic"). The AI writes the
post for the chosen template, slide by slide, and the app draws it. Added 17 Oct 2026 from the five
designs approved in review 100 (his complaint: "posts ek jaise dikhte hain").

| Template | Look | Story | Kinds |
|---|---|---|---|
| **Breaking News** | newspaper paper, red BREAKING band, black headline | headline → KYA HUA (what was said, and the truth) → KAISE HUA (timeline) → AAPKE LIYE SABAK | news |
| **Chat Screenshot** | phone chat: bubbles, ticks, a stamp | the message you got → the wrong reply (RISHTA KHARAB) → the prompt → the AI's reply (RISHTA SAFE) | AI trick, office hack |
| **Guess Karo (Quiz)** | yellow and black game show | a question with answers A/B → the answer in huge letters → info cards → "Aapne sahi guess kiya?" | all |
| **Galti vs Sahi** | email app | the tricky email → the wrong reply, 3 mistakes marked in red → the right reply → the prompt | AI trick, office hack |
| **Top 3 Countdown** | a new colour on every slide | TOP 3 → #3 → #2 → #1 → a closing list | all |
| **Classic** | gradient cover, white cards | the earlier free-form post | all |

Every template slide carries his round photo with AI PopUp @aipop_up and n/total at the top, a source chip
and a "swipe" line (teaser) at the bottom; his cut-out is big on the cover. Breaking News, Chat, Galti vs Sahi
and Top 3 draw the call to action as a bar on the last slide (one picture fewer); the quiz ends on its own slide.

## Using it (Posts → New post)

1. Pick the kind and the topic or theme, then the **template** card. A card that does not suit the kind
   is greyed out. **Auto** picks the best template for the kind that the last two posts did not use, so the
   feed keeps changing its look.
2. **Make post.** Nothing is posted until he approves it.
3. **Edit slide text** works for every slide of a template: chat messages are lines
   `in | their message | 9:41 PM` (or `out | …` for his), timeline events are lines `18 JULY | what happened`
   with `!` in front of the turning point, the cover's message has its own fields.
4. **Ask the AI to rewrite** keeps the template, or switches to another that suits the post.
5. **Post settings → Template** is the default for new posts and the daily drafts (a template that does
   not suit a draft's kind falls back to Auto).

## Real photos

**Add a real screenshot or photo → Real photo**: the picture, its credit line (who took it and the licence,
e.g. "Photo: Steve Jurvetson, CC BY 2.0"), where it comes from, and his tick that he may use it. The credit
is drawn on the photo; a photo without one cannot be approved. A screenshot still needs his "no personal
details" tick. Breaking News covers can show a real photo and the cut-out of the person the news is about
(asset kind `news_cutout`: a transparent PNG with its face box and credit).

## How the AI writes it

The AI gets the template's story with the limits each slide holds (src/imageposts/templates/prompts.js) and
a schema with only the slide types that template draws (it never makes photos or screenshots). The post is
checked by the same rules as a hand-made one (src/imageposts/spec.js: kinds, slide types, the quiz answer
naming one of the cover's options, top 3 counting down, the chat's two chats and prompt, galti before sahi,
every news fact citing its source); a broken answer is retried once with the exact problems.

## Hooks, value check and real photos (17 Oct)

His ask: "achhe se dikhe, visuals achhe ho, engaging ho, value delivered, better information".

- **Three hooks.** The AI writes three cover hooks from different angles (a number or result, the reader's pain as a
  question with "aap", curiosity or a contrast). The app keeps the strongest by rules that work on a still picture
  (src/imageposts/hooks.js: a number, "aap", a question, a stake, few words, one highlight, no hype, no brand first
  unless it is news) and offers the others on the post page ("Aur hooks" → *Ye lagao*: the cover is drawn again).
- **Value check.** Every post shows a short checklist with the fix for each miss (src/imageposts/value-check.js): the
  hook stops the scroll; the cover says what you get; a use-case post SHOWS a real example and gives a fill-in prompt
  (`[brackets]`); a news post says what it means for you, with a sourced number and ideally two sources; the end asks
  a question; no slide is too long to read; template slides carry a teaser. The checks follow the look (a quiz has no
  prompt slide, top 3 neither example nor prompt). While the AI writes, a valid post that misses a critical item (the
  example, the prompt, "aapke liye") goes back once with those fixes — never more than two AI calls; if the second
  answer is not valid, the first stays.
- **Real photos.** "Asli photo dhoondo" on the post page searches Wikimedia Commons (src/imageposts/photos.js) for free
  licences only (CC0, public domain, CC BY, CC BY-SA; never NC, ND, GFDL-only or fair use), shows copies saved on
  this PC (data/media/photo-search), and puts the picked photo on a Breaking News cover or as a slide, with the credit
  line its licence asks for ("Photo: <author>, <licence> · Wikimedia Commons"). The file is looked up again on the
  server (its licence is never taken from the browser) and downloaded once from Wikimedia's own file servers, https
  only, at most 15 MB, a real JPEG or PNG. News posts get a photo search suggested by the AI (`photoQuery`).
  After the 17 Oct security review: licence names must match exactly (and their licence link, when the page gives
  one), long strips (more than 3:1) and pictures the renderer cannot open are never offered, a credit that the slide
  rules would refuse is never offered, the post is checked before anything is downloaded and a refused photo is not
  left behind, a disk error ends the download cleanly, searches and adds are limited to 10 a minute (the same search
  within 10 minutes is answered from the earlier one), and the picture cache only ever deletes its own files.

## Design tools: short guide, single picture, undo, cover crops (Phase 09, 20 Dec 2026)

All of this sits behind one switch: Settings → AI → "Design tools for image posts" (`imagePosts.designTools`, off by default). With it off the
Posts screens are unchanged and the new routes answer 404 `design_tools_off`. Two guards stay on either way: only a carousel of 2 or more
pictures can be published, and a short guide's outline is checked before approve and publish. Nothing here posts anything: a single
picture is exported to a folder and posted by hand; a guide goes out only through the existing publish buttons, after approval.

| Tool | What it makes | Where |
|---|---|---|
| Short guide | 6 slides: cover, first question, examples, how to choose, caveat, call to action; classic look; written by the AI only | New post → "Short guide" |
| Single picture | one slide of a ready classic post as a post of its own; no AI | slide menu → "Make one picture from this slide" |
| Undo | the last of 5 kept changes to the slides (the caption stays) | post page → "Undo last change" |
| Cover crops | close, medium and wide crops of one frame of the take | `POST /api/renders/:id/covers` with `crops: true` (no screen button yet) |

**Short guide.** The outline is hard (approve and publish refuse a miss; the first miss is the answer): 6 slides; slide 5 is a point (the
caveat); a list (the examples) sits before slide 5; a news guide cites its source on some slide; the last slide is a call to action. A news
guide also gets a Sources page the app adds. Its source tag is drawn at 30 px (24 px on every other post). The **phone check** is advice:
each example, the caveat, the call to action and the source tag are read as they show on a phone 360 px wide. The text-size floor is
10 px at that width (PROVISIONAL: still open with the creator). Contrast must reach 3 on the delivered picture. "Approve anyway" is offered for
the size item only; a hard miss has no "anyway".

**Single picture.** Types: cover, point, stat, compare, list. It needs a short description (alt text, up to 420 characters) to be approved and
exported. Export picture writes `<day>_single_<id>/` with `image.jpg`, `caption.txt`, `alt.txt` and `manifest.json` ("EXPORTED - NOT PUBLISHED"). It never
goes to Instagram or Facebook. Make, undo and export work at the laptop only.

**Approval.** A new caption or any slide edit takes the approval back. A slide picture changed or missing on disk is refused at approve, export
and publish; the post keeps its approval. With the switch on, the approval keeps a copy of what was approved (caption, tags, each slide's text,
the cover hook) and the four revisions (source, design, caption, delivery).

**Imported designs** stay frozen: copy one to a template to edit it. A PNG-only import (no text) cannot be edited, copied or given a new caption.

**Cover crops** carry two advice checks, drawn from `src/media/cover-checks.js`: eyes (open at 0.30 or more; the app passes no detector today, so
it says "not checked") and the number on the cover line against the video's own line (size floor 90 px = 9 × the phone floor, PROVISIONAL).

**Not done yet.** OCR on the phone check; an eye detector for covers; a crops button; the page telling the creator about a touched picture;
a caption for PNG-only art; checks on real posts of the creator.

## Code

- `src/imageposts/templates/rules.js` (what each template is for and draws), `frame.js` (shared drawing),
  `breaking.js`, `chat.js`, `quiz.js`, `mistake.js`, `top3.js`, `index.js` (one slide in its template),
  `previews.js` (the picker's pictures), `samples.js` (one post per template: previews and tests).
- `image_posts.template` (migration 12); `settings.imagePosts.template`.
- Design tools (Phase 09): `src/imageposts/spec.js` (format, guide, altText), `guide.js` (outline), `phone-floor.js` and `phone-check.js` (phone check),
  `single.js` (single picture and its export), `document.js` (slide ids, revisions, the switch), `store.js` (approval, undo), `src/web/api-imageposts.js`
  (routes), `src/media/cover-crops.js` and `cover-checks.js` (cover crops), `public/v2/strings/en.posts-design.js` (the words).
- A finished carousel design made outside the app (his PNG + JPEG per slide) goes in with `AI-PopUp-work/tools/app/`
  `import-post-preflight.mjs <post.json> --app <app folder> --out manifest.json` (files only), then
  `import-post-save.mjs <post.json> --app <app folder> --data <data folder> --op <id> --expected manifest.json --run-checks`
  (one replayable save; `--expected` is required; the live data folder is refused without `--allow-live`). Code:
  `src/imageposts/import-manifest.js`, `import-save.js`. The post is `saved_unchecked` until its checks pass and cannot be
  approved before that. An imported design is never edited or redrawn here: copy it to a template. The old
  `import-post.mjs` and `import-post-custom.mjs` (review 103's Tesla post went in with the first) are kept only for
  history and are not to be run.
- Tests: `test/imageposts-templates-*.test.js`, `test/slide-lines.test.js`; hooks, value check, edits and photos:
  `test/imageposts-hooks-value.test.js`, `test/imageposts-edits.test.js`, `test/imageposts-photos.test.js`,
  `test/imageposts-photos-api.test.js`, `test/imageposts-generate.test.js`.
- Design-tool tests: `test/imageposts-guide.test.js`, `test/imageposts-single.test.js`, `test/imageposts-single-guard.test.js`,
  `test/imageposts-phone-check.test.js`, `test/imageposts-document.test.js`, `test/imageposts-release.test.js`, `test/media-cover-crops.test.js`,
  `test/media-carousel-repurpose.test.js`, `test/posts-guide-view.test.js`, `test/posts-single-view.test.js`.
- Home → "Meri videos" also lists every video the app published (its chosen cover, each post's numbers), next to the
  files in data/uploads/my-videos (src/analytics/my-videos.js; `test/my-videos-app.test.js`).
