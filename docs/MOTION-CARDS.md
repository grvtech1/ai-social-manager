# Motion cards

An animated card as a point's clip, for what is not a web page: the 15 Oct video's B-roll stage,
now in the app. Each part comes in on a word you say (else the parts are spread over the point),
with a soft pop; what was missing or risky comes with a low buzz. Cards play in the clip half of a
split point, as a full-screen cutaway over your face (they rise from the bottom and slide down to
leave), or as the whole frame in a video without a presenter, on the laptop and in the cloud render.

| Kind | What it shows | Parts timed on words |
|---|---|---|
| **Big date or number** | A small line above, the big text ("18 July"), a line under it | the big text |
| **Rules list** | Rules as a source lists them, a red cross on each; one marked *missing* arrives dashed in amber with its tag ("Likha hi nahi tha") and a shake | each rule; the tag |
| **Timeline** | Two to four dates on a line, lit as you say them; the line fills towards them; an amber bracket for the gap between two ("~2 mahine") | each date; the bracket |
| **What AI can reach** | Tiles round an AI agent, wires growing to them; a *risky* one turns red; a warning pill last ("Information leak") | each tile; red; the warning |
| **Quote from a source** | A source's sentence word for word under a big quote mark; a yellow highlighter sweeps it line by line as you speak (dark words on yellow); who said it, optional | the sentence |
| **Closing question** | Your question (one `*word*` in the accent colour), the call to comment, the video's sources under it | the question |

Only write what the sources say: a card is a fact on screen like any other. The source named on
screen is the one you pick (else the point's own source line). A quote card must name its source,
and its words are checked against that source's saved text when you save it (and again in QC).
It stands in for the real page when a page cannot be captured (paywall, bot check) or its line is
not on the capture — the storyboard makes that switch by itself (docs/AI-EDIT.md).

## Using it (Studio → Layout & media → a point → **Motion…**)

1. Choose the kind; fill in its parts (limits: 2–5 rules, 2–4 dates, 2–6 tiles).
2. For each part, choose the word it comes in on (from the point's narration), or leave it to be
   spread over the point.
3. Face-first videos: half screen (you on top, the card below) or full screen.
4. **Preview** shows three frames and anything that does not fit; **Use this card** saves it and
   the video renders with it.

## Checks

- The Studio refuses a card that is not valid (missing parts, a bracket between dates that do not
  exist) or a word that is not in the point's narration.
- **QC `motion.fit`** warns when a line was too long for its card (it is drawn smaller): shorten it,
  or show the point full screen.
- **QC `motion.quotes`** fails a quote card whose words are not in its source's saved text (a
  misquote); a source with no saved text is a manual check.

## How it is drawn

`src/media/motion-cards.js` times the parts (`motionTimes`) and renders the frames;
`src/media/motion-svg.js` draws each kind as SVG at any time t. Sizes follow the width of the
content area (readable on a phone), and each kind fits its own height. The moving background is
drawn every 0.25 s and the card over it each frame (about 45 ms a frame at 1080×1920); frames go to
FFmpeg with the render's own encoder settings (`frame-encode.js`).

Page highlights can also be a **box** (a glowing outline round a button or a link, "Submit a Tip",
with a pop) instead of the highlighter: choose it per line in the page picker.

## Code and tests

| Part | File | Tests |
|---|---|---|
| Timing, frames, clips, stills | `src/media/motion-cards.js` | `test/motion-cards.test.js` |
| Drawings of the six kinds | `src/media/motion-svg.js` | `test/motion-cards.test.js` |
| Schema, Studio action, render, QC | `package-schema.js` (`motionSchema`), `presenter-actions.js` (`setSceneMotion`), `render.js`, `qc/checks.js` | `test/motion-render.test.js` |
| API (save, preview) | `src/web/api-presenter.js` | `test/page-broll-api.test.js` |
| Studio picker | `public/js/views/motion-card.js` | browser smoke check |
