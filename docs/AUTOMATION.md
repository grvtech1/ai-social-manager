# Automation — what runs by itself, and what still needs you

Added 2026-10-02. Everything here keeps the core rule: **nothing is published without your approval**,
and nothing factual is added without a source the app has actually read.

## Your weekly routine (~45–60 min)

| When | What | Where |
|---|---|---|
| Daily (phone, 2 min each) | A finished video arrives in Telegram with **Approve / Reject**. Watch it, tap. | Telegram |
| As needed | Record a screen demo when an idea needs one (the app tells you exactly what to show). | Studio → Add narration / media |
| Sunday 19:00 (automatic) | The **weekly bundle** exports every approved video with a dated plan. | `data\exports\week_<date>\WEEK_PLAN.md` |
| Sunday evening (~15 min) | Schedule each video natively: YouTube Studio → *Schedule*; Instagram app → *Schedule*. Both are free and publish with the PC off. | YouTube Studio, Instagram app |
| After posts go live | Paste the links into `posted_urls.csv` → Publishing → **Import posted links**. | Publishing |
| Weekly | Export YouTube Studio / Meta CSVs → Analytics → **Import a YouTube Studio or Meta export**. | Analytics |
| Monday | Glance at the **Idea inbox**; approve the ideas you like. | Research → Idea inbox |

## Video quality (batch 1)

- **Voice:** Kokoro-82M (Apache-2.0, free, runs on this PC, faster than real time). Setup → Production & voice → *Kokoro voice*
  with **Preview**. The model (~325 MB) downloads once into `data\models` (setup does this).
- **Motion (`dynamic`):** points appear as they are spoken, a slow zoom keeps every frame alive, and the hook punches in.
  `subtle` = fades only, `none` = static. Render time ≈ 2.5 minutes for a 40 s video on this laptop.
- **Captions:** the spoken word is highlighted in the accent colour. **Progress bar** along the top.
- **End card:** "Next: …" names the next planned video when one is scheduled within 3 days.
- **Series promise:** a series name that promises a length ("Under a Minute") is enforced by QC (`series.length`).
- **Screen recordings longer than the narration:** per media scene choose *speed up* (≤ 3×), *show it all* (scene grows up to
  +25 s) or *cut*, plus a start time. QC warns if anything was cut.
- **Standing decisions:** when approving, tick "remember" for the voice and the standard AI-voice disclosure; QC stops
  asking (change in Setup → Review, phone & export). Sources and anything unusual are always checked.
- **Production minutes:** optional field when approving → Analytics → *Time and money*.

## Phone review and alerts — Telegram (batch 2)

1. Telegram → **@BotFather** → `/newbot` → copy the token.
2. Setup → Secrets → *Telegram bot token* (encrypted with DPAPI).
3. Setup → Review, phone & export → **Pair my phone** → send the 6-digit code to your bot within 10 minutes.

Security: only the paired private chat is ever answered (other chats get no reply at all). Buttons carry single-use
tokens bound to one version **and** one QC report — after any edit or re-check the old buttons stop working. Approving
from the phone acknowledges exactly the warnings listed in that message, so watch the video first. Commands: `/status`,
`/queue`, `/stop` (emergency stop), `/resume` (asks to confirm). Telegram stores the chat on its servers (see
Operations → Data flows). Unpair any time.

## Weekly bundle, carousel and native imports (batch 2)

- **Bundle:** approved, unposted, non-sample videos get a day each (their calendar date if it falls in the week, else the
  first free day), numbered folders, `WEEK_PLAN.md`, `week_plan.csv` and `posted_urls.csv`. Build it any time from
  Publishing. CSV cells are protected against spreadsheet formula injection.
- **Carousel:** every export now includes `carousel/01.png…` (1080×1350) and a caption — a second Instagram post from the
  same script, best 2–4 days after the Reel.
- **Native CSV import:** YouTube Studio (*Analytics → Advanced mode → Export*) and Meta Business Suite (*Insights →
  Content → Export*) files are read as-is; columns are matched loosely, the "Total" row and videos not made here are
  skipped. Instagram posts recorded by link are later matched to their media ID automatically when Instagram is connected.

## Compounding (batch 3)

- **Learning loop:** each post is scored against your own posts on the same platform at ~72 h (60 % retention, 40 %
  shares/saves per 1k). A series only gains weight in the calendar (0.6–1.5×) after `minPostsForComparison` scored posts,
  shrunk toward neutral; hook angles are counted and shown, but nothing follows them (too few posts to tell). Patterns go to the learning log as
  hypotheses — your *supported/refuted* verdicts are never overwritten. Reports & learning → Learning log.
- **Idea inbox:** Mondays, when fewer than 10 unplanned ideas remain and an AI provider is set, 5 ideas are drafted
  **from stored research evidence only**. Every factual claim must quote that evidence word for word; the quote is
  matched against the stored text and re-checked on the live page; drafts that fail are marked "needs fixing". You can
  also add ideas by hand (same JSON shape as `config/idea-bank.json`).
- **YouTube demand + competitor watch:** add a free *YouTube Data API key* (Google Cloud → enable YouTube Data API v3 →
  Credentials → API key) in Secrets. Topics then get a "median views of recent matching Shorts (India)" signal, and the
  channels you list in Setup → Strategy → *Competitor references* (`@handle`, `UC…` id or URL) are tracked with outlier
  detection. The app caps itself at 60 of the 100 daily search calls and 3,000 of the 10,000 other daily quota units.
- **Revisits:** published videos whose sources later changed get an "Update:" topic; videos that clearly beat your
  average get a "Part 2:" topic after 45 days.
- **Monthly recap:** in the last three days of a month, the three strongest verified stories (different publishers)
  become an "AI this month" topic; each line is attributed to its own source.
- **Hinglish version:** Studio → *Hinglish version* (needs an AI provider). The built-in voices speak English only, so
  record the narration yourself — the render refuses Kokoro/English voices for Hindi/Hinglish scripts.
- **Rewrite one scene with AI:** Studio → Script & storyboard → *Rewrite with AI…* on a scene; claims stay the same.
- **AI images (optional, paid):** off until you add an OpenAI key. Default: GPT Image 2, portrait 1024×1536, medium —
  $0.041 per image (OpenAI's image-generation guide, checked 2026-10-02; `config/pricing.json`), counted against your budget. Images are labelled "AI-generated illustration" on screen and disclosed; never depict real
  people, real product screens or real events.

## New sources and ideas (2026-10-02)

- Indian feeds (verified live): MediaNama, Economic Times Tech, Mint Technology, The Indian Express Technology, Inc42.
  They cover general tech, so only items that mention AI become evidence. PIB, MeitY, IndiaAI and CERT-In had no working
  feed; Analytics India Magazine serves a web page instead of its feed to the app (added, disabled).
- New ideas: *Match your resume to one job* (advice), *The voice-clone call check* (US FTC alert, quotes verified),
  *Stop repeating yourself to AI* (OpenAI and Anthropic help pages, verified), *Ask AI in English, Hindi or Hinglish?*
  (a recorded test — QC blocks approval until the real recording is added), and the automatic monthly recap.
  No Indian government page on voice-clone scams could be verified, so the video cites the US FTC by name.

## You on screen

Presenter (your photo, camera clip, or a tested AI-avatar clip), the clip half (stock / recording / visual) and
voice recording in the dashboard: see [PRESENTER.md](PRESENTER.md).

**Human-first (on by default):** Human-only QC blocks AI voices, avatars and images; record in *talking points*
mode; captions show what you said; pauses are jump-cut; QC flags AI-sounding phrases and sourced numbers that
were not said. Details: [PRESENTER.md → Human-first](PRESENTER.md#human-first-your-voice-your-face-your-words-added-2026-10-02).

## Housekeeping

- **Autostart:** `scripts\install-autostart.ps1` (logon task; `uninstall-autostart.ps1` removes it).
- **Second backup copy:** Setup → Community, analytics, backups → *Also copy each backup to this folder* (copies go to its
  `ai-social-manager-backups` subfolder; e.g. a OneDrive
  folder). Backups contain the database and uploads, never secrets or tokens.
- **Pruning:** working files of old renders are deleted after `pruneRendersAfterDays` (14). Anything belonging to a
  current version, an active approval or a post is kept; exports and backups are never touched.

## Still manual, by design

Recording real demos and your own narration (Hinglish), the final approval, scheduling in the native apps while the
API projects are unaudited, and replying to comments. These are where trust and the creator's voice come from.
