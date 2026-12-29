# AI Social Manager — expert review, 13 October 2026

Four reviews, combined: live data checks, reliability (code reviewer), security (security reviewer), and product/growth plus local vs cloud (architect).

Every claim below was checked against the live database, the code or the PC itself. Where a number comes from a single small sample, it says so.

## The verdict in one paragraph

Technically the app is strong. Checked:
- 83/83 tests in a representative subset pass.
- Backups are verified after every run.
- Publishing is crash-safe: no double posts.
- OAuth uses state and PKCE.

**But what holds the channel back now is not the app.** It is recording and posting time, and the app is not wired into the way videos actually get posted: record on the Pixel, post by hand, paste the link.

There is also **one serious security problem**. It must be fixed **before** connecting Instagram or YouTube accounts.

**Running locally is the right choice**, with a few hardening steps (section 6).

## 1. What the numbers say (9 hand posts, checked 13 Oct)

| Post | Platform | Age | Views | Note |
|---|---|---|---|---|
| Lambi chat: ChatGPT bhool jaata hai | YouTube | 52 h | **162** | **52.5 % stayed**, 28 s average watch of 55 s |
| AI research paper (82 s) | YouTube | 28 h | 18 | only 20 % stayed, 6 s average watch |
| AI ko credit card doge? | YouTube | 74 h | 9 | |
| Online AI (AI voice) | YouTube | 266 h | 7 | |
| Lambi chat / research paper / credit card | Instagram | 28 h | 137 / 127 / 119 | real face; credit card brought 2 follows and 1 share |
| Two AI-voice posts | Instagram | 244 h | 20 / 49 | |

Three lessons:
1. **His real face gets 3–6× the views of an AI voice.**
2. **A searchable word in the YouTube title ("ChatGPT") wins.** Treat this as something to test: the "72 % of views from search" figure comes from one video with about 120 views.
3. **Long videos lose viewers at once.** At 82 s, the average viewer left after 6 s. At 55 s, half the viewers stayed.

## 2. What is actually happening (live data)

- **Pipeline:** 30 items.
  - 12 "scripted": waiting for his recording. 3 of them are from 2 Oct, and 2 are duplicates of "Lambi chat".
  - 9 "review": almost all stale. 4 are samples from 2 Oct; the rest are avatar tests, 1 expired news item and 1 video already posted by hand.
  - 1 approved: **"ChatGPT Custom Instructions"**, real camera, 13 renders. **Never posted.**
- **Posts through the app: 0.** All 9 posts were made by hand and are tracked as links.
  - Tracked links stay out of the learning loop, so the loop can never fill (`src/analytics/tracked-links.js:1-6`).
  - Recording a post by hand only works for videos approved in the app (`src/publishing/publisher.js:434-437`).
- **AI script writing:** 27 of 31 attempts failed in 7 days. Causes: the OpenAI key has no credit, and `gpt-6` is not a model name. Fixed on 12 Oct (Gemini is now the main AI, with fallbacks).
- **Unused so far** (0 rows each): comments, competitor watch, learning log, idea drafts.
- **Disk:**
  - Backups take 7.1 GB: 5 full copies of the same ~1.4 GB of recordings, all on the same laptop.
  - C: has 15 GB free.
  - The 11 Oct backup failed with "Write error" because the disk was full.
- **Effort split since 1 Oct:**
  - 67 app commits.
  - 171 files sent to the review folder, at least 82 of them avatar or voice tests.
  - Against that: 5 videos posted, 3 of them with his own face.

## 3. Security (fix first)

### HIGH — the Codex sandbox accounts can act as you (checked with Get-Acl)

`CodexSandboxUsers` and several unresolved capability SIDs have **Modify** on:
- Documents, Desktop and the Startup folder;
- `ai-social-manager\scripts\start.ps1`;
- `data\session.key`;
- **`AppData\Roaming\Microsoft\Protect`** (your DPAPI master keys).

The "AI Social Manager" task runs `start.ps1` **as the owner every 10 minutes**. So code running inside a Codex sandbox (for example a prompt-injected Codex) can change `start.ps1` or the app code and run as you within 10 minutes. From there it can decrypt every secret. Once Instagram or YouTube tokens exist, that includes posting.

- Likely root cause: Codex trusts the whole home folder `<home>` (the owner's whole home folder) with the "elevated" sandbox.
- **Fix** (system security settings, so only the owner can do it; an exact script can be prepared for him to read and run):
  1. In Codex, trust only the project folders, not the whole home folder.
  2. Run the **live** app from a separate folder that only the owner, SYSTEM and Administrators can write (dev/prod separation). Codex and Claude work in the dev copy; a release is a `git pull` into the live copy. Point the task and the shortcut at the live copy.
  3. Remove Codex access from `AppData\Roaming\Microsoft\Protect`, the Startup folder and Desktop.
  4. Set fixed paths for FFmpeg (`ASM_FFMPEG`/`ASM_FFPROBE`). It is found through PATH today, and PATH contains folders that do not exist, where a fake ffmpeg could be planted.

### MEDIUM
| What | Where | Fix |
|---|---|---|
| The AI base URL can point to any https host, so a stolen session can send the OpenAI key elsewhere | `src/core/settings.js:160`, `src/ai/models.js:47-49` | make it a local-only setting, like piperExe |
| `backup.copyToDir` accepts a UNC path (sends the backup and an NTLM hash to `\\attacker`) | `src/ops/backup.js:123-129` | local-only setting, and no UNC paths |
| Connecting always requests **publish** scopes, even in export_only mode | `src/publishing/instagram.js:18`, `youtube.js:28,42` | scopes by mode; read-only first (section 5) |
| Kaggle deletion in cloud rendering is not verified, and a failure is only a note | `src/cloud/batches.js:153-162` | verify after deleting; retry and alert if anything is left |

### LOW
- Backups contain no secrets or tokens (checked). They **do** contain his raw recordings, so encrypt them before they go to Drive.
- `pip install clearvoice` on Kaggle is unpinned; pin it with a hash.
- The share listener runs all the time. Add a `Tailscale-Funnel-Request` check.
- npm audit: 3 HIGH in `sharp`, pulled in through kokoro-js. The code path is not reachable, and npm has no fix.

**Done 14 Oct (branch fix/render-and-low-items):**
- The ClearVoice wheel installs only with its PyPI sha256; the voice model loads only at a pinned Hugging Face commit with a matching sha256.
- The share listener is open only while the Instagram upload method is `public_url`.
- Instagram's public base URL is named in `data\local-tools.json` only: no tunnel-domain allow-list could stop a stolen session, because anyone gets a free `*.trycloudflare.com` name.
- A reply is held by the emergency stop or the publishing pause, and needs the reply permission.
- The overview warns when an account can still post in export_only mode.
- Laptop renders that ran out of memory (x264 `malloc failed`) now run as many encodes as free memory allows.

**Still open:**
- ClearVoice's own dependencies install unhashed, as before. The real fix is a full hash lock made on a Kaggle machine (one cloud run, his go).
- Backup encryption before Drive.
- The ACL fix for the Codex sandbox accounts. `data\local-tools.json` protects only against a stolen session, not against them.

### Kaggle leftovers (checked 13 Oct, read-only)
- **No dataset with footage is left** on either account. Only today's running jobs, which delete themselves.
- **Old notebooks are left:** 15 on grvpal1 (6 Oct asm-asr / nemo / inspect runs) and 1 on grvpaltech1 (11 Oct asm-gen-v7talk16). Their outputs can hold transcripts or frames. Delete them once he says yes.

Checked and sound: single-use OAuth state, PKCE for Google, loopback redirects, DPAPI via stdin, Host allow-list + SameSite cookie + CSRF + Origin check, `/files/` real-path check, strict CSP, no secrets in logs, exports or git history.

## 4. Reliability (code reviewer; subset 83/83 pass)

| Level | What | Where | Fix |
|---|---|---|---|
| HIGH | Auto-draft writes scripts with no backlog limit, so the pile grows faster than he records | `src/jobs/handlers.js:173-188` | auto-draft only while fewer than 3 scripts wait; archive stale scripts after 14 days (news after 72 h) |
| HIGH | When copying the backup to the second folder fails, the whole backup job is marked failed, even though the local archive is fine | `src/ops/backup.js:113` | try/catch: a warning, not a failure |
| MEDIUM | The Telegram failure alert stops at 10 per minute; the cursor moves on, so the rest are lost | `src/notify/telegram.js:115` | no limit, or do not move the cursor past the cap |
| MEDIUM | The fallback error changes the original error object | `src/ai/llm.js:181-183` | build a new error |
| MEDIUM | No free-space check at the second backup folder | `src/ops/backup.js:60-73` | `statfs` before copying |

Solid: the job lease fence, transactions and WAL; reconciliation instead of re-sending a post after a crash; resumable uploads; `.part`→rename plus a restore drill after every backup; the AI smart switch.

## 5. What would help growth (ranked by views per hour of HIS time; all ₹0)

| # | What | Why | When |
|---|---|---|---|
| 1 | Post the approved "ChatGPT Custom Instructions" video. Archive the stale review items. Turn one "Lambi chat" duplicate into **Part 2** | A post today, and Lambi chat is the format that works | now, 30 min |
| 2 | **Recording day**: 3 scripts in one sitting, one setup checklist (lens, light, chest-up), a "say it again" retake | Setup is most of the cost per video; aim for 3 videos a week | now |
| 3 | Auto-draft limit (fewer than 3 waiting) + auto-archive | Stops the backlog that drains attention | now (small code change) |
| 4 | Checks at export: title is the problem as people type it + fix or number + "(Hindi)", 60 characters max; the problem stated in the first 1.5 s; **length ≤ 60 s**; the same words open the Instagram caption | The 12 Oct lessons become defaults | now |
| 5 | **Numbers arrive by themselves**: YouTube with `youtube.readonly` + `yt-analytics.readonly` only (Google consent screen in **Production**; in Testing the token expires every 7 days); Instagram with `instagram_business_basic` + `manage_insights`. Also the YouTube traffic-source / **search terms** report | 43 numbers were typed by hand. Search terms are a free keyword list | now (a code change for scopes) |
| 6 | Tag each hand post: real face or AI, hook type, length, series (one series name, not 12) | Without tags, 10 posts teach nothing | now |
| 7 | Each recording becomes YT Short + IG Reel, then an IG carousel 2–4 days later (the export already builds it) | 93 % of IG views came from non-followers | now |
| 8 | Hook A/B tests, posting time, topic scoring from search terms, comments → topics | needs 10 tagged posts | later |

**Hide until there are 10 posts:** competitor watch, idea inbox, learning page, comments, monthly recap, Veo/AI images/AI voice for posts, API publishing. Also limit Ideas to 5 picks, keep news to at most 10 % of the mix, and retire the second Python studio (port 8766).

**Time:** one evening a week for avatar experiments, outside the app. An avatar video ships only after one labelled avatar post gets as many views as his typical real-face video.

## 6. Is running locally right? Yes

| Option | Verdict |
|---|---|
| **a. Local + Kaggle + Telegram (now)** | **Keep.** ₹0; footage and DPAPI tokens stay on the laptop; nothing needs to run 24/7 (native scheduling posts with the PC off; numbers can be pulled later by date) |
| b. Free always-on server | No. Oracle, GCP, AWS and Fly need a card (against the no-card rule); the free hosts sleep or lose their disk |
| c. GitHub Actions cron | Only if the laptop is off for days at a time. It would mean keeping tokens in GitHub |

Hardening:
1. **Disk.** Back up the database every day (a few MB). Back up recordings only when they change. Keep 1 full archive. This frees about 5.7 GB. Refuse renders, backups and downloads below 8 GB free, and send a Telegram alert below 12 GB.
2. **Off-laptop copy at ₹0.** Google AI Pro includes 2 TB of Google One. Use Google Drive for desktop → My Computer → sync `data\uploads` and the snapshot folder. **Encrypt** them (7-Zip AES or Cryptomator), and **never** sync the live `app.db`/WAL. Do one restore test.
3. Sleep is fine: missed jobs run once on wake. Autostart and the watchdog are installed and verified.
4. Read-only scopes until upload is really needed.

## 7. APIs and tools worth adding (researched 13 Oct 2026; key facts checked on official pages)

The rule behind the ranking: **the app already reads 20 news feeds**, so more news will not bring more views. What is missing is **demand** (what people search for and watch) and **Hinglish caption quality**.

| # | Integration | What it adds | Cost / card | Checked |
|---|---|---|---|---|
| 1 | **YouTube Analytics API** (read-only OAuth) | `insightTrafficSourceDetail` with `YT_SEARCH` returns "the search term that led viewers to the video", a free keyword list for titles. Retention and "stayed to watch" also arrive by themselves | ₹0; a Google Cloud project with no billing needed | official dimensions page |
| 2 | **Instagram API with Instagram Login** (insights) | views, reach, skip rate, watch time by themselves | ₹0 | docs/PUBLISHING.md; he is setting it up |
| 3 | **Hinglish caption bake-off** on 2–3 min of his real voice | Whisper fails on Hinglish. Compare: **Gemini** (existing key, MM:SS segments), **Deepgram Nova-3 multilingual** (Hindi + English code-switching, word timestamps), **Sarvam Saaras codemix** (built for Hinglish) | Gemini: free tier. Deepgram: **$200 credit, "No credit card required"** (pricing page). Sarvam: ₹0.41–0.49/min after a signup credit whose amount is not stated, and the card rule is not stated | official pricing/docs pages |
| 4 | **YouTube Data API `videos.list chart=mostPopular regionCode=IN videoCategoryId=28`** | what India is watching in tech right now; checks a topic's demand before recording | 1 quota unit per call, on the existing key | official docs |
| 5 | **Bhashini** (Government of India) / **IndicXlit** | free transliteration (Devanagari ↔ Roman), useful if an engine returns Hindi in Devanagari | free; registration by form + email | search results; official portal not opened |
| 6 | **Gemini video understanding** | pick the best take, find fluffs, suggest titles from what he actually said | free tier, but **free-tier content may be used by Google to improve its products**, so his face footage would go under those terms. Use audio only, or decide first | docs |
| 7 | Pixabay video API | a second source of literal B-roll | free key | the card rule was not confirmed |

**Skip:**
- More news feeds (Hacker News, GNews, arXiv): the app already reads 20 sources.
- auto-editor: jump cuts already exist.
- Freesound: mostly CC-BY-NC, not safe for monetised videos.
- NewsAPI: the free tier is for development only.
- Reddit: high volume is paid.
- pytrends: unofficial.
- Instagram hashtag search: needs Facebook Login and allows only 30 hashtags a week.
- ElevenLabs Scribe free: about 30 min a month.
- Groq Whisper: it is still Whisper.
- YouTube auto-dubbing: his own voice is the point.

**Order:**
1. Read-only OAuth (YouTube Analytics + Instagram insights). This depends on fix T3 (scopes by mode).
2. The caption bake-off (Gemini now; Deepgram and Sarvam once he creates the accounts himself).
3. India tech trending on the Ideas page.
4. The winning caption engine becomes `captions.source`.
