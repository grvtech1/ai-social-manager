# AI PopUp: local AI social media manager

A local Windows app that helps one creator (@aipop_up) research AI topics, write spoken Hinglish scripts, record or
build the video, check it, and export or publish YouTube Shorts and Instagram Reels. It runs on your PC with a
browser dashboard (and on your phone over Tailscale). Nothing goes public without your approval.

**Ek nazar mein:** Research (20 feeds) → Ideas (har hafte top picks) → Script (bina key ke template, ya AI) →
Recording / avatar → Render → QC checks + aapki approval → Export ya Publish → Results se agla idea. Sab kuch
aapke laptop par, data sirf aapka; default kharcha ₹0 (template scripts, free Kokoro voice, free Kaggle GPU).

---

## What works today (11 Oct 2026)

| Area | Status | Notes |
|---|---|---|
| Research | ✅ no key needed | 20 feeds (`config/sources.default.json`), evidence, scoring (`src/research/`); India-relevant topics get a bonus, US-hardware-only topics a penalty |
| Ideas | ✅ | Weekly top picks as cards, the rest archived (`public/js/picks.js`, `public/js/views/research.js`) |
| Calendar | ✅ | Plan by series and content mix (`src/planning/`, `#/calendar`) |
| Scripts | ✅ no key needed | Default AI provider is `template` (authored idea bank). AI drafting with Claude or an OpenAI-compatible model needs a key |
| Script quality report | ✅ | Spoken-Hinglish checks and hook options on every generated script; advisory, never blocks (`src/qc/script-quality.js`, `src/scripting/hooks.js`, `GET /api/content/:id/script-quality`) |
| Free AI fallbacks | ✅ needs a free key | Gemini AI Studio or GitHub Models take over when the main provider has no credit, is rate-limited or unreachable (Settings toggle, on by default) |
| Voice | ✅ free | Local Kokoro voice; OpenAI / ElevenLabs voices are optional and paid |
| Your recording | ✅ | Upload camera/audio; word-timed captions from the transcript; take checks |
| Render | ✅ | Local FFmpeg; optional free Kaggle GPU with the laptop as fallback (`src/cloud/`) |
| QC | ✅ + your review | Automatic checks (`src/qc/`) and human-only gates: only you approve |
| Export package | ✅ | Video, captions, cover, platform text, sources, checklist (`src/publishing/export.js`) |
| YouTube / Instagram publish | ⚠ needs your accounts | Google OAuth desktop client / Meta app; default mode is export-only |
| Telegram alerts | ⚠ needs a bot token | Optional |
| Analytics | ✅ once you post | Snapshots and manual numbers (`src/analytics/`) |
| AI avatar | ⚠ in progress | Tooling in `scripts/creator/twin/`; avatar quality is still being reviewed by the creator |

---

## How it fits together

```mermaid
flowchart LR
    B[Browser dashboard<br/>public/ · 127.0.0.1:8787] --> S[Node server<br/>src/server.js · src/web/api-*]
    P[Phone over Tailscale<br/>one-time pairing<br/>src/web/phone.js] --> S
    S --> DB[(SQLite<br/>data/app.db)]
    S --> Q[Job queue + worker<br/>src/jobs/]
    SC[Scheduler<br/>daily research, backups] --> Q
    Q --> R[Research<br/>src/research/]
    Q --> SCR[Scripts + AI<br/>src/scripting/ · src/ai/]
    Q --> M[Media + render<br/>src/media/ · FFmpeg]
    Q --> K[Kaggle GPU<br/>src/cloud/]
    Q --> QC[QC<br/>src/qc/]
    Q --> PUB[Export / publish<br/>src/publishing/]
    Q --> AN[Analytics<br/>src/analytics/]
    Q --> N[Telegram<br/>src/notify/]
    SEC[Secret store<br/>DPAPI · data/secrets/] -.-> Q
```

### From research to a posted video

```mermaid
flowchart TD
    A[Daily research run<br/>feeds + demand signals] --> B[Scored candidate topics]
    B --> C[Ideas page: weekly top picks]
    C -->|you pick one| D[Calendar slot → Produce]
    D --> E[Script: template or AI<br/>+ quality report + hooks]
    E --> F{How is it made?}
    F -->|recording| G[Your camera clip<br/>transcript → word timing]
    F -->|voice| H[Kokoro / chosen voice]
    F -->|avatar| I[Twin tooling<br/>scripts/creator/twin]
    G --> J[Render 1080×1920<br/>captions, slides, B-roll]
    H --> J
    I --> J
    J --> K[Automatic QC checks]
    K --> L[Your review: approve or send back]
    L -->|approved| M[Export package or publish]
    M --> N[Results: snapshots + your numbers]
    N --> A
```

### AI provider chain

```mermaid
flowchart LR
    A[Script / extraction request<br/>src/ai/llm.js] --> B{Settings → AI provider}
    B -->|template, default| T[Idea bank: no key, ₹0]
    B -->|anthropic| C[Claude<br/>claude-opus-5-5]
    B -->|openai_compatible| O[Your base URL + key]
    C -->|no credit · rate limit · unreachable| F{Free fallbacks on<br/>and a free key stored?}
    O -->|no credit · rate limit · unreachable| F
    F -->|yes| G[Gemini 2.5 Flash<br/>then GitHub Models gpt-4.1-mini]
    F -->|no| E[Clear error:<br/>no credit vs rate limit]
    G -->|all fail| E
```

A provider's `Retry-After` is honoured but capped at one hour, so a bad value cannot stop the job worker.

---

## Dashboard

Main menu (top bar on a laptop, bottom bar on a phone): **Home · Videos · Ideas · Results · ⚙ Settings**.

| Page | Route | What it is for |
|---|---|---|
| Home | `#/home` | Today's next step, one main button, running videos |
| Videos | `#/studio` | Video list and detail: script, recording, edit, review, post |
| Ideas | `#/research` | Weekly picks, archive, research health |
| Results | `#/analytics` | Snapshots and manual numbers |
| Settings | `#/setup` | Groups for brand, production, AI (incl. free fallbacks), publishing, advanced; secrets |
| More | `#/calendar`, `#/publishing`, `#/operations`, `#/community`, `#/learning`, `#/overview` | Plan, publish queue, jobs and logs, comments, learning reports, overview |

Other views: presenter, teleprompter, take check, Veo AI clips, phone setup (`public/js/views/`).

---

## Quick start (Windows, PowerShell)

Requirements: Node.js 24 (`package.json` engines: `>=24.0.0 <25`) and FFmpeg (the setup script checks it).

```powershell
cd C:\Users\Gaurav\Documents\ai-social-manager
scripts\setup.ps1        # checks Node and FFmpeg, installs packages, self-test
scripts\start.ps1        # starts the app in the background → http://127.0.0.1:8787
scripts\status.ps1       # is it running?
scripts\stop.ps1         # stop it (restart after pulling new code: the worker keeps old code)
npm run samples          # optional: render sample videos into the review queue
```

Backups: `scripts\backup.ps1`, `scripts\restore.ps1 -Name <backup>`, `scripts\recover.ps1`.
Start with Windows: `scripts\install-autostart.ps1` (remove with `scripts\uninstall-autostart.ps1`).
Double-click instead of PowerShell: `scripts\install-shortcut.ps1` puts an **AI PopUp** shortcut on the Desktop and in
Start (it starts the app if needed and opens the dashboard in its own window; remove with `scripts\uninstall-shortcut.ps1`).
Phone access: see `docs/PHONE.md`. Port and data folder can be changed with `ASM_PORT` and `ASM_DATA_DIR`.

---

## Configuration

**Secrets** (Settings → secrets; stored encrypted with Windows DPAPI for your user, never returned by the API):

| Secret | Used for |
|---|---|
| `anthropic_api_key` | Claude script drafting (optional) |
| `openai_api_key` | Any OpenAI-compatible provider (optional) |
| `gemini_api_key` | Free fallback: Google AI Studio key, no card |
| `github_models_token` | Free fallback: fine-grained token, no repository access, Models read-only |
| `elevenlabs_api_key` | Paid voice (optional) |
| `google_client_id`, `google_client_secret`, `youtube_tokens` | YouTube upload and analytics (tokens are managed by the app) |
| `meta_app_id`, `meta_app_secret`, `instagram_tokens` | Instagram Reels publishing |
| `telegram_bot_token` | Phone alerts |
| `pexels_api_key` | Stock clips (optional) |
| `youtube_api_key` | YouTube demand signal in research (optional) |
| `openai_images_api_key` | AI images (optional, paid) |
| `kaggle_api_token` | Free Kaggle GPU renders |

**Settings** defaults live in `config/default-settings.json`: brand, audience, production, contentMix, series,
publishing, research, ai, budget, hardware, community, analytics, backup, onboarding, review, notifications, export,
presenter, stock, cloud. Notable defaults: AI provider `template`, free fallbacks on, budget $1/day and $15/month,
publishing `export_only`, `review.humanOnly` true.

**Policy** (`CLAUDE.md`): a ₹0 budget by default; ask first before new downloads, dependencies, models, cloud runs
or any upload of his media; AI-made media always carries labels on screen and on both platforms; his face and lips
are never covered by graphics.

---

## Security

- Laptop session: `HttpOnly; SameSite=Strict` cookie, CSRF token on every change, Host allow-list against DNS rebinding (`src/web/session.js`, `src/web/http.js`).
- Phone: Tailscale plus one-time pairing (`src/web/phone.js`).
- Strict Content-Security-Policy (`script-src 'self'`, `style-src 'self'`, no inline code); fonts are served locally.
- Secrets: DPAPI-encrypted files in `data/secrets/`, values never logged or returned; provider errors are scrubbed of keys.
- Human-only gates: only you can approve a video for publishing.

---

## Folders

```
src/
  ai/          Claude, OpenAI-compatible adapter, free fallback chain
  analytics/   Metrics, snapshots, manual numbers, learning loop
  cloud/       Kaggle runner, bundles, imports
  community/   Comments
  content/     Packages, produce, presenter, delivery steps, Veo prompts
  core/        Config, errors, costs, logger, secrets, settings, safe paths
  db/          SQLite and migrations
  jobs/        Queue, worker, scheduler, handlers
  media/       FFmpeg render, TTS (Kokoro), ASR/Whisper, captions, timing, slides
  notify/      Telegram
  ops/         Backup, restore, prune
  planning/    Calendar and series
  publishing/  Export, YouTube, Instagram, OAuth, shares
  qc/          Checks, script quality, human-writing and recording policy
  research/    Feeds, evidence, scoring, demand, ideas
  scripting/   Script generation, hooks, templates
  web/         HTTP server, session, phone pairing, API routes
public/        Dashboard (plain JS, no build step): index.html, js/app.js, js/views/*, css/*, fonts/
config/        default-settings.json, idea-bank.json, pricing.json, sources.default.json
scripts/       start/stop/status/setup/backup/restore/recover/autostart (PowerShell)
  creator/     Creator tools: twin (avatar) runner, transcribe, words, cut-take, inspect, review,
               script-check, motion-band (animated page bands), page-bands, kaggle-cleanup
test/          63 test files (node:test)
docs/          SETUP, CREDENTIALS, PUBLISHING, OPERATIONS, ARCHITECTURE, STRATEGY, AUTOMATION,
               PRESENTER, CLOUD, PHONE, reviews/ (11 Oct app review and phase-2 plan), design/
data/          Your data, git-ignored: app.db, media, uploads, exports, backups, logs, secrets, tmp, models
```

---

## Tests

```powershell
npm test
```

Runs all 63 test files one at a time with a fake-provider test environment (`test/env.mjs`): 394 tests on
11 Oct 2026, about 20 minutes (the render tests are the slow part). To run single files, keep the same environment:

```powershell
node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-fallback.test.js
```

---

## Recent changes (11 Oct 2026)

- Design C dashboard: Home page, five-item menu, phone bottom bar, per-page styles, local Inter fonts.
- Free AI fallbacks (Gemini AI Studio, GitHub Models) with a Settings toggle; clear "no credit" vs "rate limit" errors.
- Research reliability: crashed runs are marked stale at startup instead of hanging; India-aware scoring.
- Script quality report and hook options; Ideas weekly picks.
- Motion band renderer for animated page bands (`scripts/creator/motion-band/`).
- Security fixes: Retry-After capped, Chromium sandbox on for page captures, minimal GitHub token hint.

Open items and ideas are tracked in `docs/reviews/2026-10-11-app-review.md` and `docs/reviews/2026-10-11-phase2-plan.md`.
