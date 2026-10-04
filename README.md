# AI Social Manager (local)

A working, local AI social media manager for **YouTube Shorts and Instagram Reels** in the practical-AI-education niche.
It runs on your Windows PC: research → topic ranking → 30-day calendar → script → real video render → quality checks →
**your version-bound approval** → export or publish → analytics → weekly report and learning log.

Nothing is published without passing its gates. The default mode is **Export only**.

## Quick start (Windows, PowerShell)

```powershell
cd C:\Users\Gaurav\Documents\ai-social-manager
scripts\setup.ps1          # checks Node 24, installs packages, checks FFmpeg, runs a self-test
scripts\start.ps1          # starts the app in the background and opens http://127.0.0.1:8787
npm run samples            # (optional) renders 3 labelled sample videos into the review queue
scripts\stop.ps1           # graceful stop
```

Other scripts: `status.ps1`, `backup.ps1`, `restore.ps1 -Name <file>`, `recover.ps1`, `install-autostart.ps1` / `uninstall-autostart.ps1`.
Tests: `npm test` (~60 tests, ~7 minutes, includes real FFmpeg renders of both layouts).

## What works without any account or API key

| Area | Status |
|---|---|
| Research from 14 configurable feeds + manual URLs, evidence store, claim labels, corroboration, Hacker News demand signal, explainable scores | ✅ live (public feeds) |
| 30-day calendar (content mix, series rotation, weekly experiment variable, topic history) | ✅ |
| Script drafting from the 30-idea authored bank (no AI cost); learning loop steers series and hooks from your results | ✅ |
| Rendering: SVG slides with points revealed as spoken + slow zoom + hook punch-in, **Kokoro neural voice** (free, local), word-highlighted captions, progress bar, FFmpeg 1080×1920 H.264/AAC, −14 LUFS | ✅ |
| **You on screen**: your photo (+ your recorded voice), your camera clip, or a tested AI-avatar clip in the top half; stock clip / screen recording / animated visual below; captions timed to your real words by on-device Whisper | ✅ ([guide](docs/PRESENTER.md)) |
| Weekly bundle for free native scheduling (YouTube Studio / Instagram app), Instagram carousel in every export, YouTube Studio / Meta CSV import | ✅ |
| ~30 quality checks, version-bound approval, edits that force re-review | ✅ |
| Export package (video, captions, cover, per-platform metadata, sources, checklist, manifest) | ✅ |
| Analytics dashboard, CSV import, experiments, weekly report, learning log, corrections | ✅ (needs posts/metrics to show data) |

## What needs your accounts/keys (not live yet)

| Integration | Needs |
|---|---|
| AI drafting (Claude via official SDK, or OpenAI-compatible incl. local Ollama) | API key in Setup → Secrets, provider in Setup → AI |
| YouTube upload, analytics, comments | Google Cloud OAuth *Desktop* client + connect; unaudited projects upload **private only** |
| Instagram Reels publishing, insights, comments | Professional account + Meta app (Instagram Login) + connect or pasted token |
| Paid voices (OpenAI / ElevenLabs) | API key + per-character price in `config/pricing.json` |
| Phone review + alerts (Telegram) | A bot token from @BotFather + pairing (free) |
| YouTube search demand + competitor watch | A free YouTube Data API key |
| Idea inbox, Hinglish versions, AI scene rewrites | An AI provider (Claude) |
| AI images (optional) | OpenAI key + a per-image price in `config/pricing.json` |
| Stock clips for the clip half | A free Pexels API key |
| Rendering on a free Kaggle GPU (laptop stays free; falls back to this PC) | A phone-verified Kaggle account + its API token ([guide](docs/CLOUD.md)) |

See `docs/` — [SETUP](docs/SETUP.md) · [CREDENTIALS](docs/CREDENTIALS.md) · [PUBLISHING](docs/PUBLISHING.md) ·
[OPERATIONS](docs/OPERATIONS.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [STRATEGY](docs/STRATEGY.md) ·
[**AUTOMATION** — the weekly routine](docs/AUTOMATION.md) · [**PRESENTER** — you on screen](docs/PRESENTER.md) ·
[**CLOUD** — render on a free Kaggle GPU](docs/CLOUD.md).

## Folders

```
src/        application (server, jobs, research, scripting, media, qc, publishing, analytics, community, ops)
public/     dashboard (vanilla JS, no build step)
config/     default settings (labelled assumptions), sources, idea bank, pricing
assets/     OFL fonts (Inter, Noto Sans Devanagari) + licences
scripts/    PowerShell operations + node helpers
data/       YOUR data: database, renders, exports, uploads, backups, logs, encrypted secrets (git-ignored)
samples/    copies of the rendered sample videos (git-ignored)
test/       node:test suite
```
