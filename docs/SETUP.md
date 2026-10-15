# Setup

## Requirements (checked on this PC, 2026-10-01)

| Need | This PC | Notes |
|---|---|---|
| Windows 10/11 | Windows 11 Pro | PowerShell 5.1 scripts; DPAPI secret store |
| Node.js **24.x** | 24.13.1 | uses built-in `node:sqlite` (no native build) |
| FFmpeg with libass + libx264 | Gyan 9.0.1 essentials (installed via winget) | `setup.ps1` offers to install it |
| Disk | 3.6 GB free at install (64 GB later) | each video ≈ 20–25 MB; exports copy it again; renders are kept per version |
| RAM | 7.8 GB | one job at a time by design; rendering peaks ~300–500 MB |
| GPU | Intel UHD | no local LLM inference — AI drafting uses an API, or free templates |

Docker is **not** used or required.

## Install

```powershell
cd C:\Users\Gaurav\Documents\ai-social-manager
scripts\setup.ps1              # add -InstallFfmpeg to install FFmpeg without a prompt
```

`setup.ps1` checks Node, runs `npm ci`, finds FFmpeg (PATH, `ASM_FFMPEG`/`ASM_FFPROBE`, or the winget package folder),
creates `data\`, then runs `scripts\selftest.mjs`: database, settings, DPAPI round-trip, fonts, slide render,
FFmpeg libraries, and installed Windows voices.

## First run

1. `scripts\start.ps1` → opens `http://127.0.0.1:8787` (bound to localhost only).
2. **Overview** lists the working assumptions. Open **Setup** and edit brand name, colours, handles, audience, language,
   voice, posting times, budget. Then press **Mark onboarding complete**.
3. **Research → Run research now** (also runs daily at 07:30 IST while the app is running).
4. **Calendar → Generate 30 days**, then **Produce** a slot. The pipeline drafts, renders and checks it (≈1–2 min).
5. **Videos**: watch the video, read the QC checklist (what needs you first; passed checks folded), sources and metadata; **Approve** (tick every
   manual/warning item) → **Export package**. Upload by hand, then **Record manual post** with the URL.
6. When you want app publishing: add credentials (docs/CREDENTIALS.md), connect accounts in **Publishing**,
   switch **Setup → Publishing → Mode** to *Publish approved*.

## Configuration files

| File | Purpose |
|---|---|
| `config/default-settings.json` | Defaults, each an editable assumption (UI edits are stored in the database, not here) |
| `config/sources.default.json` | Initial research feeds (edit in Research → Sources) |
| `config/idea-bank.json` | 26 authored, sourced evergreen lessons used for $0 drafting |
| `config/pricing.json` | Provider prices used to enforce spending limits (unknown prices block paid calls) |

Environment variables (optional): `ASM_PORT` (default 8787), `ASM_DATA_DIR`, `ASM_FFMPEG`, `ASM_FFPROBE`, `ASM_LOG_LEVEL`.
The host is fixed to loopback; the app refuses to bind to other addresses.

## Hindi / Hinglish

Set **Setup → Brand & audience → Content language**. Template drafts are English, so QC warns until you configure an
AI provider (which writes in the chosen language) or edit the script. On-screen text and captions use Noto Sans
Devanagari automatically for Devanagari text. For narration, install a Hindi Windows voice (Settings → Time &
language → Speech) or upload your own recording per video (Studio → Add narration).

## Updating

`git pull` (if you version it), then `scripts\setup.ps1`. Migrations run automatically at start; take a backup first.
