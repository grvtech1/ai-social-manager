# Publishing and platform adapters

Requirements below were checked against the official documentation on **2026-10-01**. Platform rules change; items marked
*unverified* could not be confirmed from official pages and are handled conservatively.

## Modes (Setup → Publishing)

| Mode | Behaviour |
|---|---|
| **Export only** (default) | Approved videos are exported as a complete upload package. Nothing is sent to any platform. |
| **Publish approved** | You click Publish/Schedule on an approved version; the app uploads via the official APIs. |
| **Auto (rules)** | After QC, an item is auto-approved and scheduled only if: its series is allow-listed, QC has no fail and no warn, every manual check is pre-acknowledged by you in settings, the topic score ≥ the minimum, the daily cap isn't reached. Freshness re-checks, emergency stop and spending limits still apply. Samples are never auto-published. |

Every publish re-checks at execution time: emergency stop/pause, mode, the approval still matching the exact package hash
and video SHA-256, a fresh source re-check for time-sensitive content (changed/removed sources → *held for review* and
approval revoked), the missed-slot policy, and the account connection.

## Duplicate prevention and recovery

- One post row per (content, platform, version); a post is claimed atomically (`scheduled → uploading`) so two workers
  or a double click cannot publish twice. A second post to a platform where the content is already live is refused.
- YouTube: the resumable session URI is saved before any bytes are sent; after a crash the app queries the session and
  **resumes**, or finds the finished video, instead of creating a new one.
- Instagram: container ID, upload flag and media ID are saved after each step; a resumed run continues from the last
  completed step and never calls `media_publish` twice.
- **Offline at the slot** (18 Oct 2026: a 3-minute DNS outage at 10:00 left 104 stuck): a failure where no connection
  was made (`ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, no route, connect timeout: `src/publishing/http.js`) reached
  nothing, so it cannot duplicate a post. The post stays *scheduled* and is tried again (30 s, 1, 2, 4, then every
  5 min) while the slot's grace lasts (Setup → Publishing, 30 min by default); the try after that follows the
  missed-slot policy, never a silent post hours late. A saved upload session (YouTube URI, Instagram container,
  Facebook video) is resumed on each try.
- Any ambiguous result (network drop after connecting, process killed) sets the post to **needs reconciliation**. The
  reconciler checks the platform (session status, recent uploads by exact title / recent media by exact caption); while
  the network is down it keeps asking for about an hour (8 tries). It records an existing post, resumes an unfinished
  one, and when nothing exists remotely it publishes again straight away within the slot's grace (no duplicate is
  possible), or marks the post *missed* (reschedule / publish now) after it.
- One case is never retried on its own: Instagram reports the saved container as PUBLISHED, but the Reel is not
  found by its caption. That is proof it went live, not that it is missing, so the post waits for him: paste the
  Reel's link in Studio → *I posted it by hand* (it settles that same post as published), or, if it really is not
  on Instagram, press *Retry* on the Publishing page (a fresh upload).

## YouTube Shorts (YouTube Data API v3 + YouTube Analytics API v2)

| Topic | Fact (source) |
|---|---|
| OAuth | Desktop/installed-app flow, loopback redirect `http://127.0.0.1:<port>`, PKCE S256; token `https://oauth2.googleapis.com/token`, revoke `https://oauth2.googleapis.com/revoke` ([native app OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)) |
| Testing-mode tokens | Refresh tokens expire after 7 days while the consent screen is in *Testing* |
| Unaudited projects | Since the [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert) page update of **2026-10-08**: "Videos uploaded from unverified API projects are not restricted to private viewing mode." (The 28 Jul 2020 private lock is still listed in the revision history, with no announcement of the change; [audits](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits).) The app records the status YouTube actually reports: an upload YouTube keeps private is `uploaded_private`, never published. The first upload is the test. |
| Upload | Resumable protocol: initiate with `X-Upload-Content-Length/Type`, chunks in multiples of 256 KiB, `308 Resume Incomplete`, status query with `Content-Range: bytes */size` ([guide](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)). Session lifetime is not published (*unverified*; a 404 means start again after reconciliation). |
| Quota | Inspect the current allocation and usage in your Google Cloud project; connecting a channel does not establish its granted limits ([quota documentation](https://developers.google.com/youtube/v3/determine_quota_cost)). |
| Shorts | No API flag: vertical/square video ≤ 3 minutes is classified as a Short. Title ≤ 100 chars, description ≤ 5,000 bytes, tags ≤ 500 chars, no `<`/`>`. |
| Scheduling | `status.privacyStatus=private` + `status.publishAt` (optional setting *Upload early with publishAt* — works with the PC off, but only for audited projects). Default: the app uploads at the scheduled time. |
| AI disclosure | `status.containsSyntheticMedia` (added 30 Oct 2024) — for realistic altered/synthetic depictions of real people, places or events. Default **off** for diagram explainers; editable per video. |
| Processing | `processing_remote` means YouTube has not confirmed completion. A durable check runs again without another upload; after 12 processing checks it requests reconciliation. Failed/rejected processing is surfaced with the reason. |
| Cover (thumbnail) | After the upload the app sends **the cover you chose** in Studio → Cover with `thumbnails.set` (covered by the `youtube.upload` scope; tried once per upload). YouTube may refuse it (403) and keep its own frame, for example while the video is still processing ([thumbnails.set](https://developers.google.com/youtube/v3/docs/thumbnails/set) no longer limits Shorts thumbnails to Partner Program channels, Nov 2026). A refusal is a note on the post that names the Apply cover button, never a failed publish. The automatic cover is never uploaded. Seen on 17 Oct: YouTube accepted his cover for a Short and it became the video's standard 16:9 thumbnail (search, suggested, `i.ytimg.com/vi/<id>/hqdefault.jpg`); the Shorts feed shows no thumbnail at all, and the vertical Shorts shelf/tab shows YouTube's own frame unless the channel has custom Shorts thumbnails. A posted video gets the cover chosen now from Publishing → Posts → **Apply cover**. |
| Analytics | `views` (since 31 Mar 2025 every Shorts play/replay), `engagedViews`, `estimatedMinutesWatched`, `averageViewDuration`, `averageViewPercentage`, likes, comments, shares, subscribersGained/Lost; retention via `elapsedVideoTimeRatio` × `audienceWatchRatio` ([metrics](https://developers.google.com/youtube/analytics/metrics)). |

## Instagram Reels (Instagram API with Instagram Login, Graph v26.0)

| Topic | Fact (source) |
|---|---|
| Account | Professional (Business/Creator); **no Facebook Page** needed with Instagram Login ([overview](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/)) |
| Access | Development mode works for accounts with a role on the app; App Review/Advanced Access only for accounts you don't manage |
| Tokens | Short-lived 1 h → long-lived 60 days (`ig_exchange_token`); refresh with `ig_refresh_token` once ≥ 24 h old. Redirect URIs must exactly match the app settings; whether `http://localhost` is accepted is *unverified* → pasted-token option provided. |
| Straight to Meta (first choice) | `upload_type=resumable` exists only for "Instagram API with **Facebook Login**" (Meta's page "Upload Video to Meta Servers", read 30 Dec 2026): `graph.facebook.com` with the **Facebook Page token**, `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`. Used when a connected Page has both permissions and is linked to the **same** Instagram account (id or username; never another account): `src/publishing/instagram-direct.js`. An upload that drops goes on from the byte Meta has (`video_status` of the container). Only the parameters Meta lists are sent, so a Trial Reel, or "Also share Reels to the feed" switched off, keeps the way below. Set-up: `docs/CREDENTIALS.md`. |
| When the other way takes over | Only while nothing can be live: Meta refused the container, the upload or the publish step with a clear no, its token died before that, or the direct way failed twice for the post (`directRuns` in the saved progress). The container is then forgotten, so the app never publishes it. Once `media_publish` was sent without a clear no (`sendingAt`), a second way is never started: the post is checked first, on the same host with the same token (`route`); when the Page's token is refused, the account is searched with the Instagram token, and if the Reel is not found the post waits for your check. After three such tries on the one container (`tries`), or when that container expired or failed, the app stops and waits for your check: it never starts a fresh upload by itself then. A failed or missed post in that state also blocks a new version of the video until you cancel it. |
| The post's id | Numbers, comments and comment-to-DM use the Instagram Login token, so a Reel made straight to Meta is looked up by its shortcode with that token and that id is kept; if it cannot be found, the shortcode is kept and the first numbers reading (about a day later) turns it into the id: comments and comment-to-DM of that Reel wait until then. |
| Upload | `POST /{ig-user-id}/media` with `media_type=REELS`, `upload_type=resumable` → upload the file to `rupload.facebook.com/ig-api-upload/{version}/{container}` with `Authorization: OAuth …`, `offset`, `file_size` — **no public URL needed** ([content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)) |
| Automatic link | Some accounts refuse the resumable upload: container creation answers "The parameter `video_url` is required" (his account, 17 Oct). The app then sends the video once more as `video_url` through the **temporary link** (the same one covers and carousels use): a share link for the approved video only, at most 30 min, ended as soon as Instagram's try is over (and every share link left open is ended when the app starts). If the temporary link cannot open, the post fails with Instagram's reason first and the link problem after it. |
| Fallback | `video_url` mode with a *controlled temporary link*: set upload method `public_url` and an HTTPS base URL for your own tunnel (e.g. cloudflared). **Point the tunnel only at the share port `8788`** (`ASM_SHARE_PORT`, never the dashboard port 8787). That listener answers nothing but `GET /share/<256-bit token>`: one file, expiring in 2 h and revoked as soon as the publish step finishes. It is open only while a valid tunnel address is named (see below); without one nobody outside can reach it anyway. The tunnel's address is named as `publicBaseUrl` (a plain `https://host` origin) in `data\local-tools.json` on the PC, never in the dashboard: a stolen session could otherwise point Instagram at another server and have a different video posted. |
| Cover | **The cover you chose** goes as `cover_url`: a JPEG behind a one-time share link, revoked when the publish step ends. The link goes through the tunnel named as `publicBaseUrl` in `data\local-tools.json`. Without one, the cover is first put on your Facebook Page as an **unpublished photo** (nobody sees it; `src/publishing/page-picture.js`), its public address is used, and the photo is deleted when the step ends (or at the next run, when the app was stopped in between); this needs only the Page connection with `pages_manage_posts` and "Post to Facebook" on. If Facebook refuses, the copy is smaller, or Instagram cannot fetch it, the cover goes through the **temporary link** the step opens itself (see *Instagram image posts* below; needs `scripts\get-cloudflared.ps1` once). With neither, Instagram shows the frame at `thumb_offset` and the post gets a note: set the cover in the Instagram app (Reel → ⋯ → Edit → Cover; your cover is in the export as `cover.png`). A cover that cannot be prepared, or a temporary link that does not open, never stops the Reel. |
| Status/publish | Poll container `status_code` (IN_PROGRESS/FINISHED/ERROR/EXPIRED/PUBLISHED); containers expire after 24 h; `POST /{ig-user-id}/media_publish`; permalink via `GET /{media-id}?fields=permalink` |
| Limits | 100 API-published posts per 24 h (`/content_publishing_limit`); caption ≤ 2,200 chars, ≤ 30 hashtags (the app defaults to 5) |
| Video | MP4/MOV, H.264/HEVC, AAC ≤ 48 kHz, 23–60 fps, ≤ 300 MB, 3 s–15 min, 9:16 recommended — the app's masters (1080×1920, 30 fps, H.264 High, AAC 48 kHz, fast-start) meet these |
| Scheduling | Not available for Reels through the API → the app publishes at the scheduled time (**PC must be on**) |
| AI label | `is_ai_generated=true` on the container sets Instagram's "AI info" label. Default **on** when narration is synthetic or images are AI-generated; editable per video. |
| Insights | `views`, `reach`, `saved`, `shares`, `likes`, `comments`, `total_interactions`, `ig_reels_avg_watch_time`, `ig_reels_video_view_total_time`, `follows`, `profile_visits`, `reels_skip_rate`; `plays`/`impressions` deprecated 21 Apr 2025. No retention curve via the API. Metrics the API rejects are stored as *unavailable* with the reason. |

## Facebook Page (Graph API v26.0)

Checked against Meta's official pages on **2026-10-15**: [Reels publishing](https://developers.facebook.com/docs/video-api/guides/reels-publishing), [Page photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/), [Page feed](https://developers.facebook.com/docs/graph-api/reference/page/feed/), [video insights](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/), [changelog](https://developers.facebook.com/docs/graph-api/changelog) (v26.0, 29 Jul 2026).

| Topic | Fact (source) |
|---|---|
| Where | A Facebook **Page** (not a personal profile). The token is a Page access token from a user who can *Create content* on the Page. |
| Permissions | `pages_show_list`, `pages_read_engagement`, `read_insights`, `pages_manage_engagement` (reading the Page and Reel numbers), plus `pages_manage_posts` and `pages_read_user_content` (his chosen cover on a Reel) and the optional `instagram_basic`, `instagram_content_publish` (Instagram Reels straight to Meta) only when Mode is *publish_approved* or *auto* — least privilege, as for Instagram and YouTube: in Export only a token that can post raises the same Overview warning. Development mode works for your own Page (you have a role on the app). |
| Connect | Graph API Explorer → your app → *Get User Access Token* with those permissions → Publishing → Facebook → **Paste a token**. The app checks it (`debug_token`), exchanges it with the **Facebook app ID + secret** (Setup → Secrets) for a long-lived user token, and keeps the chosen Page's token, which then **does not expire**. Several Pages: the app asks which one (names only; tokens never leave the server). A pasted Page token is kept only if it never expires. Encrypted with DPAPI; never shown again. A daily check marks the account expired if Facebook refuses the token. |
| Videos | **Facebook Reels**: `POST /{page}/video_reels upload_phase=start` → the file itself to `rupload.facebook.com/video-upload/v26.0/{video}` (OAuth header, `offset`, `file_size`) → `upload_phase=finish, video_state=PUBLISHED, description`. The description is the **approved Instagram caption** (it carries the hook, sources, AI disclosure and hashtags). Reels must be **3–90 s**, 9:16 (the app refuses longer ones before uploading). 30 API Reels per 24 h. Every step is saved: a crash resumes, and a finish that already reached Facebook is recognised from the video's own status, so a Reel is never published twice. Reconciliation reads the video status or finds the Reel by its description. |
| Cover | Right after the Reel is published, **the cover you chose** goes on it: `POST /{video}/thumbnails` with the picture itself (multipart `source`, `is_preferred=true`; the Reels guide's "Add a custom cover photo for your reel", [video thumbnails](https://developers.facebook.com/docs/graph-api/reference/video/thumbnails/); 10 MB max, the video's 9:16; needs `pages_manage_engagement` and `pages_read_user_content`). Tried once per post (17 Oct); a refusal is a note on the post, never a failed publish, and **Apply cover** in Publishing → Posts tries again with one click (also for a cover chosen after posting): it shows the picture first, sends only the cover still chosen in Studio, at most once a minute per post, stops if the emergency stop is pressed meanwhile, and keeps the sha256 of the exact picture with the post and in the audit log (actor `owner` or `phone`). |
| Which videos | **Facebook follows Instagram**: when `facebook` is in Setup → Publishing → Platforms, any video made for Instagram can also go to the Page (same video, same caption) — tick *Facebook Reels* in Publish. Videos created after Facebook is enabled list it as a target and ask for a Facebook post like the others. |
| Image posts | One Page post with all the slides: each picture uploaded **as a file** (`/{page}/photos`, multipart `source`, `published=false`), then `/{page}/feed` with `attached_media`. **No public link or tunnel.** A post request that went out just before a crash is found by its text, never made twice; an edit before the post itself was made drops the pictures already sent. News posts re-check their sources first (a post already live on Instagram stays as it is). |
| Numbers | Reels: `fb_reels_total_plays` (views), `blue_reels_play_count`, `fb_reels_replay_count`, `post_impressions_unique` (reach), `post_video_avg_time_watched` / `post_video_view_time` (ms), `post_video_followers`, reactions, comments, shares — at 24 h / 72 h / 7 d for app posts, every morning for tracked links. Values Facebook leaves out are stored as *unavailable*, never guessed. |
| Not in v1 | Comments/replies on Facebook, Facebook in the learning loop (it stays YouTube + Instagram). |

## Instagram image posts (carousels)

Checked against the official [content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/) page on **2026-10-14**.

| Topic | Fact (source) |
|---|---|
| How Instagram gets the pictures | Only from a **public https link** (`image_url`): "We cURL media used in publishing attempts, so the media must be hosted on a publicly accessible server." The resumable upload (`upload_type=resumable`) is for **videos only**. |
| Format and size | JPEG only (the app's slides are 1080×1350 JPEGs); 2–10 items per carousel; a carousel counts as one post towards the 100 API posts per 24 h. |
| Steps | One item container per picture (`image_url`, `is_carousel_item=true`) → wait until each is `FINISHED` → one `CAROUSEL` container with the children and the caption → `media_publish` → permalink. Progress is saved after each step: a second press resumes and never posts twice. |
| Pictures through the Page | With no tunnel named on this PC, the pictures are first put on your Facebook Page as unpublished photos (as for a Reel's cover above), used as `image_url` in full size and deleted when the step ends. If any of them cannot be used, or Instagram cannot take one before the carousel is made, the temporary link gives them. |
| The temporary link | Otherwise **Publish** opens a Cloudflare *quick tunnel* (free, no account): `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8788`, a random `https://<words>.trycloudflare.com` address read from cloudflared's own output (never from the dashboard). It points **only at the share port 8788**, whose listener answers nothing but `GET/HEAD /share/<256-bit token>[.jpg]` for this post's approved pictures, links that expire in 2 h and are revoked when the step ends. Before cloudflared starts, the app **takes the share port itself** (if another program holds it, nothing opens) and checks cloudflared's SHA-256 against the pinned build. Once connected, a one-off secret link with random bytes is fetched **through** the tunnel: a different answer refuses the link (nothing is sent); no answer within ~30 s goes ahead (local DNS can lag; the port is the app's, and Instagram reports a picture it cannot fetch). The tunnel closes as soon as the step has ended, success or not, and after 30 min at the latest. Steps that overlap share one tunnel. A tunnel left by a crash is stopped at the next start (`data\tunnel.pid`, only when that process runs cloudflared with this quick tunnel; `scripts\stop.ps1` does the same after a forced stop). Refused requests (made-up links) are throttled at 120/min; real links are never throttled. |
| Setup (once) | `scripts\get-cloudflared.ps1` downloads one pinned cloudflared release (2026.9.1) from GitHub into `data\tools\cloudflared\` and keeps it only when its SHA-256 matches (the same value the app checks before every start; a test keeps the two equal). Your own copy of the same build can be named as `cloudflaredExe` in `data\local-tools.json`. A tunnel named as `publicBaseUrl` there (Tailscale Funnel, your own cloudflared tunnel) is used first when present. |
| YouTube | There is **no API for YouTube image posts**: the Posts page explains the Studio steps (Create → Create post) and *Mark posted*. |

## When an integration is unavailable

Export is always available: `data\exports\<date>_<slug>_v<N>\` contains `video.mp4`, `cover.png`, `captions.srt/.vtt`,
`youtube\title.txt / description.txt / tags.txt / upload-settings.json`, `instagram\caption.txt / settings.json`,
`script.md`, `sources.md`, `checklist.md` (manual upload steps incl. AI-label settings) and `manifest.json` with
`"status": "EXPORTED — NOT PUBLISHED"` and the approved hashes. After uploading by hand, use **Record manual post** so
analytics can follow it (recorded as *reported by you*).

## Failure messages you may see

| Message | Meaning / action |
|---|---|
| *Publishing mode is "Export only"* | Change mode in Setup, or export. |
| *YouTube access expired* | Reconnect; in Testing mode tokens last 7 days. |
| *uploaded private* | Unaudited Google project; publish manually in YouTube Studio or apply for the audit. |
| *Missed its slot by N min* | PC was asleep/off; policy *hold_for_review* kept it unpublished. Reschedule or publish now. |
| *Held: sources changed* | A time-sensitive source changed or disappeared; re-read, edit, re-approve. |
| *Instagram publishing limit reached* | 100 posts/24 h; the job retries later. |
| *The free tunnel helper (cloudflared) is not on this PC* | Run `scripts\get-cloudflared.ps1` once, or post the image post from your phone. |
| *Choose the Facebook Page the app posts to* | Your login manages several Pages: pick one in the dialog and press Connect again. |
| *The token lacks permission to post: …* | Make a new token in Graph API Explorer with the listed permissions ticked, allow your Page, paste it again. |
| *Facebook Reels can be at most 90 seconds* | Publish a shorter cut, or post this one on Facebook by hand. |
| *Facebook refused the Page token* | The token was revoked (password change, app removed): paste a new one in Publishing → Facebook. |
| *The temporary link for Instagram did not open / could not open* | cloudflared could not reach Cloudflare (internet down, a firewall or DNS filter blocking `trycloudflare.com`). Nothing was sent: press Publish again later. |
| *cloudflared … is not the build this app runs* | The file in `data\tools\cloudflared\` (or `cloudflaredExe`) changed: run `scripts\get-cloudflared.ps1` again. |
| *The share port 8788 is in use by another program* / *reached another program, not this app* | Something else answers on the share port: nothing was sent. Close that program (or restart the PC) and press Publish again. |
| *Instagram … failed: … could not be fetched / Only photo or video can be accepted* | Instagram could not download a picture through the link. Nothing was published: press Publish again (it resumes). |
| *needs reconciliation* | Checking the platform before any retry; wait or press *Check platform*. |
| *Instagram says this Reel was published, but the app could not find it* | Open Instagram. There: paste its link in Studio → *I posted it by hand*. Not there: press *Retry* (a fresh upload). |
| *Cancelled here, but it is already on …* | Cancel stopped everything still on the laptop; a platform that already had the video keeps it: remove it there by hand. |
| *offline; trying again at HH:MM UTC* | No connection at the slot: nothing reached the platform. The app tries again while the slot's grace lasts, then follows the missed-slot policy. |


## Comment → DM (private replies)

**Connected is not a delivery test.** A saved comments scope records what this app requested;
it is not independent proof of Meta's actual granted access. If the comments list is empty,
the worker checks the Reel's `comments_count`. A positive total with zero readable comments
is reported as a visibility warning, not “nobody new”. The latest worker warning stays on the
video's Community → Comment → DM card and is replaced when a later check succeeds.
The count alone does not prove the cause; the usual one is an unpublished Meta app (Development mode
shows the app only the comments of accounts with a role on it), as on 22 Oct 2026 (5 counted, 0 readable).
A Reel with this warning keeps its normal interval (3–30-day-old Reels every 30 minutes), so the extra
count read never runs every 5 minutes; checks of Reels the rule no longer reads are dropped.
It does not generate recipient IDs, publish the developer app, refresh tokens, or change permissions.
“Check now” always performs the read for supported posts, bypassing the automatic 30-minute
interval, and never sends or changes the rule. Only a real recipient-confirmed DM proves delivery.

**Two Meta apps (since 22 Oct 2026).** Instagram runs on a second, published app with only the Instagram use case
("Ai Pop_up-IG"); its token is generated in that app (API setup with Instagram login → Generate token) and pasted
in Publishing → Instagram → *Paste a token*. Never use *Connect with Instagram login* for it (no localhost redirect
is registered there). Facebook stays on the first app ("Ai Popup"): keep that app and its `facebook_app_id` /
`facebook_app_secret`. Keep the privacy and data-deletion pages online (grvtech1.github.io/aipop-legal): Meta
checks them.

**How a DM goes.** A message with text and exactly one link is sent as a button template (the text, then a
"Link kholo 🔗" button), because a link inside a message request is not clickable until the viewer accepts it; a
link alone, several links or a text over 640 characters go as plain text, and if Instagram refuses the button the
same text goes at once. With the follow ask on (Setup → Advanced, default on) the button DM also carries a
"Follow karo 🙏" button to the connected account's profile and the follow line under the text; it never holds the
link back (Meta's spam standard forbids requiring a follow for content). Code 1 ("An unknown error") on a DM may mean it arrived: that comment is marked *uncertain*
and never retried, the run goes on, and three in a row hold the rule. A "try later" answer is reported (job result,
log, Community card) and the comment is tried in the next run.

When a Reel has a keyword rule switched on, the app polls its comments and sends an Instagram
**private reply** (DM) to every commenter whose comment contains the keyword as a whole word
(e.g. "PLUS", "plus!!", "#plus" match; "surplus" does not). A rule on **every comment** needs no keyword.
Replies inside a thread are read too and judged with the thread's first comment.

**Per video, set up once (Studio → Comment → DM):** paste the link (an empty message uses Setup → Advanced's
template with the video's title and the link), choose "every comment". Saved before approval, the Instagram caption
gets the Comment → DM line (a new version); after approval the caption is left alone. With Setup → Advanced →
"Turn Comment → DM on when the Reel is live", the rule switches on by itself when the Instagram post is published,
once (a rule he switches off stays off).

**Requirements**
- Instagram API with Instagram Login, connected in Publishing → Accounts with the
  `instagram_business_manage_comments` scope (asked for automatically when Setup → Advanced →
  "Comment → DM" is on).
- The account must be Business or Creator.

**Rules the platform enforces**
- One private reply per comment: once a DM is sent, the same comment is never messaged again.
- The 7-day window: Instagram only allows a private reply within 7 days of the comment. Comments
  older than 7 days are skipped (a row is recorded so they are not tried again).
- Instagram adds a link back to the commented post at the end of the DM automatically.

**How the app handles it**
- The message is sent exactly as he wrote it (never through AI).
- Abusive comments and keyword comments carrying a link are skipped ("plus dm me" is a viewer asking, so the
  community filter's spam words are not used). No public reply goes under a pitch (spam) or a comment naming another
  account; the DM still goes.
- His own comments are ignored; each person gets one DM per post (Instagram's id for them, else the username).
- Every attempt counts towards the per-run, hourly and daily caps (default 15 / 100 / 300) and is followed by the
  gap (at least 1 s).
- A rate-limit response stops the run; those comments are tried at the next poll slot.
- A token or permission refusal stops the run and holds the rule (`problem`), and the comment stays eligible.
  Three failed DMs in a row hold the rule too. A held rule waits until he saves it again.
- Before each DM the emergency stop, the publishing pause, the Setup switch and the rule are read again.
- From the paired phone a rule can only be switched off. Rows are deleted after 40 days.
- The job runs every `pollMinutes` (default: 5) while at least one rule is enabled. Each run reads the first 10
  comment pages (500 comments) of each post up to 3 days old (older posts every 30 min, none after 30 days).
