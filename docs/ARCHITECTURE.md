# Architecture

One local Node 24 process = HTTP dashboard (127.0.0.1) + one background worker + a scheduler, over one SQLite
database. Stages are modules of one application, not separate autonomous agents — there was no practical reason for
multiple agents, and one process is easier to keep correct on an 8 GB laptop.

```text
research ──► planning ──► scripting ──► media (render) ──► qc ──► review/approval ──► export / publishing ──► analytics ──► learning
 feeds,        30-day        template or     TTS, SVG slides,    ~30     version+hash      YouTube / Instagram     snapshots,     weekly report,
 evidence,     calendar,     AI (Claude /    captions, FFmpeg    checks  bound approval    adapters, reconcile     experiments    learning log
 scores        experiments   OpenAI-compat)                                                                       community: comments, corrections
```

## Source layout

| Path | Responsibility |
|---|---|
| `src/server.js` | boot: restore-if-staged, migrations, seeding, lease recovery, worker, scheduler, HTTP |
| `src/web/` | router, security guard (Host allow-list, CSRF, Origin, rate limit, CSP), API routes |
| `src/jobs/` | durable queue (leases, backoff, idempotency keys), worker, scheduler, job handlers |
| `src/research/` | safe fetch, RSS/Atom parsing, evidence, claim extraction, clustering, demand (Hacker News, YouTube search), scoring, idea bank + custom ideas, idea inbox (AI drafts verified against stored evidence), competitor watch, revisits, monthly recap |
| `src/planning/` | 30-day calendar |
| `src/scripting/` | template drafting (ideas, news, monthly recap), AI drafting, per-platform packaging, language variants, single-scene AI rewrites |
| `src/ai/` | provider-neutral structured calls (cache → budget gate → call → cost record); Anthropic SDK adapter; OpenAI-compatible adapter |
| `src/media/` | fonts/measurement, SVG slides with reveal steps (resvg), TTS (Kokoro child process, SAPI, Piper, paid), captions (ASS with word highlight, SRT/VTT), FFmpeg runner, render pipeline (zoom/reveal, recording fit, progress bar, parallel scene encodes), carousel, optional image generation |
| `src/qc/` | content and render checks; QC run |
| `src/content/` | package schema (zod), state machine, versions/approvals, production entry points |
| `src/publishing/` | OAuth/PKCE, YouTube and Instagram adapters, publisher (gates, claims, reconciliation), export, weekly bundle + posted-links import, temporary shares |
| `src/analytics/` | metric definitions, collection/import (incl. native YouTube Studio / Meta CSVs), experiments, dashboard summary, weekly report, learning loop + efficiency |
| `src/notify/` | Telegram bot client and phone-review service (pairing, single-use version-bound buttons, alerts) |
| `src/community/` | comment triage, reply drafts, topics from questions, corrections |
| `src/ops/` | backup/restore (+ optional off-site copy), render pruning |
| `public/` | dashboard (vanilla ES modules; every interpolation escaped; no inline scripts/styles) |

## Content workflow

`idea → researched → scripted → rendered → review_required → approved → scheduled → uploading → published`,
plus `rejected`, `failed`, `cancelled`, `expired`. All changes go through `transition()` (validated against
`TRANSITIONS`, recorded in `state_transitions`). Platform posts have their own states: `scheduled`, `uploading`,
`needs_reconciliation`, `published`, `uploaded_private`, `scheduled_remote`, `missed`, `held_for_review`, `failed`,
`cancelled`.

**Versions are immutable.** Every edit stores a new version (package JSON + SHA-256 of its canonical form). An approval
records `(version, package hash, render id, video SHA-256, acknowledged checks)`. Any new version revokes the approval
and cancels scheduled posts; publishing re-verifies both hashes. Renders are keyed by a fingerprint of everything that
changes pixels or audio, so a metadata-only edit reuses the existing render (and still needs re-approval).
A finished reel made outside the app is known by the version's own latest render, never by equal inputs (`src/content/finished-reel.js`).
Its words can be edited: the render job carries the id of the render to keep (`keepRender`) and files that one again
(`src/media/finished-render.js`), or stops when its file is gone. A one-press change of its picture or sound is refused; the Edit
screen's Apply (it says so first) and a forced render replace it.

## Data model (SQLite, `data/app.db`)

Raw vs derived is kept separate: `metric_observations` stores what the APIs/imports returned (with post age and source);
calculated metrics are computed on read; `recommendations`/`reports` reference their evidence. Other tables: sources,
evidence (claims typed confirmed_fact / vendor_claim / demonstrated_result / prediction / rumor), topics (score +
breakdown + demand), topic_history, calendar_slots, content_items, content_versions, renders, qc_reports, approvals,
assets (rights, consent, privacy check), posts, publish_attempts, exports, jobs, job_events, cost_ledger, ai_cache,
experiments, learning_log, comments, corrections, accounts, oauth_states, media_shares, audit_log, settings.
Migration 2 (2026-10-02) adds `approvals.minutes_spent`, `telegram_actions` (single-use button tokens),
`ideas_custom`, `idea_drafts` and `competitor_videos`. Migrations are append-only; a shipped migration is never edited.

## Durable jobs

`jobs` rows carry status, attempts, `run_after`, a lease (`lease_owner`, `lease_expires_at`, heartbeat each minute) and
an optional idempotency key. Retryable errors back off exponentially (30 s × 2ⁿ, ±20 % jitter, cap 1 h). Budget limits,
pauses and the emergency stop **park** a job (`paused`) instead of failing it. On restart, expired leases are recovered:
idempotent work is re-queued; `publish.post`/`community.send_reply` are never re-run blindly — reconciliation decides.

## Research safety

Fetched pages, feeds and comments are untrusted data: size/time-limited, http(s) only, HTML stripped, and wrapped in
`<untrusted_…>` tags with an explicit instruction never to follow embedded instructions. AI calls have no tools, so
injected text cannot trigger actions; outputs are schema-validated and sources are attached by the app (the model can
only reference provided source IDs).

## AI provider decision — eve evaluated

eve 0.69.0 (checked 2026-10-01, Node ≥ 24) is a filesystem-first framework for durable agent *sessions*. It can
self-host (`eve build && eve start`, local workflow state under `.eve/.workflow-data`), but: it is in preview; schedules
don't fire under `eve dev`; its defaults allow tool execution without approval; and it brings a beta Nitro runtime.
This app's AI work is single structured calls inside a deterministic, gate-heavy pipeline — not an open-ended tool
loop — so a SQLite job runner with explicit state and approvals is simpler and safer. The narrow `ai/llm.js` interface
leaves room to add an eve-based assistant later (e.g. "ask your studio") without touching the pipeline.

Claude is called through the official `@anthropic-ai/sdk` with structured outputs (`output_config.format`), adaptive
thinking controlled by `effort`, and the server-side refusal fallback (`fallbacks: "default"`).

## Security model (summary)

- **Who can use the dashboard:** bound to loopback only, plus a per-install launch key (`data/session.key`, readable by
  your Windows account) exchanged by `start.ps1` for an HttpOnly, SameSite=Strict cookie — other Windows users, WSL or
  containers that reach 127.0.0.1 get 401. Host allow-list (DNS rebinding); CSRF header + Origin check on every write;
  rate limit; strict CSP (no inline scripts/styles); X-Frame-Options DENY.
- **Files:** `/files/` serves only `media/`, `exports/`, `uploads/`; uploads are size-limited, extension-checked and
  content-sniffed; resumable-upload session URLs are never returned by the API.
- **Processes:** FFmpeg/Piper/PowerShell get argument arrays (no shell); secret and narration text reach PowerShell on
  stdin, base64-encoded.
- **Secrets:** DPAPI-encrypted, write-only through the API, redacted from logs, excluded from exports/backups. The
  OpenAI-compatible key is only sent over https (or to a server on this PC).
- **Untrusted input:** feed/page fetches allow http(s) on ports 80/443 to public addresses only, re-checked on every
  redirect hop (SSRF), with size/time caps and linear-time HTML stripping. Feed titles, page text and comments reach the
  AI only inside `<untrusted_…>` wrappers. Feed links that leave their feed's own site are never published; QC flags
  unexpected links/@mentions; auto mode never publishes comment-derived topics or non-primary research.
- **OAuth:** single-use state (10 min) and PKCE; callback pages show fixed text only.
- **Tunnels:** the optional Instagram `public_url` mode uses a separate share-only listener (port 8788) that serves one
  file per unguessable, expiring, revocable token and nothing else.
