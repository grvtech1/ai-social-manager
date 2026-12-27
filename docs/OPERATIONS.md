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
It opens the v2 screens. When you have chosen the new screens in that window (press "New screens"), it keeps opening those.

Single instance: a second start is refused while the first is running.

**When the laptop is busy:** the app runs with the priority of an ordinary program and puts its heavy work (videos, speech,
the browser that takes pictures) behind itself (`src/core/priority.js`). Windows also gives every scheduled task a low
priority on the disk and in memory; `install-autostart.ps1` sets the priority of an ordinary program (4). A task that was
installed before 27 Dec 2026 keeps the low one until you run that script again.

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

- Daily at 02:30 and on demand (`scripts\backup.ps1` or Operations → Back up now, which runs the same job): a consistent
  SQLite snapshot (`VACUUM INTO`) + your uploads, as `data\backups\backup-<time>.tar.gz`; the newest `backup.keep` are
  kept. Every backup is drilled at once (unpacked aside, SQLite integrity check, every upload present and hashed).
- Not included: renders/exports (re-render/re-export), secrets (DPAPI-bound to this Windows account — reconnect after
  restoring on another PC), stock clips (re-download), Meri videos (your own copies of videos kept elsewhere).
- **Backup folder off this laptop (the vault, `src/ops/vault.js`).** Setup → *Backup folder* = your Google Drive
  (`G:\My Drive` with Google Drive for desktop in "Stream files" mode), a OneDrive folder or a USB disk. The app keeps
  `<folder>\ai-social-manager-vault` there:
  - `blobs\<ab>\<sha256>`: each upload stored **once**, named by its SHA-256 (a hash index in `data\cache` means a
    daily run reads only new files); `snapshots\<time>\app.db.gz` + `manifest.json`: the database and the uploads it
    needs. A daily snapshot adds a few MB plus whatever you recorded that day.
  - Written as `.part` and renamed when complete; each new upload is read back and hash-checked; each snapshot is
    checked once written (database integrity, every upload present, every upload its database names in it).
  - Kept by a calendar: the newest 3, the last of each of the newest 30 days, the first of each of the newest 12
    months; uploads no kept snapshot names go a day later.
  - Google Drive for desktop holds each new file on C: until it has uploaded it (and `G:` reports C:'s free space), so
    the vault stops writing while that would leave less than 3 GB free (what renders need); the next run carries on.
    The first run uploads every recording once (about 1.5 GB in Oct 2026); later runs only what is new.
  - With the folder set, the backup on this laptop holds the database only (`backup-<time>-db.tar.gz`, a few MB).
    Full backups made before are never removed by the app (the newest `keep` of each kind are kept): delete them in
    Operations once the vault test passes.
  - A failing vault never fails the job (the laptop copy is complete): it is reported in Operations and on Telegram.
  - Operations → *Test vault* checks the newest snapshot (database unpacked aside, three uploads re-hashed, which
    downloads them in stream mode); *Restore from the vault* stages a snapshot (database + uploads, each hash-checked)
    and needs about three times the snapshot's size free on C: (Drive's cache, the staged copy, the installed copy).
    Each daily run also re-hashes the two stored uploads checked longest ago and stores a damaged one again.
  - A network share (UNC path or network drive) is refused, also through a link; a stored share is reset to off when
    settings load, so not even the status on Operations opens it.
- **The folder is not trusted on the way back** (security review 18 Oct): anyone who can write to his Google Drive
  (his account, an app he gave Drive access, a shared folder) could put a snapshot there.
  - A manifest must name its own folder and a time just after it; sizes and hashes are held to what it says (a file
    bigger than that is refused before it fills the disk); a folder stamped in the future is never listed or counted.
  - A database with a view or trigger is refused, from the vault or a local backup (the app's schema has none; a
    trigger would run on the app's own writes after a restore).
  - `data\vault-known.json` lists the manifests this app wrote. A snapshot not on it (a new PC, a reinstall, or a
    planted one) restores only after a second, explicit "it is mine" (the API answers 409 `untrusted_snapshot`).
  - A restored database is installed locked down, in the same transaction that installs it (`src/ops/after-restore.js`;
    a failure leaves the current data in place): the emergency stop is on (old schedules come back with the database):
    lift it in Operations once everything looks right. From an unknown snapshot also: the worker is paused, queued
    jobs are cancelled (a capture job would open their web addresses), Telegram is unpaired (pair again on the
    laptop), and an AI address Setup would refuse is removed.
  - Staleness, the last-failure alert and the snapshot Test vault and Restore start from go by the newest snapshot this
    laptop made, so a planted one cannot hide a backup that stopped; a stamp more than 15 minutes in the future is
    ignored.
  - Not done (availability only, he can roll back to `app.db.pre-restore-*`): table definitions are not compared with
    the migrations, and SQLite's integrity check runs on the app's main thread.
  - Not done: the vault is not encrypted (Google holds his recordings in his account, as with anything in Drive), and a
    restore on a new PC is trust-on-first-use. Encryption with a passphrase he keeps is the next step if he wants it.
- Restore: `scripts\restore.ps1` lists backups; `scripts\restore.ps1 -Name <file>` stops the app, keeps the current
  database as `app.db.pre-restore-<time>`, applies the backup and restarts. A database-only backup keeps the uploads
  on this laptop as they are (and is refused when one it names is missing: restore from the vault instead).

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
