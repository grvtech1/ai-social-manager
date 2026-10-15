# Real web pages as B-roll (page B-roll)

A point of the video can show the real page it talks about (a news article, a report, a police
website) in a browser card: the camera moves to each line as you say it, a highlighter sweeps under
the words, stamps land ("Spam folder", "Unacceptable") and the source is named on screen. Optionally
the clip re-creates what a source says was done on the page: text typed into one of its form
fields and a button pressed. Added 15 Oct 2026 (it replaces the hand-made B-roll of the 15 Oct video).

## Using it (Studio → Layout & media → a point → **Web page…**)

1. **The page.** Pick one of the script's sources (or give a public web address) and **Capture
   page**. "Start the capture at" takes a heading or a line, so a long article starts where the
   point is. A page captured before can be picked again.
2. **Lines to highlight.** Click the first word, then the last word of a line on the captured page
   (up to 4). Each can start on a word you say; otherwise they are spread over the point.
   **Stamps** (up to 2) land after a highlight.
3. **Typing and a click (optional).** Choose *the form field to type into*, click its box, and write
   the text **as the source quotes it**. Choose *the button to press* and click it (or its first and
   last word); a stamp beside it says what happened ("Submitted"). The clip is then tagged
   **Re-creation** in its browser bar: the live page was only captured, never filled in or sent.
4. **How it plays.** Face-first videos: half screen (you on top, the page below) or full screen (the
   page over your face, your voice goes on). Photos on the page (avatars and photo backgrounds
   too) and form fields the live page filled in (today's date) are hidden by default; the emails,
   phone numbers and IP addresses the app finds always are. It can miss some (text drawn as a
   picture, a face in a site's own artwork), which is why the next step exists.
5. **Privacy look.** Tick that no private person's name, email, phone number or face is readable.
   QC holds the video until a captured page has had this look; turning off "hide the photos" or
   "empty filled-in fields" asks for the look again.
6. **Preview**, then **Use this page**: three frames as it will play, and any line, field or button
   that is not on the page. The video renders with it straight away.

## What the capture does, and never does

- A clean browser profile each time (Edge or Chrome on this PC; `ASM_BROWSER` overrides), headless,
  no cookies or logins from your own browser. The profile is deleted afterwards.
- A cookie banner is **declined** when it has a button that says so; nothing is accepted.
- It never types into, submits or signs in to the live page, and never works around a bot check:
  a page behind a bot wall fails with `capture_blocked` (use a quote card instead).
- Every connection the page makes (its frames, workers and WebSockets too) goes through the
  capture proxy in the app (`capture-proxy.js`): each host is looked up once, anything on this PC
  or a private network is refused, only ports 80/443 are used, and the proxy connects to the very
  address it checked (no DNS rebinding). Requests are also screened as the page makes them, and the
  address is checked before the page opens and after its redirects. No direct UDP (WebRTC).
- The browser is driven over a private pipe, not a DevTools port, and exits when the app does.
  The page is read from a JavaScript world of its own, and what it returns is clipped to the
  captured region and capped.
- A paired phone can use captured pages but cannot start a capture (it runs a browser here).
- One capture at a time. The still (`data/uploads/pages/<id>.png`, 2 px per CSS px) is kept with its
  word map in the asset's `meta_json`: words with boxes and blocks, form fields (box, kind, filled),
  buttons (box, label), photos and the emails/phone numbers found.

## How it is drawn (src/media/page-motion.js, page-typing.js)

- The still is decoded once; each frame samples it through the camera (bilinear, from a half-size
  copy when zoomed out) and is piped to FFmpeg with the render's own encoder settings, so the clip
  joins the others without re-encoding. The same code runs on this PC and in the cloud render.
- The camera frames each line (with its column when that fits) a moment before its highlight, keeps
  the previous line in view when the two are close, never leaves the page, and pushes in slowly while
  it holds. With a re-creation it frames the field, then the button.
- Typing: the cursor comes in and clicks into the field (focus ring), the letters appear behind a
  caret at a typist's pace (faster when the point is short: the text always finishes), then the
  cursor presses the button and its stamp lands beside it.
- Sounds (face-first videos with sound effects on): a whoosh as the page comes in, a pop per stamp,
  soft key ticks while typing (at most one every 0.1 s) and a click per cursor click.
- Layout changes slide (0.4 s, eased): a split point's clip half rises from the bottom while your
  frame moves up into the top window; a full-screen page rises over your face and slides down to leave.

## Checks

- **QC `privacy.media`**: fails until the captured page has had the privacy look.
- **QC `pages.highlights`**: warns about any highlight, form field or button that was not found on
  the page (the render skips it and goes on).
- The Studio refuses a highlight, field or button that is not on the capture, and a start word that
  is not in the point's narration.

## Cloud render

The capture and its word map travel in the cloud job like any other file of the video
(`files/<id>.png`, the asset row with `meta_json`); the packed app code includes the page modules.

## Limits

- Paywalls and bot checks block some sites: there is no way around them, by design.
- A page is a still: video players, maps and animations on it do not move.
- The highlight matches the page's own words (quotes, dashes and case do not matter); a line split by
  a link or a footnote still matches, a paraphrase does not.

## Code and tests

| Part | File | Tests |
|---|---|---|
| Browser over CDP (pipe) | `src/media/cdp.js` | `test/page-capture.test.js` |
| Capture proxy | `src/media/capture-proxy.js` | `test/capture-proxy.test.js` |
| Capture + guard | `src/media/page-capture.js` | `test/page-capture.test.js` (live: `ASM_TEST_BROWSER=1`) |
| Words, phrases, private details | `src/media/page-text.js` | `test/page-text.test.js` |
| Camera, highlights, stamps, frames | `src/media/page-motion.js` | `test/page-motion.test.js` |
| Pixels (decode, blur, sample, overlay, highlighter) | `src/media/page-pixels.js` | through `test/page-motion.test.js` |
| Typing, cursor, re-creation tag | `src/media/page-typing.js` | `test/page-typing*.test.js` |
| Schema, Studio action, render, QC | `package-schema.js`, `presenter-actions.js`, `render.js`, `qc/checks.js` | `test/page-broll.test.js` |
| API (capture, page data, save, preview) | `src/web/api-presenter.js` | `test/page-broll-api.test.js` |
| Slides between layouts | `src/media/split.js` | `test/layout-slides.test.js` |
| Cloud job | `src/cloud/bundle.js` | `test/cloud.test.js` |
