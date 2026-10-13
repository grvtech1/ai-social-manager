# Operations guide

## What "local" means here

| Runs on this PC | External (only when configured) |
|---|---|
| Dashboard, database, job queue, scheduler, rendering (FFmpeg, resvg), Kokoro and Windows voices, QC, exports, backups, encrypted secrets | AI drafting (Anthropic / OpenAI-compatible API), paid voices, YouTube & Instagram APIs, public research feeds, Hacker News and YouTube search, Telegram (phone review), one-time Kokoro model download, optional image generation |

AI inference is **not** local unless you point the OpenAI-compatible provider at a local server (e.g. Ollama). This
laptop (Intel UHD, 8 GB RAM) is not suited to large local models. **Operations → Data flows** lists every external flow.

## Start, stop, status

```powershell
scripts\start.ps1          # background process; logs in data\logs (stdout.log, stderr.log, app-YYYY-MM-DD.jsonl)
scripts\status.ps1         # health, worker, alerts
scripts\stop.ps1           # graceful (finishes or parks the current job), then ends the process if needed
scripts\install-autostart.ps1   # optional: start at Windows logon (Task Scheduler, your user only)
scripts\install-shortcut.ps1    # optional: "AI PopUp" Desktop + Start shortcut = start.ps1 -AppWindow, run hidden
```

The shortcut opens the dashboard in its own Edge window (app mode; the default browser if Edge is missing). It runs
without a console, so a start-up failure is shown in a message box with the end of `data\logs\stderr.log`.

Single instance: a second start is refused while the first is running.

**Signing in:** `start.ps1` opens `http://127.0.0.1:8787/launch?k=…` with the private key from `data\session.key`, which
sets a one-year HttpOnly cookie in that browser. Opening `http://127.0.0.1:8787` in a browser that was never launched
this way shows *Sign-in needed* — run `scripts\start.ps1` again (it just reopens the browser if the app is running).
Delete `data\session.key` and restart to invalidate every signed-in browser.

## Sleep, shutdown and lost connectivity

Local scheduling only works **while the app is running and the PC is awake.**

- **Publish slots:** if a slot passes while the PC sleeps, the configured policy applies when the app sees it:
  `hold_for_review` (default — never publish late automatically; the post becomes *missed* and the item returns to
  *approved* for you to reschedule), `publish_if_within_window` (publish if late by less than N hours), or `skip`.
  A grace period (default 30 min) absorbs short delays.
- **Daily work** (research 07:30, auto-drafting, token refresh, backup 02:30, weekly report Mon 09:00) is keyed by date:
  after sleep it runs **once** on the next scheduler tick — never twice.
- The scheduler records every gap > 3 min (Operations → Controls → *Missed-time gaps*).
- **No internet:** fetch/upload jobs fail with a retryable error and back off exponentially (30 s → 1 h, capped attempts);
  uploads resume where they stopped.
- To publish reliably at set times: keep the laptop plugged in with sleep set to *Never* around posting times
  (Settings → System → Power), or enable YouTube *Upload early with publishAt* (needs an audited Google project).
  Instagram Reels cannot be scheduled through the API, so Instagram always needs the PC on.

## Crashes and restarts

Jobs are stored in SQLite with leases. On start (and every 30 s) expired leases are recovered:
render/script/research jobs are re-queued; an interrupted **publish** job is never blindly retried — the post moves to
*needs reconciliation* and the reconciler checks YouTube/Instagram first. `scripts\recover.ps1` restarts the app and
prints everything that needs you (`node scripts/ops.mjs attention` prints it without restarting).

## Emergency stop and pauses

The red **Emergency stop** (sidebar) blocks every publish immediately; an upload in progress stops at the next chunk/step
and resumes later from the same session. Operations → Controls can separately pause the worker, the scheduler, paid
generation, or publishing. Paused jobs resume automatically when you lift the pause.

## Token expiry

| Platform | Lifetime | What the app does |
|---|---|---|
| YouTube | Access 1 h (auto-refresh). Refresh token: **7 days in Testing mode**, long-lived when published | Daily check; on `invalid_grant` the account shows *expired* and the overview alerts you → Reconnect |
| Instagram | Long-lived 60 days | Refreshed daily once ≥ 24 h old (while the app runs). If the app was off > 60 days → Reconnect |

## Costs and limits

- Free by default: template drafting, Windows voice, rendering, QC.
- Paid calls pass a gate before running: per-job cap, daily and monthly limits (Asia/Kolkata day), and the *paid
  generation* pause. Unknown prices block the call (so limits are always enforceable).
- Estimates are recorded before the call and **actual** cost from the provider's token usage afterwards
  (Operations → Costs). Identical AI requests are cached.
- When a limit is hit, the job **pauses** (not fails) with the reason and the fix; paused generation resumes the next
  day or when you raise the limit. Typical Claude Opus 5.5 cost: ~$0.05–0.15 per script at medium effort.

## Backups and restore

- Daily at 02:30 and on demand (`scripts\backup.ps1` or Operations → Back up now): a consistent SQLite snapshot
  (`VACUUM INTO`) + your uploads, as `data\backups\backup-<time>.tar.gz`; the newest 10 are kept.
- Not included: renders/exports (re-render/re-export), secrets (DPAPI-bound to this Windows account — reconnect after
  restoring on another PC).
- Optional second copy: set Setup → *Also copy each backup to this folder* (e.g. a OneDrive folder) to keep the same
  number of copies off this disk.
- Restore: `scripts\restore.ps1` lists backups; `scripts\restore.ps1 -Name <file>` stops the app, keeps the current
  database as `app.db.pre-restore-<time>`, applies the backup and restarts.

## Daily schedule (while the app runs)

Research at `research.dailyTime`, then +20 min auto-draft, +30 min YouTube demand/competitors, +40 min revisits,
+45 min monthly recap (last 3 days of a month), Mondays +50 min idea refill. 06:00 token refresh, 08:00 experiments,
09:00/18:00 comments (if enabled), backup at `backup.dailyTime` then render pruning 15 min later; the weekly report (which
first recomputes the learning loop) and the weekly bundle on their configured days. Telegram alerts are checked every
minute. Anything missed while the PC slept runs once on the next tick.

## Disk space

Each render ≈ 20–40 MB, each export another copy (plus carousel PNGs). Old render folders that no current version, active
approval or post uses are pruned after `backup.pruneRendersAfterDays` (default 14); renders of approved/published versions
are kept as the audit trail. Delete old exports from `data\exports` when needed. The Kokoro voice model takes ~325 MB in
`data\models`.

## Logs and failures

- Structured JSON lines with secrets redacted: `data\logs\app-YYYY-MM-DD.jsonl` (Operations → Logs).
- Every job keeps an event log (Operations → Jobs → Log). Failed jobs show the error and a hint; *Retry* re-queues
  (publish jobs are retried from the post so remote state is checked first).
- Common fixes: *FFmpeg not found* → `scripts\setup.ps1`; *port in use* → another instance or app on 8787 (set `ASM_PORT`);
  *Windows voice failed* → check Settings → Speech voices or switch voice provider.
