# AI PopUp app: research review + gaps (11 Oct 2026)

Everything here was checked against the app's own data (`data/app.db`, logs) and code, not guessed.

## 0. The biggest gap: nothing has reached viewers yet

| In the app now | Count |
|---|---|
| Published | **0** |
| Waiting for your review | 9 |
| Approved | 1 |
| In production | 14 |
| Failed jobs (24 h) | 8, all script jobs |

The app has many features, but no video has gone out. Without posts there are no numbers, so Results and the learning loop have nothing to learn from.

**Rule from now on:** finish → review → post before building anything new. Video 3 (46 or the new 48) and the avatar (47) are ready to post.

## 1. Research section: review

### What already works
- 15 sources (OpenAI, Google, Hugging Face, NVIDIA, GitHub, The Verge, TechCrunch, Ars, MIT TR, Inc42, MediaNama, ET, Mint, Indian Express) are read every day without errors.
- Evidence is kept with links. Claims are labelled (confirmed, company claim, rumour), and every score comes with written reasons.

### Problems: quality

1. **The top topics are English headlines of US tech news.** They are not in your audience's language or angle.
   - Today's top 15 include "NVIDIA RTX Spark Windows PCs", "AI disqualification … Nikon Small World winner" and "Into the Omniverse".
   - For a student or working professional in India these give no reason to watch.
2. **Relevance is measured by an English keyword list.** Every topic starts at 0.4, and one word like "video" or "app" adds 0.3. That is how an unrelated story reaches 0.7.
   - Nothing checks whether a feature is available in India, the price in ₹, or Hindi support.
3. **Company PR gets the highest trust.** The companies' own blogs count as "primary" sources, so vendor announcements rise to the top.
   - Examples: NVIDIA's Omniverse post and an OpenAI customer story (Asana).
   - Independent coverage is not required.
4. **Your winning formula is not in the score.** The competitor teardown shows what works: what it means for **you**, a **fix** inside, a **"why" question**, and a danger or power angle. None of these is counted.
5. **"Demand" comes from Hacker News**, a developer audience in the US. It says little about Hinglish shorts in India.
6. **Topics cannot be reframed into your style.** That step needs the AI provider, which returns HTTP 429 (see 2.1), so topics stay raw headlines.
7. **There is too much clutter.** 234 candidate topics are open, which makes the page 34,783 px long. 127 have already expired.
8. **One research run from 9 Oct is stuck on "running".** It never finished and is not marked failed.

### Problems: UX
- There are six tabs: Ranked topics, Idea inbox, Competitor watch, Evidence, Sources, Runs.
- The labels are technical ("editorial recommendation", "confidence low", "vendor claim").
- The way from picking a topic to making the video is not clear.

### Improvements (in priority order)

| # | What | Why |
|---|---|---|
| R1 | Show **5 picks a week**, not 234: the rest go to an archive, and news expires after 72 h | One look shows what to make |
| R2 | **Audience-fit filter:** keep company news only if it changes something for users in India (available in India, free, Hindi, ₹ price) | Removes US-only and corporate news |
| R3 | Reframe every pick into your format: **Hinglish hook question + "aapke liye kya badla" + fix/steps + sources + one English line for the screen** (free Gemini) | Ideas you can make straight away |
| R4 | Company PR counts fully only when an independent source confirms it | Facts stay solid |
| R5 | Demand from **YouTube India** (Hindi/Hinglish shorts, last 7 days) and **Google Trends India**, shown as one plain sentence ("similar shorts: median 1.2 lakh views") | The signal of your real audience |
| R6 | "**Ye chal raha hai**" (replaces Competitor watch): the niche's top shorts and *why* each works | Inspiration with a reason |
| R7 | Evidence as one line: "Sources: Google blog (official) + The Verge (independent) ✓" | No technical labels |
| R8 | **One button: "Video banao"** → the script starts with the same angle | Idea to script in one click |
| R9 | Clean up stuck runs on their own; show research health as one line | Reliability |

## 2. Other gaps (quality-wise)

### 2.1 Script and content: most important
- **Why scripts fail:** OpenAI returns HTTP 429 (no credit or a rate limit). The app showed only "error".
  - Fixed in code, with tests: the real reason and the next step now show, and a "no credit" error is not retried pointlessly.
  - Needed from you: a **free Gemini key** (AI Studio, no card), then an app restart.
- **No fallback:** when the provider fails, the script just fails.
  - Fix: Gemini free → GitHub Models free → the app's own template, so you always get at least a draft.
- **The spoken-Hinglish rules don't run on their own.** Varied rhythm, "aap", and your own markers (Actually / Because / Theek hai?) are checked by `script-check.mjs`, but the app does not run it on generated scripts.
  - Fix: score every script and show "AI jaisa lag raha hai" lines.
- **Hook library:** keep the working hooks from the teardown ("Please don't…", "Why…?", "aapka X risk mein") as templates.

### 2.2 Video quality
- Tonight's best work lives **outside the app**, in `AI-PopUp-work/tools`: speed map (thinking pauses played faster), motion B-roll from real pages, sound/lip-sync checks, the Kaggle CPU build.
  - The app's own render path does not have them. Bring them into the app so every video gets them.
- **Sound gaps from the edit itself:** `render_edit` leaves a 1-frame audio gap at each cut. Today `speed_map` hides it; fix it at the root.
- **Quality gates** before every review: `sound_check` (no dropouts, no timestamp jumps), lip-sync equal to your raw footage, loudness, and a check of skin colour against the source.

### 2.3 Avatar route
- v7 is ready. Remaining: lip texture (a little smooth) and teeth in a few frames.
- Reusable in one command: script → narration → mouth model (Kaggle GPU) → restorer → build (Kaggle CPU).

### 2.4 Publishing and Results
- Accounts are not connected (Export-only mode). That is fine, but each export needs a reminder to post plus a simple way to enter the numbers after 72 h.
- Results stays empty until the first post.

### 2.5 Reliability
- Jobs only run while the PC is awake. The Operations page shows many missed-time gaps.
  - Run research after the PC wakes, and show its last run in plain words.
- Several fixes from tonight (scripts, sound) need the app restarted.

## 3. Design C: plan to bring it into the app

1. **Base:** Inter Tight, white and black with one violet (#5B3DF5), the new top menu (Home · Videos · Ideas · Results), Settings behind an icon, and Emergency stop moved into Settings.
2. **Home:** "Aaj ka kaam" with the next step in a big heading, one button, the 5-step track, and running videos with thumbnails.
3. **Videos and the video page:** a stepper (Script → Record → Edit → Review → Post) with one main button per step.
4. **Ideas** (research per section 1) and **Results**.
5. **Settings** in 5 groups instead of 13 tabs, plus the phone layout (tab bar at the bottom).

Each step is tested (`npm test`) and checked with screenshots. Nothing currently working will be lost.

## 4. Done on the night of 11 Oct (not committed yet)

| What | Where | State |
|---|---|---|
| Design C phase 1: top menu (Home · Videos · Ideas · Results + Settings icon), phone tab bar, new **Home** ("Aaj ka kaam": the next step, one button, the 5-step track, running videos), Settings links with Emergency stop moved there; all old pages and links still work | `public/index.html`, `public/js/app.js`, `public/js/views/home.js`, `public/js/views/setup.js`, `public/css/app.css` | Screenshots: `docs/design/screens-c/` |
| Scripts never fail just because of no credit: a free **Gemini** key (or a GitHub Models token) in Setup → Secrets is used automatically when the main provider has no credit, is rate-limited or unreachable | `src/ai/llm.js`, `src/core/secrets.js`, settings `ai.freeFallbacks` | 8 new tests |
| The real reason for script errors is shown (no credit vs rate limit). A "no credit" error is not retried pointlessly, and Retry-After is respected | `src/ai/openai-compatible.js`, `src/jobs/queue.js` | 7 new tests |
| Fixed in review: the new top-bar Emergency stop banner released the stop without asking | `public/js/app.js` | |

- **Tests:** full `npm test`: 356 of 356 pass.
- **To see it:** stop the app and start it again (`scripts\stop.ps1`, then `scripts\start.ps1`).
- **Still open:**
  - Many older pages use inline `style="…"`, which the CSP (`style-src 'self'`) silently drops, so some layouts are off. Move them to CSS classes page by page.
  - Ideas (research R1–R9), the video stepper and Results in design C are the next phases.
