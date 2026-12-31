---
name: aipop-image-post
description: Make and check an image post in the app (carousel, short swipe guide of 6 slides, single picture, video cover crops, reel-to-card). Use when asked for a post picture, a guide, a one-picture post, cover options or carousel slides from a reel, and before editing src/imageposts. Holds the design-tools switch, hard vs advice checks, frozen imports and what is never posted.
---

# Image Posts: Carousel, Short Guide, Single Picture, Covers

An image post is slides plus a caption, drawn by the app (`src/imageposts/`) and approved by the creator on the Posts page. The design tools below add shapes and checks; they never post (`CLAUDE.md`: nothing publishes without the creator).

Two words carry the rules. **Hard** = the server refuses (409). **Advice** = shown on the page, never refuses and never approves.

## 1. Pick the shape, then the switch
| Ask | Shape | Where | Switch needed |
|---|---|---|---|
| Normal post | carousel, 4 to 9 slides | Posts → New post | no |
| Swipe guide | short guide, 6 slides | New post → "Short guide" (`shape: 'guide'` on `POST /api/image-posts`) | yes |
| One picture | single picture | slide menu "Make one picture from this slide" (`POST /api/image-posts/:id/single`) | yes |
| Cover options | three crops of one frame | `POST /api/renders/:id/covers` with `crops: true` (no button sends it) | yes |
| Slides from a reel | reel-to-card | automatic `carousel/` folder of the reel's export (`src/media/carousel.js`) | no |

The switch is Settings → AI → "Design tools for image posts" (`imagePosts.designTools`, off by default, `src/core/settings.js`). It is the creator's setting: ask before turning it on.
- **Off:** every screen is as before. Design routes answer 404 `design_tools_off`, and the `crops` key is ignored. No slide ids, undo list or approval copy are written (`designToolsOn` in `src/imageposts/store.js`).
- **Always on, switch or not:** only a carousel of 2+ pictures can be published (`assertCarousel`), and a guide's outline is checked before approve and publish (`assertGuideOutline`).

## 2. Words
Slide lines hold no emoji, no link and no invisible character (`src/imageposts/spec.js`). A news post names at least one source and every fact slide cites one (`sourceIds`). The app alone writes `format`, `guide`, `altText` and slide ids; a spec sent in cannot set them (`keepOwnKeys` in `src/imageposts/document.js`). Slide text in Hinglish follows `hinglish-script`.

## 3. Short guide
Six slides: cover, the first question (point), the examples (list), how to choose (compare), the caveat (point, always slide 5), the call to action (cta).
- **Hard outline** (`src/imageposts/guide.js`): exactly 6 slides; slide 5 is a point; a list sits before slide 5; a news guide cites its source on some slide; the last slide is a cta. The first miss is the answer. Approve and every publish route refuse a miss, and the value check lists each as critical.
- Written by the AI only, always in the classic look. With no AI key the make is refused; there is no template fallback (`src/imageposts/generate.js`). A rewrite stays a guide.
- A news guide is drawn with a Sources page the app adds: 7 pictures from 6 written slides.
- The source tag is drawn at 30 px on a guide and 24 px elsewhere (`src/imageposts/visuals.js`).
- **Phone check** (`src/imageposts/phone-check.js`, advice): each example, the caveat, the call to action and the source tag are read as they show on a phone 360 px wide. Text size there = drawn size ÷ 3, floor `PHONE_MIN_PX` = 10 (**PROVISIONAL**, still open with the creator; `src/imageposts/phone-floor.js`). Contrast is measured on the delivered JPEG decoded to 360×450 grey, floor `MIN_CONTRAST` = 3. It runs once when a guide is drawn with the switch on and is kept with the pictures it read; a changed picture or a changed limit makes the kept result stale.
- **Approve with small letters** (older look: "Approve anyway", `public/v2/features/posts/posts.design.js`) exists for the size item only. A hard miss has no anyway. A contrast miss is shown and stops nothing. The server itself never refuses on phone size.

## 4. Single picture (`src/imageposts/single.js`)
- Made from one slide of a ready, classic-look, not-imported post. Slide types: cover, point, stat, compare, list. No AI is asked.
- It copies the post's sources, caption and tags. Its short description (alt text, up to 420 characters) starts from the slide headline and is required to approve and to export.
- It is drawn as one picture: no footer dots, no Sources page. The post it came from is not changed (`madeFrom` is kept).
- **Export picture** writes `<day>_single_<id>` under the exports folder: `image.jpg`, `caption.txt`, `alt.txt`, `manifest.json` ("EXPORTED - NOT PUBLISHED"). A second press reuses a whole folder, replaces a damaged one, and leaves a folder that holds a foreign file alone.
- The creator posts it by hand, then uses Mark as posted. A single never goes to Instagram or Facebook: those routes refuse it (409).
- Make, undo and export are laptop-only (`src/web/phone.js`). The AI never rewrites a single.

## 5. Approval, touched files, undo
- Approve = a hash of the spec and every slide JPEG. A new caption or any slide edit takes the approval back and the post returns to review (`src/imageposts/store.js`).
- With the switch on, the approval keeps a copy of what the creator saw: caption, tags, each slide's text, the cover hook, plus the four revisions (source, design, caption, delivery: `src/imageposts/document.js`). The old copy stays until the next approval.
- A slide picture changed or missing on disk: approve, export and publish all refuse (409). The post keeps its approval (lead decision, 20 Dec 2026). The page does not say so yet.
- **Undo** takes back the last of 5 kept changes: the slides come back, the caption stays, the pictures are drawn again and the approval is gone. It needs the `specHash` of the page the creator looks at, else 409. Edits made while the switch is off are not recorded; the list is dropped.

## 6. Imported designs are frozen
`importStatus` (`src/imageposts/store.js`): none (made by the app), `legacy_unverified` (old importer, no manifest), `saved_unchecked` (checked import, its checks not passed yet), `verified`.
- A frozen design is never edited, moved, rewritten, undone, redrawn or made into a single. **Copy to a template** (`POST /api/image-posts/:id/copy-to-template`, `src/imageposts/import-convert.js`) makes a new editable post from its text; asking again returns the first copy.
- `saved_unchecked` cannot be approved; `POST /api/image-posts/:id/run-checks` runs the checks again.
- A **PNG-only** import (old importer, pictures with no text) has no stored spec: no Edit button, no copy ("no text the app can edit") and no new caption (409 "no slides yet"). This is a known open gap.
- Importing itself: `docs/POST-TEMPLATES.md`, "Code".

## 7. Cover crops and reel-to-card
**Crops** (`src/media/cover-crops.js`): close, medium and wide, three pictures of one frame of the take, drawn in the bold look on the take's own pixels (never enlarged, no cut-out). The eyes always sit under the band that holds the cover line. A frame already cover-sized gives one crop ("medium") with a note. Both checks below are advice; they never approve (`src/media/cover-checks.js`):
- **Eyes:** open at `eyes_open` ≥ 0.30. No eye detector is passed in the app today, so the answer is always "Eyes not checked yet. You decide."
- **Number:** the figure on the cover line must have the value and unit of the line that answers the hook. States: none, not checked (no claim to compare), refused, cut off, too small, ok. "Too small" = below `NUMBER_MIN_SIZE` = 9 × `PHONE_MIN_PX` = 90 px (**PROVISIONAL**, derived from the phone floor).
- Choosing a cover after approval holds the post until it is approved again (`src/media/cover-choice.js`).

**Reel-to-card** (`src/media/carousel.js`): export only, not an image post: no spec, no approval, none of the checks above. Slide 1 is the cover line, each scene keeps up to 170 characters (the last sentence with a qualifier or a figure is kept), recordings are skipped unless they have a screenshot or image, the last slide is the takeaway. `caption.txt` starts with the creator's Instagram caption. Per-slide `sourceIds` are returned but not drawn on the slides.

## 8. What the code does not do
- No design tool posts. A guide and a carousel can still be published by the existing publish buttons after approval; no design-tool code calls them (`test/imageposts-release.test.js`, zero dispatch).
- OCR is not wired: the phone check's OCR line always reads "not run".
- The eye detector is not wired (section 7); the cover maker has no crops button.
- The phone check looks at guides only. A carousel or a single gets none.
- `orphans`, `unseen` and `notRun` are kept in the phone result; no screen shows them.
- A PNG-only import cannot be edited, copied or given a new caption (section 6).
- A touched picture is refused but the page does not yet tell the creator.
- Real-data acceptance on the creator's own posts is still pending.

## 9. Before you hand it over
1. Open the post's Checks list. Done = every hard miss is fixed (none left) and every advice line is quoted to the creator in its own words.
2. For a single: open the exported folder and check the four files and the alt text.
3. Leave the post in review. Approve, Publish and Mark as posted are the creator's; say "ready to approve" in bold only when the hard checks are clean.
4. Tests for these rules: `test/imageposts-guide.test.js`, `test/imageposts-single.test.js`, `test/imageposts-phone-check.test.js`, `test/imageposts-release.test.js`, `test/media-cover-crops.test.js`.
