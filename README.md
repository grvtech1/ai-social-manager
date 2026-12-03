<div align="center">

# AI PopUp · local AI social media manager

**Research → script → record → AI Edit → render → checks → your approval → YouTube · Instagram · Facebook → numbers**

A Windows app that runs one creator's whole short-video and carousel workflow (@aipop_up) on his own PC, with a
browser dashboard and a phone view. Nothing goes public without your approval, and the default cost is ₹0.

<img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white">
<img alt="SQLite" src="https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white">
<img alt="Tests" src="https://img.shields.io/badge/tests-run%20npm%20test-2ea44f">
<img alt="Default cost" src="https://img.shields.io/badge/default%20cost-%E2%82%B90-f5c400">
<img alt="Windows" src="https://img.shields.io/badge/runs%20on-Windows-0078D6">
<img alt="Your data" src="https://img.shields.io/badge/data-stays%20on%20your%20PC-6c47ff">

<img src="docs/readme/phone.jpg" alt="The app on a phone (v2): Today with the next step and the pipeline, a scheduled video with its platform status, and Image posts" width="100%">

</div>

**Ek nazar mein:** Research (20 feeds) → Ideas (har hafte top picks) → Script (bina key ke template, ya AI) →
AI Edit (facts, storyboard, takes) → Render (laptop ya free Kaggle GPU) → QC checks + aapki approval → YouTube,
Instagram aur Facebook par publish, aapke chune hue cover ke saath → Results aur "Meri videos" mein numbers → agla idea.
Videos ke beech mein image posts (carousels): 5 templates, 3 hooks, value check aur asli photos. Sab kuch aapke laptop
par, data sirf aapka; default kharcha ₹0.

**Contents:** [What's new](#whats-new-3-dec-2026) · [Features](#features) · [Screenshot tour](#screenshot-tour) ·
[Post templates](#post-templates) · [How it works](#how-it-works) · [Safety and trust](#safety-and-trust) ·
[Quick start](#quick-start-windows-powershell) · [Configuration](#configuration) · [Folders](#folders) ·
[Tests](#tests) · [Docs](#docs) · [License](#license) · [Changelog](CHANGELOG.md)

---

## What's new (3 Dec 2026)

Live on `main` since 2 Dec (9822086). The full list, with commit ids, is in [CHANGELOG.md](CHANGELOG.md).

| | Change | What you notice |
|---|---|---|
| 🧊 | **Exact 3D range preview** | A 3D reel part can be previewed on its own, exactly as it will render; Review findings point at the rendered part; a timing receipt ties the render to its timeline (24 Nov) |
| 🤖 | **AI edit suggestions (R5)** | The AI proposes caption and take changes you accept item by item, with the diff of each change; strict rules keep the hook, the call to action, numbers and names safe. Off by default (25 Nov) |
| 🔁 | **Safer publishing** | A Reel or Facebook post is never sent twice; an unconfirmed Facebook send goes again only after your confirm step; a dead Instagram container gets one fresh retry; Retry keeps a future time slot; a manual-check panel always has a way out (25-29 Nov) |
| 🔑 | **Instagram connect** | Paste an Instagram token when the login button cannot finish; the connect page works over HTTPS (28 Nov) |
| 🌙 | **Dark mode follows Windows** | The app switches with the Windows theme, live (28 Nov) |
| 📰 | **News and Ideas fit the channel** | Today's picks show their age and fit the channel's topics; Settings use plain labels, Ctrl+K search and 12-hour India time (29 Nov) |
| 🎙️ | **Record page** | Bigger script text, with the next line shown (29 Nov) |
| 📱 | **Phone fixes** | Settings selects that fit a phone screen; Today keeps each step's Open link; the video page uses the full width (27-30 Nov) |
| 📺 | **Series page (off by default)** | A read-only page for the "AI andar se" episodes, switched on with `risoReels.enabled` (1 Dec) |
| 📊 | **Facebook numbers** | The app no longer asks Facebook for Reel reach, which Facebook refuses (2 Dec) |

## Earlier (18 Nov 2026)

| | Change | What you notice |
|---|---|---|
| 💬 | **Comment → DM** | A published second Meta app sends the DM as a tappable link button; every-comment mode added; a rule can target an image post as well as a video (20–23 Oct) |
| 🎬 | **Retention editing** | The first second opens on a result clip (cold open); captions grow on the spoken word; the hook is checked before you record (23 Oct) |
| 🔒 | **Screen tutorial: private details blurred** | Windows OCR covers emails, phone numbers, API keys and your own words with a frosted blur in every screen recording; a Screen check panel shows what was blurred (24 Oct) |
| 🎙️ | **Poori AI video** | One button runs the full pipeline: voice on Kaggle (IndicF5), ElevenLabs or Kokoro, then storyboard, optional AI clips and render — approval at every step (24 Oct) |
| 🎨 | **Three card styles** | Blue & White, Pink Vivid and Neo-Pop; the topic's kind picks the style automatically; captions now use Inter ExtraBold with a 7 px outline (24 Oct) |
| ✅ | **QC: taste override, AI Edit first, dark mode** | A taste check that blocks a video you like can be overridden with a one-line reason; AI Edit is now the first Studio tab; dark mode follows the device; Home shows how many videos are waiting to be recorded (24 Oct) |
| ✨ | **Motion effects** | Word-anchored on-screen effects (kinetic word, dot-grid, code card, huge strike, countdown flip); SVG with optional 3D via three.js; approved per video in Studio → Effects |
| 🏭 | **R3 reel engine** | A 3D reel engine for authored spec reels (three.js, Chrome, Rhubarb mouth-sync, per-window content keys); off by default; switch on in Settings → Reel engine (7 Nov) |
| 🤖 | **AI compare** | The same script, storyboard or comment task sent to 2–3 free AIs at once; results shown blind (A / B / C); your pick trains the per-task AI choice shown in Settings → AI → scoreboard |
| 📰 | **Newsroom template** | A dark, brand-coloured layout with a company logo plate, photo headline and Confirmed vs Not-stated fact-check slides; the AI writes it like Breaking News |
| 📢 | **Publish everywhere** | One button queues an approved image post to Instagram and Facebook together; already-posted platforms are skipped so a re-press is always safe |
| 🧠 | **Gemini 4 Hydrogen default + new fallbacks** | Gemini 4 Hydrogen is now the default free AI; the default fallback is openrouter, and Groq and Cloudflare are available as optional free fallbacks |
| 🖥️ | **v2 UI (opt-in)** | A new "Reel Pop" design system; try it at `/?ui=2` or set `ui.version: 2` in Settings |

Everything since 4 Oct is in [CHANGELOG.md](CHANGELOG.md).

---

## Features

✅ works today · ⚠ needs your own account or key · Keys go only in **Settings → Secrets** (encrypted on this PC).

### Plan and research

| Feature | What it does | Needs |
|---|---|---|
| Research | 20 news feeds plus demand signals (Hacker News, YouTube search); evidence saved per topic; scoring with an India bonus and a US-hardware-only penalty | ✅ nothing (YouTube search: free Data API key) |
| Ideas | Weekly top picks as cards, the rest archived | ✅ |
| Calendar | Plan by series and content mix | ✅ |

### Script and record

| Feature | What it does | Needs |
|---|---|---|
| Scripts | Template idea bank with no key, or AI (Claude, an OpenAI-compatible model, or free Gemini). Every script carries delivery directions and fits your measured speaking pace | ✅ AI optional |
| Script checks | Spoken-Hinglish quality report, hook options, lines that end without a verb, hype and invented-experience checks that understand Hinglish and Hindi | ✅ |
| Recording | Test-take check before you record, teleprompter with delivery cues, recording card per point | ✅ |
| Captions | Word-timed Hinglish captions from Deepgram Nova-3 (romanised offline), Whisper or an estimate; no lone last-word captions | ✅ (Deepgram: free credit, no card) |
| Voice | Free local Kokoro voice; Windows, Piper, OpenAI and ElevenLabs voices are optional | ✅ |

### Edit and render

| Feature | What it does | Needs |
|---|---|---|
| AI Edit | Six steps: facts against the sources, Facebook cut (Reels up to 90 s), storyboard, recording card + prompter, takes (transcribed, chosen from the words, joined between words), quick look. You change the edit in words; it learns from your decisions | ✅ free Gemini by default |
| Editing | Word-timed pop-ups, title behind the head, face / split layouts, punch-in on jump cuts, cleaner sound and smoother joins, your face measured in each take | ✅ |
| B-roll | Real web pages and motion cards with sliding layouts, Pexels stock clips, Veo shot briefs for AI clips that play under your face | ✅ (Pexels key optional) |
| Studio look | Your own studio photo behind you, matched to the light of your room | ✅ |
| Render | Local FFmpeg, 1080×1920; a free Kaggle T4 GPU with the laptop as fallback; AI voice clean-up on the GPU | ✅ (Kaggle token for the GPU) |
| Covers | Real-frame Shorts / Reels covers (classic and pro looks), approved together with the video and sent when publishing | ✅ |
| Motion effects | Word-anchored on-screen effects (kinetic word, dot-grid, code card, huge strike, countdown flip); SVG with optional 3D via three.js; approved per video in Studio → Effects | ✅ |
| R3 reel engine | 3D authored reels (spec → gated 1080×1920 mp4): Chrome + three.js rendering, Rhubarb mouth-sync, per-window content keys; off by default; switch on in Settings → Reel engine | ✅ (Chrome, Rhubarb, Python; `engineReels.enabled: false` by default) |

### Posts (image carousels)

| Feature | What it does | Needs |
|---|---|---|
| Posts | AI News, AI Trick and Office Hack carousels between videos; one draft a day by itself (at most 3 waiting); up to 10 sources per post; comparison tables; your photo on the cover | ✅ free Gemini |
| Templates | Auto, Classic, Breaking News, Chat Screenshot, Guess Karo (Quiz), Galti vs Sahi, Top 3 Countdown, Newsroom, each with a live preview in the picker | ✅ |
| Hooks + value check | Three hooks scored, best on the cover; an 8-point value check with one automatic rewrite for a critical miss | ✅ |
| Real photos | Wikimedia Commons search with free licences only and the credit on the slide | ✅ |

### Review and publish

| Feature | What it does | Needs |
|---|---|---|
| QC + approval | Automatic checks per video; a failed check blocks approval, a warning needs your tick. Human-only is on: only you approve | ✅ |
| YouTube | Upload with your cover as the thumbnail; public counts and status checks with a Data API key | ⚠ Google OAuth desktop client |
| Instagram | Reels with your cover and carousels; a 30-minute video link when Instagram cannot take the upload | ⚠ Meta app |
| Facebook Page | Reels with your cover, image posts, a longer Facebook version of videos past Reel length, Reel numbers | ⚠ Facebook app + Page token |
| Apply cover | New cover for a video already live on YouTube / Facebook; one press at a time, 60 s cooldown per post | ⚠ as above |
| Publish everywhere | One button publishes an approved image post to Instagram and Facebook together; already-posted platforms are skipped | ⚠ Meta app |
| Export | Package with video, captions, cover, platform text, sources and checklist; a weekly bundle every Sunday at 19:00 | ✅ |
| Modes | **Export only** (default), **Publish approved**, or **Auto** (off by default, strict limits) | ✅ |

### Numbers

| Feature | What it does | Needs |
|---|---|---|
| Results | Snapshots at 24 h, 72 h and 7 days; YouTube Analytics or public counts; Instagram insights; Facebook Reel numbers; a form for anything missing. Missing numbers are shown as unavailable, never guessed | ✅ once you post |
| Published links | Track posts made outside the app; their numbers refresh by themselves | ✅ |
| Meri videos | Home shows your posted videos with YT / IG / FB numbers | ✅ |
| Learning | Weekly report, experiments, comparison only within one platform | ✅ |

### Phone and operations

| Feature | What it does | Needs |
|---|---|---|
| Phone | The dashboard on your phone over Tailscale, with one-time pairing | ⚠ Tailscale |
| Telegram | Alerts on review, failure and publish | ⚠ bot token |
| Operations | Job queue with time limits and a watchdog, **emergency stop**, publishing and paid-AI pauses | ✅ |
| Backups | Daily at 02:30 (10 kept); every backup is unpacked aside and checked; a damaged one is never restored | ✅ |
| Shortcut | An **AI PopUp** shortcut opens the dashboard in its own window | ✅ |

---

## Screenshot tour

The v2 interface on 3 Dec 2026 (light theme, 1440 px), from the real data. Taken with `scripts/smoke/screens.mjs --ui 2` (a read-only copy; nothing runs or publishes).

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/today.jpg" alt="Today: the one next step with its main button, the pipeline counts and what is ready to publish" width="100%"><br>
<b>Today</b>: the one next step and its button, the pipeline from Idea to Live, and what is ready to publish.
</td>
<td width="50%" valign="top">
<img src="docs/readme/videos.jpg" alt="Videos: a scheduled episode with its cover, chapters and the YouTube, Instagram and Facebook status" width="100%"><br>
<b>Videos</b>: every video with its stage; a scheduled one shows its time and the status on each platform.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/checks.jpg" alt="A video in review: checks passed, warnings to accept and the checks only the creator can tick, with the sources" width="100%"><br>
<b>Videos → Checks</b>: what passed, what to accept and what only you can tick (sources, AI disclosure). Nothing publishes before your approval.
</td>
<td width="50%" valign="top">
<img src="docs/readme/ai-edit.jpg" alt="AI Edit: six steps, facts checked against the sources, the Facebook cut and the storyboard" width="100%"><br>
<b>AI Edit</b>: facts against the sources, the Facebook cut, a storyboard per point, then the recording card and the takes.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/image-posts.jpg" alt="Image posts: carousels by status, Your turn, Ready, Published and Needs fix" width="100%"><br>
<b>Image posts</b>: carousels by status; J / K moves between them, Enter opens one.
</td>
<td width="50%" valign="top">
<img src="docs/readme/image-post.jpg" alt="An image post: the published Warren Buffett carousel with its slides, credited photo and caption" width="100%"><br>
<b>Image post</b>: the slides, the credited photo and the caption, published to Instagram and Facebook together.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/ideas.jpg" alt="Ideas: today's picks from AI and tech news with their age, the source and Start, Later or Drop" width="100%"><br>
<b>Ideas</b>: today's picks from news up to 7 days old, with the source and a warning when only one source has it.
</td>
<td width="50%" valign="top">
<img src="docs/readme/stats.jpg" alt="Stats: this week's lesson from the numbers and the best video of the last 7 days" width="100%"><br>
<b>Stats</b>: a weekly lesson from your own numbers; YouTube, Instagram and Facebook views are never added together.
</td>
</tr>
</table>

Menu: **Today · Videos · Ideas · Inbox · Calendar · Image posts · Stats · Automations · ⚙ Settings** (a top bar on the laptop,
a bottom bar on the phone). Ctrl+K searches everything. The older v1 pages still open with `/?ui=1`.

---

## Post templates

<img src="docs/readme/templates.jpg" alt="Six carousel covers: Breaking News, Chat Screenshot, Guess Karo quiz, Galti vs Sahi, Top 3 Countdown and Office Hack" width="100%">

| Look | Suits | The story it tells | Its own slides |
|---|---|---|---|
| **Breaking News** | AI News | A newspaper look with a red BREAKING bar: what happened → how → the lesson. Cover with a news photo and the person in it | timeline, quote, stat, lesson |
| **Chat Screenshot** | AI Trick, Office Hack | A phone chat: the wrong reply → the prompt → the AI's right reply, for everyday messages | chat, prompt, steps |
| **Guess Karo (Quiz)** | all | A yellow-black game show: a question with A / B options on the cover, the answer next. Comments grow | answer |
| **Galti vs Sahi** | AI Trick, Office Hack | Three mistakes in a wrong reply, then the right reply and the prompt | example, prompt, steps |
| **Top 3 Countdown** | all | A new colour on each slide: #3 → #2 → #1, for comparisons and "kaunsa lein" | rank |
| **Newsroom** | AI News | Dark brand-coloured layout: a company logo plate, a big photo headline, stats, people cards and a Confirmed vs Not-stated fact-check in the brand's accent colour | timeline, quote, stat, fact |
| **Classic** | all | The first look: gradient cover, white cards | point, list, steps, prompt, stat, compare, table |
| **Auto** | all | Picks a look that suits the post's kind | |

Every look starts with the cover and ends with a call to action; real screenshots (`shot`) and lists fit in all of them.

How the AI writes them, the photo rules and the code: [docs/POST-TEMPLATES.md](docs/POST-TEMPLATES.md).

---

## How it works

### The parts

```mermaid
flowchart LR
    B["Browser dashboard<br/>public/ · 127.0.0.1:8787"] --> S["Node server<br/>src/server.js · src/web/"]
    P["Phone over Tailscale<br/>one-time pairing"] --> S
    S --> DB[("SQLite<br/>data/app.db")]
    S --> Q["Job queue + worker<br/>src/jobs/"]
    SC["Scheduler<br/>research, drafts, snapshots, backups"] --> Q
    Q --> R["Research<br/>src/research/"]
    Q --> SCR["Scripts + AI<br/>src/scripting/ · src/ai/"]
    Q --> M["Media, AI Edit, render<br/>src/media/ · FFmpeg"]
    Q --> K["Kaggle GPU<br/>src/cloud/"]
    Q --> IP["Image posts<br/>src/imageposts/ · resvg"]
    Q --> QC["QC<br/>src/qc/"]
    Q --> PUB["Publish<br/>src/publishing/"]
    Q --> AN["Numbers<br/>src/analytics/"]
    Q --> N["Telegram<br/>src/notify/"]
    Q --> RE["Reel engine<br/>src/reels/"]
    PUB --> YT["YouTube"]
    PUB --> IG["Instagram"]
    PUB --> FB["Facebook Page"]
    SEC["Secret store<br/>DPAPI · data/secrets/"] -.-> Q
```

### A video, from idea to numbers

```mermaid
flowchart TD
    A["Daily research<br/>feeds + demand signals"] --> B["Ideas: weekly top picks"]
    B -->|you pick one| C["Script<br/>template or AI + quality report"]
    C --> D["AI Edit before recording<br/>facts vs sources · storyboard · recording card"]
    D --> E{"How is it made?"}
    E -->|your recording| F["Takes transcribed<br/>best words chosen, joined between words"]
    E -->|voice| G["Kokoro or a chosen voice"]
    E -->|AI twin| H["Twin tooling<br/>always labelled as AI"]
    F --> I["Render 1080×1920<br/>captions, pop-ups, B-roll, motion effects, cover"]
    G --> I
    H --> I
    I --> J["Automatic QC checks"]
    J --> K{"Your review"}
    K -->|send back| C
    K -->|approve| L["Publish or export"]
    L --> M["Numbers at 24 h · 72 h · 7 d"]
    M --> A
```

### An image post (carousel)

```mermaid
flowchart TD
    A["Make post<br/>AI News · AI Trick · Office Hack"] --> B["Template<br/>Auto picks one that suits the kind"]
    B --> C["The AI writes the slides<br/>+ 3 cover hooks + a photo idea"]
    C --> D["Hooks scored<br/>the best one goes on the cover"]
    D --> E{"Value check:<br/>a critical point missing?"}
    E -->|yes, one rewrite| C
    E -->|no| F["Slides drawn<br/>SVG → PNG"]
    F --> G["Your review<br/>swap the hook · add a real photo · edit"]
    G -->|approve| H["Instagram carousel<br/>Facebook Page post"]
```

### Publishing with your cover

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant App
    participant YT as YouTube
    participant IG as Instagram
    participant FB as Facebook Page
    You->>App: Approve the video and its cover
    App->>YT: Upload, then set the thumbnail
    App->>IG: Reel with the cover
    alt Instagram cannot take the upload
        App->>IG: Retry with a 30-minute video link
        App->>App: Close the link after the try
    end
    App->>FB: Reel, then the cover as the preferred thumbnail
    App-->>You: Links and notes in Publishing
    You->>App: Later, Apply cover with a new picture
    App->>YT: New thumbnail
    App->>FB: New preferred thumbnail
```

Instagram does not allow a new cover after posting, so **Apply cover** changes YouTube and Facebook only.

### The numbers loop

```mermaid
flowchart LR
    P["Post goes live"] --> S["Snapshot jobs<br/>24 h · 72 h · 7 d"]
    S --> Y{"YouTube Analytics<br/>has rows?"}
    Y -->|yes| YA["Analytics metrics"]
    Y -->|not yet| YP["Public counts<br/>views · likes · comments"]
    S --> I["Instagram insights"]
    S --> F["Facebook Reel numbers"]
    YA --> R["Results + Meri videos"]
    YP --> R
    I --> R
    F --> R
    M["Your numbers form<br/>for anything missing"] --> R
    R --> L["Weekly report → next ideas"]
```

### The AI chain

```mermaid
flowchart TD
    A["Script, post or AI Edit request<br/>src/ai/llm.js"] --> B{"Main AI<br/>Settings → AI"}
    B -->|template, default| T["Idea bank: no key, ₹0"]
    B -->|anthropic| C["Claude, your model"]
    B -->|openai_compatible| O["Your base URL + key"]
    B -->|gemini| G0["Gemini, free tier"]
    C -->|no credit · rate limit · model missing| P["Main AI paused for a while"]
    O -->|no credit · rate limit · model missing| P
    P --> F{"Free fallbacks on<br/>and a free key stored?"}
    F -->|yes| G["Gemini 4 Hydrogen<br/>then openrouter (Nemotron 3 Ultra free)<br/>then GitHub Models gpt-4.1-mini"]
    F -->|no| E["Clear error:<br/>no credit vs rate limit"]
    G -->|all fail| E
    G -->|"main AI has no credit and<br/>Gemini's free day is spent"| W["Script waits for the reset<br/>(midnight Pacific, at most 3 days)"]
```

Saving a new key ends the pause at once. A Gemini per-minute limit is waited out inside the call (60 s at most). Paid AI is capped by the budget ($1 a day, $15 a month, $0.50 a job by
default), answers are cached, and a provider's `Retry-After` is honoured but capped at one hour.

---

## Safety and trust

- **Nothing public without you.** Human-only is on, publishing starts in Export only, and every approval is bound to one exact version.
- **Emergency stop.** One button in Operations stops publishing and replies; paused jobs wait and resume later.
- **Honest content.** QC checks hooks, facts against sources, hype and invented experience; AI-made media is labelled on screen and on every platform, and graphics never cover your face.
- **Sources stay attached.** A news post keeps its evidence; a post whose sources are missing or changed is held for your look before publishing.
- **Photo licences.** Only CC0, public domain, CC BY and CC BY-SA photos are offered, the credit is drawn on the slide, the search is rate-limited and downloads are size-capped.
- **Secrets.** Encrypted with Windows DPAPI for your user in `data/secrets/`; never logged, never returned by the API, scrubbed from provider errors.
- **Dashboard.** `HttpOnly; SameSite=Strict` session cookie, a CSRF token on every change, a Host allow-list against DNS rebinding, a strict Content-Security-Policy with no inline code, and local fonts.
- **Short-lived links.** The video link Instagram may need lives 30 minutes, is closed after the try, and every link is closed when the app starts.
- **Backups.** Daily, checked by a restore drill, never half-written, with a disk check first.

---

## Quick start (Windows, PowerShell)

Requirements: Node.js 24 (`package.json` engines: `>=24.0.0 <25`) and FFmpeg (the setup script checks both).

```powershell
cd C:\path\to\ai-social-manager
scripts\setup.ps1        # checks Node and FFmpeg, installs packages, runs a self-test
scripts\start.ps1        # starts the app in the background → http://127.0.0.1:8787
scripts\status.ps1       # is it running?
scripts\stop.ps1         # stop it (restart after pulling new code: the worker keeps the old code)
npm run samples          # optional: render sample videos into the review queue
```

- Backups: `scripts\backup.ps1`, `scripts\restore.ps1 -Name <backup>`, `scripts\recover.ps1`.
- Start with Windows: `scripts\install-autostart.ps1` (remove with `scripts\uninstall-autostart.ps1`).
- Double-click instead of PowerShell: `scripts\install-shortcut.ps1` puts an **AI PopUp** shortcut on the Desktop and
  in Start (remove with `scripts\uninstall-shortcut.ps1`).
- Phone access: [docs/PHONE.md](docs/PHONE.md). Port and data folder: `ASM_PORT` and `ASM_DATA_DIR`.
- Accounts for publishing: [docs/CREDENTIALS.md](docs/CREDENTIALS.md) and [docs/PUBLISHING.md](docs/PUBLISHING.md).

---

## Configuration

**Secrets** (Settings → Secrets; encrypted with Windows DPAPI, never returned by the API):

| Secret | Used for |
|---|---|
| `anthropic_api_key` | Claude as the main AI (optional) |
| `openai_api_key` | Any OpenAI-compatible provider (optional) |
| `gemini_api_key` | Free Gemini: Google AI Studio key, no card. Posts and AI Edit use it by default |
| `github_models_token` | Free fallback: fine-grained token, no repository access, Models read-only |
| `deepgram_api_key` | Hinglish word timing for captions (free credit, no card) |
| `elevenlabs_api_key` | Paid voice (optional) |
| `google_client_id`, `google_client_secret` | YouTube upload, thumbnails and analytics (`youtube_tokens` is kept by the app) |
| `meta_app_id`, `meta_app_secret` | Instagram Reels and carousels (`instagram_tokens` is kept by the app) |
| `facebook_app_id`, `facebook_app_secret` | Facebook Page: turns your pasted token into a Page token that does not expire (`facebook_tokens` is kept by the app) |
| `youtube_api_key` | Research demand signal, link checks and public view counts |
| `telegram_bot_token` | Phone alerts |
| `pexels_api_key` | Stock clips (optional) |
| `openai_images_api_key` | AI images (optional, paid) |
| `kaggle_api_token` | Free Kaggle GPU renders |

**Settings** defaults live in `config/default-settings.json`: brand, audience, production, contentMix, series,
publishing, research, ai, budget, hardware, community, analytics, backup, onboarding, review, notifications, export,
imagePosts, aiEdit, presenter, stock, cloud, moves, engineReels, ui. Notable defaults: AI provider `template`,
free fallback chain leads with Gemini 4 Hydrogen, posts and AI Edit on the free AI, post template `auto`,
budget $1/day and $15/month, publishing `export_only`, `review.humanOnly` true, snapshots at 24 / 72 / 168 hours,
`engineReels.enabled` false (switch on in Settings → Reel engine), `ui.version` 1 (v2 opt-in via `/?ui=2`).

**Policy** (`CLAUDE.md`): a ₹0 budget by default; ask first before new downloads, dependencies, models, cloud runs or
any upload of the creator's media; AI-made media always carries labels; the creator's face and lips are never
covered by graphics.

---

## Folders

```
src/
  ai/          Main AI (Claude, OpenAI-compatible, Gemini), model list, free fallback chain, AI compare, AI Edit prompts
  analytics/   Snapshots, public counts, manual numbers, published links, Meri videos, learning loop
  cloud/       Kaggle runner, bundles, imports
  community/   Comments and replies, keyword DM rules
  content/     Packages, produce, AI Edit jobs (storyboard, takes, Facebook version, edit in words),
               presenter, delivery steps, next step, Veo prompts
  core/        Config, errors, costs, logger, secrets, settings, safe paths
  db/          SQLite and migrations
  imageposts/  Carousels: spec, templates (breaking, chat, quiz, mistake, top3, newsroom), hooks, value check,
               edits, Wikimedia photos, drawing
  jobs/        Queue, worker, scheduler, handlers
  media/       FFmpeg render, takes, TTS (Kokoro), captions (Deepgram, Whisper), covers, page B-roll,
               motion cards, studio backdrop, voice clean-up
  moves/       Word-anchored on-screen motion effects: SVG and 3D (three.js) engines, move library, director rules
  notify/      Telegram
  ops/         Backup, restore, prune
  planning/    Calendar and series
  publishing/  Export, weekly bundle, YouTube, Instagram, Facebook, OAuth, share links + quick tunnel
  qc/          Checks, hooks, script quality, human-writing and recording policy
  reels/       R3 reel engine runner: job queue integration, engine config, spec runner, 3D engine (three.js + Rhubarb)
  research/    Feeds, evidence, scoring, demand, ideas
  scripting/   Script generation, hooks, templates
  web/         HTTP server, session, phone pairing, API routes
public/        Current dashboard (plain JS, no build step): index.html, js/app.js, js/views/*, css/*, fonts/
  v2/          Opt-in v2 dashboard (Reel Pop design system): index.html, app.js, features/, ui/, css/, fonts/
config/        default-settings.json, idea-bank.json, pricing.json, sources.default.json
scripts/       start/stop/status/setup/backup/restore/recover/autostart/shortcut (PowerShell)
  creator/     Creator tools: twin (avatar), transcribe, words, cut-take, inspect, review, script-check, motion-band
  smoke/       screens.mjs: screenshots of every page from a throwaway copy (no secrets, no worker)
test/          Test files (node:test); run npm test to get the current count
docs/          Guides (below), reviews/, design/, readme/ (the pictures on this page)
data/          Your data, git-ignored: app.db, media, uploads, exports, backups, logs, secrets, tmp, models
```

---

## Tests

```powershell
npm test
```

Runs all test files one at a time with a fake-provider test environment (`test/env.mjs`). The suite has grown since October with new files for the reel engine, motion effects, production editor and AI compare; run `npm test` to get the current count. The render tests are the slow part. To run a single file, keep the same environment:

```powershell
node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/imageposts-hooks-value.test.js
```

---

## Docs

| Guide | What is in it |
|---|---|
| [SETUP](docs/SETUP.md) | First setup on a new PC |
| [CREDENTIALS](docs/CREDENTIALS.md) | Each key and account, step by step |
| [PUBLISHING](docs/PUBLISHING.md) | Modes, YouTube / Instagram / Facebook, covers, Apply cover, the Instagram video link |
| [POST-TEMPLATES](docs/POST-TEMPLATES.md) | Carousel looks, hooks, value check, real photos |
| [AI-EDIT](docs/AI-EDIT.md) | The edit planned before you record, joining takes, the Facebook version, learning from your decisions |
| [OPERATIONS](docs/OPERATIONS.md) | What runs locally, jobs, emergency stop, backups and restore |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | One Node process: dashboard, worker and scheduler over one SQLite database |
| [CLOUD](docs/CLOUD.md) | Free Kaggle GPU renders |
| [PHONE](docs/PHONE.md) | Phone access over Tailscale |
| [PRESENTER](docs/PRESENTER.md) · [PAGE-BROLL](docs/PAGE-BROLL.md) · [MOTION-CARDS](docs/MOTION-CARDS.md) | Face layouts, web pages and motion cards as B-roll |
| [STRATEGY](docs/STRATEGY.md) · [AUTOMATION](docs/AUTOMATION.md) | Content plan and what runs by itself |
| [UI-GUIDE.html](docs/UI-GUIDE.html) · [APP-TECH-STORY.html](docs/APP-TECH-STORY.html) | A picture guide to the UI and the story of the app |

Open items and reviews: [docs/reviews/](docs/reviews/). Every change since 4 Oct: [CHANGELOG.md](CHANGELOG.md).

---

## License

Private and proprietary, all rights reserved: see [LICENSE](LICENSE). Bundled fonts and libraries keep their own
licences (the OFL / Apache / MIT files next to them in `assets/fonts/`, `public/v2/fonts/` and the `vendor/` folders).
